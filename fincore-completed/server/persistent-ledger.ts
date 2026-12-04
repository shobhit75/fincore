import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import { getSqlPool } from "./db";
import { LedgerError, formatMoney, ledger as demoLedger, parseMoney } from "./ledger";
import { requestRiskScore, RiskServiceError } from "./risk-service";

type AccountRow = RowDataPacket & {
  id: number;
  wallet_id: string | null;
  account_code: string;
  account_type: string;
  status: string;
};
type BalanceRow = RowDataPacket & { balance: string | number | null; held: string | number | null };
type TransferRow = RowDataPacket & {
  id: number;
  reference: string;
  source_wallet_id: string;
  destination_wallet_id: string;
  amount: string | number;
  reason: string | null;
  status: string;
  ledger_transaction_id: number | null;
  idempotency_key: string | null;
  created_at: Date | string;
};
type CustomerTransferRow = RowDataPacket & {
  id: number;
  reference: string;
  amount: string | number;
  status: string;
  created_at: Date | string;
  direction: "OUTGOING" | "INCOMING";
  customer_wallet_id: string;
};
type RiskAssessmentRow = RowDataPacket & {
  id: number;
  transfer_id: number;
  request_key: string;
  customer_reference: string;
  transfer_reference: string;
  amount: string | number;
  currency: string;
  score: number | null;
  decision: "APPROVE" | "REVIEW" | "DECLINE" | null;
  assessment_status: "SUCCEEDED" | "FAILED";
  ruleset_version: string | null;
  reasons: string;
  error_code: string | null;
  review_status: "NOT_REQUIRED" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "REQUIRES_RETRY";
  reviewed_by: number | null;
  reviewed_at: Date | string | null;
  review_note: string | null;
  created_at: Date | string;
};
type IdempotencyRow = RowDataPacket & {
  request_hash: string;
  status: "IN_PROGRESS" | "SUCCEEDED" | "FAILED";
  response: string | null;
};
type HoldRow = RowDataPacket & {
  id: number;
  account_id: number;
  amount: string | number;
  status: "ACTIVE" | "CAPTURED" | "RELEASED" | "EXPIRED";
  reason: string | null;
  expires_at: Date | string | null;
  created_at: Date | string;
};

export type LedgerTransferInput = {
  principalId: string;
  /** Set only by authenticated customer procedures; never accept this from client input. */
  ownerUserId?: number;
  idempotencyKey: string;
  sourceWalletId: string;
  destinationWalletId: string;
  amount: string | number;
  reason?: string;
};

const SYSTEM_ACCOUNTS = [
  ["system:platform-cash", "ASSET"],
  ["system:settlement-clearing", "ASSET"],
  ["system:fee-revenue", "REVENUE"],
  ["system:suspense", "SUSPENSE"],
] as const;
const DEMO_WALLETS = [
  ["wlt_anna", "184250"],
  ["wlt_rohan", "92400"],
  ["wlt_nisha", "68180"],
  ["wlt_ishaan", "42750"],
] as const;

let initializedPool: Pool | null = null;
let initialization: Promise<void> | null = null;

async function rows<T extends RowDataPacket>(connection: PoolConnection, sql: string, values: unknown[] = []): Promise<T[]> {
  const [result] = await connection.query<T[]>(sql, values);
  return result;
}

async function execute(connection: PoolConnection, sql: string, values: any[] = []): Promise<ResultSetHeader> {
  const [result] = await connection.execute<ResultSetHeader>(sql, values);
  return result;
}

function asAmount(value: string | number | null | undefined): bigint {
  const raw = String(value ?? "0").trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(raw);
  if (!match) throw new Error(`Invalid persisted decimal amount: ${raw}`);
  const magnitude = BigInt(match[2]) * 10_000n + BigInt((match[3] ?? "").padEnd(4, "0"));
  return match[1] === "-" ? -magnitude : magnitude;
}

function asIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapTransfer(row: TransferRow) {
  return {
    id: String(row.id),
    reference: row.reference,
    sourceWalletId: row.source_wallet_id,
    destinationWalletId: row.destination_wallet_id,
    amount: String(row.amount),
    reason: row.reason ?? "Internal transfer",
    status: row.status as "PENDING" | "PROCESSING" | "COMPLETED" | "CANCELLED" | "REVERSED" | "REVERSAL_PENDING",
    ledgerTransactionId: row.ledger_transaction_id === null ? "" : String(row.ledger_transaction_id),
    createdAt: asIso(row.created_at),
    idempotencyKey: row.idempotency_key ?? "",
  };
}

function mapRiskAssessment(row: RiskAssessmentRow) {
  let reasons: Array<{ code: string; description: string; points: number }> = [];
  try {
    const parsed = JSON.parse(row.reasons);
    if (Array.isArray(parsed)) reasons = parsed;
  } catch {
    reasons = [];
  }
  return {
    id: String(row.id),
    transferId: String(row.transfer_id),
    customerReference: row.customer_reference,
    transferReference: row.transfer_reference,
    amount: String(row.amount),
    currency: row.currency,
    score: row.score === null ? null : Number(row.score),
    decision: row.decision,
    assessmentStatus: row.assessment_status,
    rulesetVersion: row.ruleset_version,
    reasons,
    errorCode: row.error_code,
    reviewStatus: row.review_status,
    reviewedBy: row.reviewed_by === null ? null : String(row.reviewed_by),
    reviewedAt: row.reviewed_at ? asIso(row.reviewed_at) : null,
    reviewNote: row.review_note,
    createdAt: asIso(row.created_at),
    isAdvisory: true as const,
  };
}

function requireDb(pool: Pool | null): void {
  if (!pool && process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required for the production ledger; refusing to use volatile in-memory balances.");
  }
}

async function initialize(pool: Pool): Promise<void> {
  if (initializedPool === pool && initialization) return initialization;

  const attempt = (async () => {
    const connection = await pool.getConnection();
    let initializationLockAcquired = false;
    let transactionStarted = false;
    const lockName = "fincore-ledger-initialize-v1";
    try {
      // Multiple Vitest workers or application instances can create separate
      // pools and otherwise race while seeding the same unique ledger rows.
      // MySQL advisory locks are connection-scoped, so this serializes across
      // processes as well as within one Node module instance.
      const lockRows = await rows<RowDataPacket & { acquired: number | null }>(
        connection,
        "SELECT GET_LOCK(?, 30) AS acquired",
        [lockName],
      );
      initializationLockAcquired = Number(lockRows[0]?.acquired) === 1;
      if (!initializationLockAcquired) {
        throw new Error("Timed out waiting for the FinCore ledger initialization lock");
      }

      await connection.beginTransaction();
      transactionStarted = true;
      for (const [code, type] of SYSTEM_ACCOUNTS) {
        await execute(connection,
          "INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status) VALUES (NULL, ?, ?, 'INR', 'ACTIVE') ON DUPLICATE KEY UPDATE account_code = VALUES(account_code)",
          [code, type]);
      }
      for (const [walletId] of DEMO_WALLETS) {
        await execute(connection,
          "INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status) VALUES (?, ?, 'LIABILITY', 'INR', 'ACTIVE') ON DUPLICATE KEY UPDATE account_code = VALUES(account_code)",
          [walletId, `wallet:${walletId}`]);
      }
      const accountRows = await rows<AccountRow>(connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE account_code IN (?, ?, ?, ?, ?, ?, ?, ?)",
        [...SYSTEM_ACCOUNTS.map(([code]) => code), ...DEMO_WALLETS.map(([walletId]) => `wallet:${walletId}`)]);
      const ids = new Map<string, number>(accountRows.map((account) => [account.account_code, account.id] as [string, number]));
      const cashId = ids.get("system:platform-cash");
      if (!cashId) throw new Error("Platform cash ledger account was not initialized");
      for (const [walletId, openingBalance] of DEMO_WALLETS) {
        const walletAccountId = ids.get(`wallet:${walletId}`);
        if (!walletAccountId) throw new Error(`Wallet ledger account ${walletId} was not initialized`);
        const reference = `seed:${walletId}`;
        const inserted = await execute(connection,
          "INSERT IGNORE INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, 'SEED', 'POSTED', 'INR', NOW(), NOW())",
          [reference]);
        if (inserted.affectedRows > 0) {
          const amount = formatMoney(parseMoney(openingBalance));
          const [transactionRows] = await connection.query<RowDataPacket[]>(
            "SELECT id FROM ledger_transactions WHERE reference = ?",
            [reference]);
          const transactionId = Number(transactionRows[0]?.id);
          await execute(connection,
            "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, 'DEBIT', ?, NOW()), (?, ?, 'CREDIT', ?, NOW())",
            [transactionId, cashId, amount, transactionId, walletAccountId, amount]);
        }
      }
      await connection.commit();
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      if (initializationLockAcquired) {
        try {
          await connection.query("SELECT RELEASE_LOCK(?)", [lockName]);
        } catch {
          // Releasing the connection also releases its advisory locks.
        }
      }
      connection.release();
    }
  })();

  initializedPool = pool;
  initialization = attempt.catch((error) => {
    // A rejected promise must not poison later initialization attempts.
    if (initializedPool === pool) {
      initializedPool = null;
      initialization = null;
    }
    throw error;
  });
  return initialization;
}

async function acquirePool(): Promise<Pool | null> {
  const pool = await getSqlPool();
  requireDb(pool);
  if (!pool) return null;
  await initialize(pool);
  return pool;
}

/**
 * Must be called inside the caller's transaction. Ownership is write-once in
 * the application: there is deliberately no customer-facing reassignment or
 * delete operation. The lookup is parameterized and returns the same not-found
 * result for unknown and non-owned wallet IDs to avoid wallet enumeration.
 */
export async function assertWalletOwnership(
  connection: PoolConnection,
  userId: number,
  walletId: string,
): Promise<void> {
  const owner = await rows<RowDataPacket & { id: number }>(
    connection,
    "SELECT id FROM wallet_owners WHERE user_id = ? AND wallet_id = ? LIMIT 1",
    [userId, walletId],
  );
  if (!owner[0]) throw new LedgerError("NOT_FOUND", "Wallet not found");
}

async function accountRowsForWallets(connection: PoolConnection, walletIds: string[]): Promise<AccountRow[]> {
  const placeholders = walletIds.map(() => "?").join(",");
  return rows<AccountRow>(connection,
    `SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id IN (${placeholders}) ORDER BY id FOR UPDATE`,
    walletIds);
}

async function balanceAndHolds(connection: PoolConnection, accountId: number): Promise<{ ledger: bigint; held: bigint }> {
  const found = await rows<BalanceRow>(connection,
    "SELECT COALESCE(SUM(CASE WHEN entry.entry_type = 'CREDIT' THEN entry.amount ELSE -entry.amount END), 0) AS balance, (SELECT COALESCE(SUM(h.amount), 0) FROM holds h WHERE h.account_id = ? AND h.status = 'ACTIVE' AND (h.expires_at IS NULL OR h.expires_at > NOW())) AS held FROM ledger_entries entry WHERE entry.account_id = ?",
    [accountId, accountId]);
  return { ledger: asAmount(found[0]?.balance), held: asAmount(found[0]?.held) };
}

async function writePosting(
  connection: PoolConnection,
  reference: string,
  type: string,
  lines: Array<{ accountId: number; entryType: "DEBIT" | "CREDIT"; amount: bigint }>,
): Promise<number> {
  const debit = lines.filter((line) => line.entryType === "DEBIT").reduce((sum, line) => sum + line.amount, 0n);
  const credit = lines.filter((line) => line.entryType === "CREDIT").reduce((sum, line) => sum + line.amount, 0n);
  if (lines.length < 2 || lines.some((line) => line.amount <= 0n) || debit !== credit) {
    throw new LedgerError("VALIDATION", "A posting must contain at least two positive entries with equal debits and credits");
  }
  const inserted = await execute(connection,
    "INSERT INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, ?, 'POSTED', 'INR', NOW(), NOW())",
    [reference, type]);
  const transactionId = Number(inserted.insertId);
  for (const line of lines) {
    await execute(connection,
      "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, ?, ?, NOW())",
      [transactionId, line.accountId, line.entryType, formatMoney(line.amount)]);
  }
  return transactionId;
}

async function findTransfer(connection: PoolConnection, id: string): Promise<TransferRow | undefined> {
  const found = await rows<TransferRow>(connection,
    "SELECT id, reference, source_wallet_id, destination_wallet_id, amount, reason, status, ledger_transaction_id, idempotency_key, created_at FROM transfers WHERE CAST(id AS CHAR) = ? OR reference = ? LIMIT 1 FOR UPDATE",
    [id, id]);
  return found[0];
}

async function respondToBeneficiaryRequest(
  recipientUserId: number,
  requestId: number,
  nextStatus: "ACTIVE" | "REJECTED",
) {
  const pool = await acquirePool();
  if (!pool) throw new Error("DATABASE_URL is required for customer beneficiary access");
  const connection = await pool.getConnection();
  try {
    await beginOwnershipTransaction(connection);
    // Read the wallet handle first without a lock, then acquire locks in the
    // same order as request creation: account -> wallet owner -> beneficiary.
    // Re-read and validate the request under lock before changing its state.
    const candidate = (await rows<RowDataPacket & { wallet_id: string; user_id: number }>(
      connection,
      "SELECT wallet_id, user_id FROM wallet_beneficiaries WHERE id = ? AND recipient_user_id = ? LIMIT 1",
      [requestId, recipientUserId],
    ))[0];
    if (!candidate || Number(candidate.user_id) === recipientUserId) {
      throw new LedgerError("NOT_FOUND", "Beneficiary request not found");
    }

    const account = (await rows<AccountRow>(
      connection,
      "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
      [candidate.wallet_id],
    ))[0];
    if (!account) throw new LedgerError("NOT_FOUND", "Beneficiary request not found");

    const owner = (await rows<RowDataPacket & { user_id: number }>(
      connection,
      "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
      [candidate.wallet_id],
    ))[0];
    if (!owner || Number(owner.user_id) !== recipientUserId) {
      throw new LedgerError("NOT_FOUND", "Beneficiary request not found");
    }

    const request = (await rows<RowDataPacket & {
      id: number;
      wallet_id: string;
      recipient_user_id: number | null;
      user_id: number;
      status: "PENDING" | "ACTIVE" | "REJECTED";
    }>(
      connection,
      "SELECT id, wallet_id, recipient_user_id, user_id, status FROM wallet_beneficiaries WHERE id = ? AND recipient_user_id = ? LIMIT 1 FOR UPDATE",
      [requestId, recipientUserId],
    ))[0];
    if (
      !request ||
      request.wallet_id !== candidate.wallet_id ||
      Number(request.user_id) !== Number(candidate.user_id) ||
      Number(request.user_id) === recipientUserId
    ) {
      throw new LedgerError("NOT_FOUND", "Beneficiary request not found");
    }

    if (request.status === nextStatus) {
      await connection.commit();
      return { requestId: String(request.id), walletId: request.wallet_id, status: nextStatus, alreadyProcessed: true };
    }
    if (request.status !== "PENDING") {
      throw new LedgerError("CONFLICT", "Beneficiary request is no longer pending");
    }

    if (nextStatus === "ACTIVE" && account.status !== "ACTIVE") {
      throw new LedgerError("INVALID_STATE", "The wallet must be active to approve a beneficiary request");
    }

    await execute(
      connection,
      "UPDATE wallet_beneficiaries SET status = ?, verified_at = ? WHERE id = ? AND recipient_user_id = ? AND status = 'PENDING'",
      [nextStatus, nextStatus === "ACTIVE" ? new Date() : null, request.id, recipientUserId],
    );
    await connection.commit();
    return { requestId: String(request.id), walletId: request.wallet_id, status: nextStatus, alreadyProcessed: false };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function writeWalletOwnershipEvent(
  connection: PoolConnection,
  input: {
    walletId: string;
    previousOwnerUserId: number | null;
    newOwnerUserId: number | null;
    actorUserId: number;
    eventType: "ASSIGNED" | "RELEASED" | "RECOVERY_REQUESTED" | "RECOVERY_APPROVED" | "RECOVERY_REJECTED" | "RECOVERED";
    recoveryRequestId?: number | null;
    reason: string;
  },
): Promise<void> {
  await execute(
    connection,
    "INSERT INTO wallet_ownership_events (wallet_id, previous_owner_user_id, new_owner_user_id, actor_user_id, event_type, recovery_request_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())",
    [
      input.walletId,
      input.previousOwnerUserId,
      input.newOwnerUserId,
      input.actorUserId,
      input.eventType,
      input.recoveryRequestId ?? null,
      input.reason,
    ],
  );
}

async function beginOwnershipTransaction(connection: PoolConnection): Promise<void> {
  // Ownership operations lock the wallet account first. READ COMMITTED ensures
  // subsequent non-locking reads of owner/event rows see the latest commit
  // after waiting for that account lock, without taking gap locks on absent
  // owner/event rows for unrelated wallets.
  await connection.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
  await connection.beginTransaction();
}

async function latestWalletOwnershipTransitionEventId(
  connection: PoolConnection,
  walletId: string,
): Promise<number | null> {
  const latest = (await rows<RowDataPacket & { id: number }>(
    connection,
    "SELECT id FROM wallet_ownership_events WHERE wallet_id = ? AND event_type IN ('ASSIGNED', 'RELEASED', 'RECOVERED') ORDER BY id DESC LIMIT 1",
    [walletId],
  ))[0];
  return latest ? Number(latest.id) : null;
}

async function lockedWalletBalanceAndHolds(
  connection: PoolConnection,
  accountId: number,
): Promise<{ ledger: bigint; held: bigint }> {
  // The wallet account row is locked by the caller first. Current locking reads
  // are still required here so a transaction that waited for an earlier posting
  // does not make a recovery/release decision from an old REPEATABLE READ snapshot.
  const entries = await rows<RowDataPacket & {
    entry_type: "DEBIT" | "CREDIT";
    amount: string | number;
  }>(
    connection,
    "SELECT entry_type, amount FROM ledger_entries WHERE account_id = ? ORDER BY id FOR UPDATE",
    [accountId],
  );
  const holds = await rows<RowDataPacket & { amount: string | number }>(
    connection,
    "SELECT amount FROM holds WHERE account_id = ? AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > NOW()) ORDER BY id FOR UPDATE",
    [accountId],
  );
  return {
    ledger: entries.reduce(
      (total, entry) => total + (entry.entry_type === "CREDIT" ? asAmount(entry.amount) : -asAmount(entry.amount)),
      0n,
    ),
    held: holds.reduce((total, hold) => total + asAmount(hold.amount), 0n),
  };
}

async function requireAdministratorActor(connection: PoolConnection, userId: number) {
  const user = (await rows<RowDataPacket & { id: number; role: string }>(
    connection,
    "SELECT id, role FROM users WHERE id = ? LIMIT 1 FOR UPDATE",
    [userId],
  ))[0];
  if (!user || user.role !== "admin") {
    throw new LedgerError("FORBIDDEN", "An authenticated operations administrator is required");
  }
  return user;
}

async function requireCustomerTarget(connection: PoolConnection, userId: number) {
  const user = (await rows<RowDataPacket & { id: number; role: string }>(
    connection,
    "SELECT id, role FROM users WHERE id = ? LIMIT 1 FOR UPDATE",
    [userId],
  ))[0];
  if (!user || user.role !== "user") {
    throw new LedgerError("NOT_FOUND", "Customer account not found");
  }
  return user;
}


export const persistentLedger = {
  async listWalletsForUser(userId: number) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet access");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const owned = await rows<RowDataPacket & { id: number; wallet_id: string; status: string; currency: string }>(
        connection,
        "SELECT account.id, account.wallet_id, account.status, account.currency FROM wallet_owners owner JOIN ledger_accounts account ON account.wallet_id = owner.wallet_id WHERE owner.user_id = ? ORDER BY owner.created_at DESC, owner.id DESC",
        [userId],
      );
      const result = [];
      for (const account of owned) {
        const balance = await balanceAndHolds(connection, account.id);
        result.push({
          walletId: account.wallet_id,
          status: account.status,
          ledger: formatMoney(balance.ledger),
          held: formatMoney(balance.held),
          available: formatMoney(balance.ledger - balance.held),
          currency: account.currency,
        });
      }
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listTransfersForUser(userId: number) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer transfer history");
    const connection = await pool.getConnection();
    try {
      // Return only the customer's own wallet handle and transaction summary.
      // Do not disclose the counterparty's internal wallet ID, free-form reason,
      // ledger transaction ID, or the internal idempotency key.
      const found = await rows<CustomerTransferRow>(
        connection,
        "SELECT transfer.id, transfer.reference, transfer.amount, transfer.status, transfer.created_at, CASE WHEN source_owner.wallet_id IS NOT NULL THEN 'OUTGOING' ELSE 'INCOMING' END AS direction, COALESCE(source_owner.wallet_id, destination_owner.wallet_id) AS customer_wallet_id FROM transfers transfer LEFT JOIN wallet_owners source_owner ON source_owner.wallet_id = transfer.source_wallet_id AND source_owner.user_id = ? LEFT JOIN wallet_owners destination_owner ON destination_owner.wallet_id = transfer.destination_wallet_id AND destination_owner.user_id = ? WHERE source_owner.wallet_id IS NOT NULL OR destination_owner.wallet_id IS NOT NULL ORDER BY transfer.created_at DESC, transfer.id DESC LIMIT 250",
        [userId, userId],
      );
      return found.map((row) => ({
        id: String(row.id),
        reference: row.reference,
        direction: row.direction,
        walletId: row.customer_wallet_id,
        amount: String(row.amount),
        status: row.status as "PENDING" | "PROCESSING" | "COMPLETED" | "CANCELLED" | "REVERSED" | "REVERSAL_PENDING",
        createdAt: asIso(row.created_at),
      }));
    } finally {
      connection.release();
    }
  },

  async listBeneficiariesForUser(userId: number) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer beneficiary access");
    const connection = await pool.getConnection();
    try {
      const found = await rows<RowDataPacket & {
        wallet_id: string;
        alias: string;
        created_at: Date | string;
        currency: string;
        beneficiary_status: "PENDING" | "ACTIVE" | "REJECTED";
        verified_at: Date | string | null;
      }>(
        connection,
        "SELECT beneficiary.wallet_id, beneficiary.alias, beneficiary.created_at, beneficiary.status AS beneficiary_status, beneficiary.verified_at, account.currency FROM wallet_beneficiaries beneficiary JOIN ledger_accounts account ON account.wallet_id = beneficiary.wallet_id WHERE beneficiary.user_id = ? ORDER BY beneficiary.created_at DESC, beneficiary.id DESC",
        [userId],
      );
      return found.map((beneficiary) => ({
        walletId: beneficiary.wallet_id,
        alias: beneficiary.alias,
        currency: beneficiary.currency,
        status: beneficiary.beneficiary_status,
        createdAt: asIso(beneficiary.created_at),
        verifiedAt: beneficiary.verified_at ? asIso(beneficiary.verified_at) : null,
      }));
    } finally {
      connection.release();
    }
  },

  async listBeneficiaryRequestsForUser(recipientUserId: number) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer beneficiary access");
    const connection = await pool.getConnection();
    try {
      const found = await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        alias: string;
        currency: string;
        requester_name: string | null;
        created_at: Date | string;
      }>(
        connection,
        "SELECT beneficiary.id, beneficiary.wallet_id, beneficiary.alias, account.currency, NULLIF(TRIM(requester.name), '') AS requester_name, beneficiary.created_at FROM wallet_beneficiaries beneficiary JOIN ledger_accounts account ON account.wallet_id = beneficiary.wallet_id JOIN users requester ON requester.id = beneficiary.user_id JOIN wallet_owners owner ON owner.wallet_id = beneficiary.wallet_id AND owner.user_id = beneficiary.recipient_user_id WHERE beneficiary.recipient_user_id = ? AND beneficiary.user_id <> beneficiary.recipient_user_id AND beneficiary.status = 'PENDING' AND account.status = 'ACTIVE' ORDER BY beneficiary.created_at ASC, beneficiary.id ASC",
        [recipientUserId],
      );
      return found.map((request) => ({
        requestId: String(request.id),
        walletId: request.wallet_id,
        alias: request.alias,
        currency: request.currency,
        requesterName: request.requester_name || "FinCore customer",
        createdAt: asIso(request.created_at),
      }));
    } finally {
      connection.release();
    }
  },

  async addBeneficiaryForUser(userId: number, walletId: string, alias: string) {
    const normalizedAlias = alias.trim();
    if (!normalizedAlias || normalizedAlias.length > 80) {
      throw new LedgerError("VALIDATION", "Beneficiary alias must contain 1 to 80 characters");
    }
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer beneficiary access");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [walletId],
      ))[0];
      if (!account || account.status !== "ACTIVE") {
        throw new LedgerError("NOT_FOUND", "Beneficiary wallet not found");
      }

      const recipient = (await rows<RowDataPacket & { user_id: number }>(
        connection,
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1",
        [walletId],
      ))[0];
      if (!recipient) throw new LedgerError("NOT_FOUND", "Beneficiary wallet not found");
      if (Number(recipient.user_id) === userId) {
        throw new LedgerError("VALIDATION", "A wallet cannot be added as its own beneficiary");
      }

      const existing = (await rows<RowDataPacket & {
        id: number;
        alias: string;
        recipient_user_id: number | null;
        status: "PENDING" | "ACTIVE" | "REJECTED";
      }>(
        connection,
        "SELECT id, alias, recipient_user_id, status FROM wallet_beneficiaries WHERE user_id = ? AND wallet_id = ? LIMIT 1 FOR UPDATE",
        [userId, walletId],
      ))[0];
      const sameRecipient = existing && Number(existing.recipient_user_id) === Number(recipient.user_id);
      if (sameRecipient && existing.status === "ACTIVE") {
        await connection.commit();
        return {
          userId,
          walletId,
          alias: existing.alias,
          status: "ACTIVE" as const,
          alreadyAdded: true,
          alreadyPending: false,
        };
      }
      if (sameRecipient && existing.status === "PENDING") {
        await connection.commit();
        return {
          userId,
          walletId,
          alias: existing.alias,
          status: "PENDING" as const,
          alreadyAdded: false,
          alreadyPending: true,
        };
      }

      // A different current owner invalidates every prior consent state. Bind
      // the fresh request to the current owner and require a new decision.
      if (existing) {
        await execute(
          connection,
          "UPDATE wallet_beneficiaries SET recipient_user_id = ?, alias = ?, status = 'PENDING', verified_at = NULL, created_at = NOW() WHERE id = ?",
          [recipient.user_id, normalizedAlias, existing.id],
        );
      } else {
        await execute(
          connection,
          "INSERT INTO wallet_beneficiaries (user_id, recipient_user_id, wallet_id, alias, status, verified_at, created_at) VALUES (?, ?, ?, ?, 'PENDING', NULL, NOW())",
          [userId, recipient.user_id, walletId, normalizedAlias],
        );
      }
      await connection.commit();
      return {
        userId,
        walletId,
        alias: normalizedAlias,
        status: "PENDING" as const,
        alreadyAdded: false,
        alreadyPending: false,
      };
    } catch (error) {
      await connection.rollback();
      if ((error as { code?: string })?.code === "ER_DUP_ENTRY") {
        throw new LedgerError("CONFLICT", "Beneficiary request was submitted concurrently; retry the operation");
      }
      throw error;
    } finally {
      connection.release();
    }
  },

  async acceptBeneficiaryRequestForUser(recipientUserId: number, requestId: number) {
    return respondToBeneficiaryRequest(recipientUserId, requestId, "ACTIVE");
  },

  async rejectBeneficiaryRequestForUser(recipientUserId: number, requestId: number) {
    return respondToBeneficiaryRequest(recipientUserId, requestId, "REJECTED");
  },

  async getWalletBalanceForUser(userId: number, walletId: string) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet access");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await assertWalletOwnership(connection, userId, walletId);
      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1",
        [walletId],
      ))[0];
      if (!account) throw new LedgerError("NOT_FOUND", "Wallet not found");
      const balance = await balanceAndHolds(connection, account.id);
      await connection.commit();
      return {
        walletId,
        ledger: formatMoney(balance.ledger),
        held: formatMoney(balance.held),
        available: formatMoney(balance.ledger - balance.held),
        currency: "INR" as const,
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async getStatementForUser(userId: number, walletId: string) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet access");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await assertWalletOwnership(connection, userId, walletId);
      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1",
        [walletId],
      ))[0];
      if (!account) throw new LedgerError("NOT_FOUND", "Wallet not found");
      const balance = await balanceAndHolds(connection, account.id);
      const entries = await rows<RowDataPacket & { reference: string; entry_type: string; amount: string | number; created_at: Date | string }>(
        connection,
        "SELECT txn.reference, entry.entry_type, entry.amount, entry.created_at FROM ledger_entries entry JOIN ledger_transactions txn ON txn.id = entry.transaction_id WHERE entry.account_id = ? AND txn.status = 'POSTED' ORDER BY entry.id ASC",
        [account.id],
      );
      const statement = {
        walletId,
        currency: "INR",
        openingBalance: "0",
        closingBalance: formatMoney(balance.ledger),
        availableBalance: formatMoney(balance.ledger - balance.held),
        lines: entries.map((entry) => ({
          reference: entry.reference,
          amount: formatMoney(entry.entry_type === "CREDIT" ? asAmount(entry.amount) : -asAmount(entry.amount)),
          createdAt: asIso(entry.created_at),
        })),
      };
      await connection.commit();
      return statement;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async assignWalletOwner(actorUserId: number, userId: number, walletId: string, reason = "Initial wallet provisioning") {
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 3 || normalizedReason.length > 255) {
      throw new LedgerError("VALIDATION", "Ownership assignment reason must contain 3 to 255 characters");
    }
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for wallet provisioning");

    // Concurrent provisioning may contend on InnoDB unique-index/gap locks.
    // Retry the whole transaction on a deadlock; never retry validation,
    // authorization, or duplicate-owner conflicts.
    let attempt = 0;
    while (true) {
      const connection = await pool.getConnection();
      try {
        await beginOwnershipTransaction(connection);
        const account = (await rows<AccountRow>(
          connection,
          "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
          [walletId],
        ))[0];
        if (!account) throw new LedgerError("NOT_FOUND", "Wallet not found");
        const actor = await requireAdministratorActor(connection, actorUserId);
        const user = await requireCustomerTarget(connection, userId);

        const current = (await rows<RowDataPacket & { user_id: number }>(
          connection,
          "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1",
          [walletId],
        ))[0];
        if (current) {
          if (Number(current.user_id) !== userId) {
            throw new LedgerError("CONFLICT", "Wallet is already assigned to another user; use the recovery workflow");
          }
          await connection.commit();
          return { userId, walletId, assigned: true, alreadyAssigned: true };
        }

        const history = (await rows<RowDataPacket & { id: number }>(
          connection,
          "SELECT id FROM wallet_ownership_events WHERE wallet_id = ? LIMIT 1",
          [walletId],
        ))[0];
        if (history) {
          throw new LedgerError("CONFLICT", "This wallet has prior ownership history; use the maker-checker recovery workflow");
        }

        await execute(
          connection,
          "INSERT INTO wallet_owners (user_id, wallet_id, created_at) VALUES (?, ?, NOW())",
          [userId, walletId],
        );
        await writeWalletOwnershipEvent(connection, {
          walletId,
          previousOwnerUserId: null,
          newOwnerUserId: userId,
          actorUserId: Number(actor.id),
          eventType: "ASSIGNED",
          reason: normalizedReason,
        });
        await connection.commit();
        return { userId: Number(user.id), walletId, assigned: true, alreadyAssigned: false };
      } catch (error) {
        await connection.rollback();
        const mysqlError = error as { code?: string; errno?: number; sqlState?: string };
        const isDeadlock = mysqlError.code === "ER_LOCK_DEADLOCK" || mysqlError.errno === 1213 || mysqlError.sqlState === "40001";
        if (isDeadlock && attempt < 2) {
          attempt += 1;
          continue;
        }
        if (mysqlError.code === "ER_DUP_ENTRY") {
          throw new LedgerError("CONFLICT", "Wallet ownership changed concurrently; retry the operation");
        }
        throw error;
      } finally {
        connection.release();
      }
    }
  },

  async releaseWalletOwnershipForUser(userId: number, walletId: string, reason: string) {
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 3 || normalizedReason.length > 255) {
      throw new LedgerError("VALIDATION", "Release reason must contain 3 to 255 characters");
    }
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet release");
    const connection = await pool.getConnection();
    try {
      await beginOwnershipTransaction(connection);
      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [walletId],
      ))[0];
      if (!account || account.status !== "ACTIVE") throw new LedgerError("NOT_FOUND", "Wallet not found");

      const owner = (await rows<RowDataPacket & { user_id: number }>(
        connection,
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1",
        [walletId],
      ))[0];
      if (!owner || Number(owner.user_id) !== userId) throw new LedgerError("NOT_FOUND", "Wallet not found");

      const balance = await lockedWalletBalanceAndHolds(connection, account.id);
      if (balance.ledger !== 0n || balance.held !== 0n) {
        throw new LedgerError("CONFLICT", "A wallet can only be released after its ledger and active holds both reach zero");
      }
      const inFlight = (await rows<RowDataPacket & { id: number }>(
        connection,
        "SELECT id FROM transfers WHERE (source_wallet_id = ? OR destination_wallet_id = ?) AND status IN ('PENDING', 'PROCESSING', 'REVERSAL_PENDING') LIMIT 1 FOR UPDATE",
        [walletId, walletId],
      ))[0];
      if (inFlight) throw new LedgerError("CONFLICT", "A wallet with an in-flight transfer cannot be released");

      await execute(
        connection,
        "UPDATE wallet_beneficiaries SET status = 'REJECTED', verified_at = NULL WHERE wallet_id = ? AND status IN ('PENDING', 'ACTIVE')",
        [walletId],
      );
      const deleted = await execute(
        connection,
        "DELETE FROM wallet_owners WHERE wallet_id = ? AND user_id = ?",
        [walletId, userId],
      );
      if (deleted.affectedRows !== 1) throw new LedgerError("CONFLICT", "Wallet ownership changed while release was being processed");

      await writeWalletOwnershipEvent(connection, {
        walletId,
        previousOwnerUserId: userId,
        newOwnerUserId: null,
        actorUserId: userId,
        eventType: "RELEASED",
        reason: normalizedReason,
      });
      await connection.commit();
      return { walletId, released: true, previousOwnerUserId: userId };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async requestWalletOwnershipRecovery(actorAdminId: number, walletId: string, targetUserId: number, reason: string) {
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 3 || normalizedReason.length > 255) {
      throw new LedgerError("VALIDATION", "Recovery reason must contain 3 to 255 characters");
    }
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for wallet ownership recovery");
    const connection = await pool.getConnection();
    try {
      await beginOwnershipTransaction(connection);
      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [walletId],
      ))[0];
      if (!account || account.status !== "ACTIVE") throw new LedgerError("NOT_FOUND", "Wallet not found");
      const actor = await requireAdministratorActor(connection, actorAdminId);
      const target = await requireCustomerTarget(connection, targetUserId);
      const owner = (await rows<RowDataPacket & { user_id: number }>(
        connection,
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1",
        [walletId],
      ))[0];
      const previousOwnerUserId = owner ? Number(owner.user_id) : null;
      const ownershipSnapshotEventId = await latestWalletOwnershipTransitionEventId(connection, walletId);
      if (previousOwnerUserId === targetUserId) {
        throw new LedgerError("VALIDATION", "The requested new owner already owns this wallet");
      }

      const pending = (await rows<RowDataPacket & { id: number }>(
        connection,
        "SELECT id FROM wallet_ownership_recovery_requests WHERE wallet_id = ? AND status IN ('PENDING_APPROVAL', 'PENDING_RECIPIENT_CONFIRMATION') LIMIT 1",
        [walletId],
      ))[0];
      if (pending) throw new LedgerError("CONFLICT", "A wallet ownership recovery request is already open");

      const inserted = await execute(
        connection,
        "INSERT INTO wallet_ownership_recovery_requests (wallet_id, previous_owner_user_id, ownership_snapshot_event_id, target_user_id, requested_by_admin_id, status, reason, created_at) VALUES (?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, NOW())",
        [walletId, previousOwnerUserId, ownershipSnapshotEventId, Number(target.id), Number(actor.id), normalizedReason],
      );
      const requestId = Number(inserted.insertId);
      await writeWalletOwnershipEvent(connection, {
        walletId,
        previousOwnerUserId,
        newOwnerUserId: Number(target.id),
        actorUserId: Number(actor.id),
        eventType: "RECOVERY_REQUESTED",
        recoveryRequestId: requestId,
        reason: normalizedReason,
      });
      await connection.commit();
      return {
        requestId: String(requestId),
        walletId,
        previousOwnerUserId,
        targetUserId: Number(target.id),
        status: "PENDING_APPROVAL" as const,
      };
    } catch (error) {
      await connection.rollback();
      if ((error as { code?: string })?.code === "ER_DUP_ENTRY") {
        throw new LedgerError("CONFLICT", "A wallet recovery request was submitted concurrently; retry the operation");
      }
      throw error;
    } finally {
      connection.release();
    }
  },

  async listWalletOwnershipRecoveryRequestsForAdmins(limit = 100) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for wallet ownership recovery");
    const connection = await pool.getConnection();
    try {
      const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
      const found = await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        previous_owner_name: string | null;
        target_user_id: number;
        target_user_name: string | null;
        current_owner_user_id: number | null;
        current_owner_name: string | null;
        requested_by_admin_id: number;
        requested_by_admin_name: string | null;
        approved_by_admin_id: number | null;
        approved_by_admin_name: string | null;
        status: string;
        reason: string;
        rejection_reason: string | null;
        created_at: Date | string;
        approved_at: Date | string | null;
      }>(
        connection,
        "SELECT recovery.id, recovery.wallet_id, recovery.previous_owner_user_id, previous_owner.name AS previous_owner_name, recovery.target_user_id, target.name AS target_user_name, current_owner.user_id AS current_owner_user_id, current_user.name AS current_owner_name, recovery.requested_by_admin_id, requester.name AS requested_by_admin_name, recovery.approved_by_admin_id, approver.name AS approved_by_admin_name, recovery.status, recovery.reason, recovery.rejection_reason, recovery.created_at, recovery.approved_at FROM wallet_ownership_recovery_requests recovery LEFT JOIN users previous_owner ON previous_owner.id = recovery.previous_owner_user_id JOIN users target ON target.id = recovery.target_user_id JOIN users requester ON requester.id = recovery.requested_by_admin_id LEFT JOIN users approver ON approver.id = recovery.approved_by_admin_id LEFT JOIN wallet_owners current_owner ON current_owner.wallet_id = recovery.wallet_id LEFT JOIN users current_user ON current_user.id = current_owner.user_id ORDER BY recovery.created_at DESC, recovery.id DESC LIMIT ?",
        [safeLimit],
      );
      return found.map((item) => ({
        requestId: String(item.id),
        walletId: item.wallet_id,
        previousOwnerUserId: item.previous_owner_user_id === null ? null : Number(item.previous_owner_user_id),
        previousOwnerName: item.previous_owner_name || "Unassigned wallet",
        targetUserId: Number(item.target_user_id),
        targetUserName: item.target_user_name || "Customer",
        currentOwnerUserId: item.current_owner_user_id === null ? null : Number(item.current_owner_user_id),
        currentOwnerName: item.current_owner_name || null,
        requestedByAdminId: Number(item.requested_by_admin_id),
        requestedByAdminName: item.requested_by_admin_name || "Operations admin",
        approvedByAdminId: item.approved_by_admin_id === null ? null : Number(item.approved_by_admin_id),
        approvedByAdminName: item.approved_by_admin_name || null,
        status: item.status,
        reason: item.reason,
        rejectionReason: item.rejection_reason,
        createdAt: asIso(item.created_at),
        approvedAt: item.approved_at ? asIso(item.approved_at) : null,
      }));
    } finally {
      connection.release();
    }
  },

  async approveWalletOwnershipRecovery(actorAdminId: number, requestId: number) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for wallet ownership recovery");
    const connection = await pool.getConnection();
    try {
      await beginOwnershipTransaction(connection);
      const candidate = (await rows<RowDataPacket & { wallet_id: string }>(
        connection,
        "SELECT wallet_id FROM wallet_ownership_recovery_requests WHERE id = ? LIMIT 1",
        [requestId],
      ))[0];
      if (!candidate) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [candidate.wallet_id],
      ))[0];
      if (!account || account.status !== "ACTIVE") throw new LedgerError("NOT_FOUND", "Wallet not found");
      const currentOwner = (await rows<RowDataPacket & { user_id: number }>(
        connection,
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1",
        [candidate.wallet_id],
      ))[0];
      const actor = await requireAdministratorActor(connection, actorAdminId);
      const request = (await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        ownership_snapshot_event_id: number | null;
        target_user_id: number;
        requested_by_admin_id: number;
        status: string;
        reason: string;
      }>(
        connection,
        "SELECT id, wallet_id, previous_owner_user_id, ownership_snapshot_event_id, target_user_id, requested_by_admin_id, status, reason FROM wallet_ownership_recovery_requests WHERE id = ? LIMIT 1 FOR UPDATE",
        [requestId],
      ))[0];
      if (!request) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      if (Number(request.requested_by_admin_id) === actorAdminId) {
        throw new LedgerError("CONFLICT", "A different administrator must approve this recovery request");
      }
      if (request.status !== "PENDING_APPROVAL") {
        throw new LedgerError("CONFLICT", "Recovery request is no longer awaiting administrator approval");
      }
      const currentOwnerUserId = currentOwner ? Number(currentOwner.user_id) : null;
      const previousOwnerUserId = request.previous_owner_user_id === null ? null : Number(request.previous_owner_user_id);
      if (currentOwnerUserId !== previousOwnerUserId) {
        throw new LedgerError("CONFLICT", "Wallet ownership changed after the recovery request was created");
      }
      const latestTransitionEventId = await latestWalletOwnershipTransitionEventId(connection, request.wallet_id);
      const snapshotEventId = request.ownership_snapshot_event_id === null ? null : Number(request.ownership_snapshot_event_id);
      if (latestTransitionEventId !== snapshotEventId) {
        throw new LedgerError("CONFLICT", "Wallet ownership history changed after the recovery request was created");
      }
      const target = await requireCustomerTarget(connection, Number(request.target_user_id));

      await execute(
        connection,
        "UPDATE wallet_ownership_recovery_requests SET status = 'PENDING_RECIPIENT_CONFIRMATION', approved_by_admin_id = ?, approved_at = NOW() WHERE id = ? AND status = 'PENDING_APPROVAL'",
        [Number(actor.id), requestId],
      );
      await writeWalletOwnershipEvent(connection, {
        walletId: request.wallet_id,
        previousOwnerUserId,
        newOwnerUserId: Number(target.id),
        actorUserId: Number(actor.id),
        eventType: "RECOVERY_APPROVED",
        recoveryRequestId: requestId,
        reason: request.reason,
      });
      await connection.commit();
      return { requestId: String(requestId), walletId: request.wallet_id, status: "PENDING_RECIPIENT_CONFIRMATION" as const };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async rejectWalletOwnershipRecovery(actorAdminId: number, requestId: number, rejectionReason: string) {
    const normalizedReason = rejectionReason.trim();
    if (normalizedReason.length < 3 || normalizedReason.length > 255) {
      throw new LedgerError("VALIDATION", "Rejection reason must contain 3 to 255 characters");
    }
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for wallet ownership recovery");
    const connection = await pool.getConnection();
    try {
      await beginOwnershipTransaction(connection);
      const candidate = (await rows<RowDataPacket & { wallet_id: string }>(
        connection,
        "SELECT wallet_id FROM wallet_ownership_recovery_requests WHERE id = ? LIMIT 1",
        [requestId],
      ))[0];
      if (!candidate) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      await connection.query(
        "SELECT id FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [candidate.wallet_id],
      );
      const actor = await requireAdministratorActor(connection, actorAdminId);
      const request = (await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        target_user_id: number;
        requested_by_admin_id: number;
        status: string;
      }>(
        connection,
        "SELECT id, wallet_id, previous_owner_user_id, target_user_id, requested_by_admin_id, status FROM wallet_ownership_recovery_requests WHERE id = ? LIMIT 1 FOR UPDATE",
        [requestId],
      ))[0];
      if (!request) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      if (Number(request.requested_by_admin_id) === actorAdminId) {
        throw new LedgerError("CONFLICT", "A different administrator must reject this recovery request");
      }
      if (request.status !== "PENDING_APPROVAL") {
        throw new LedgerError("CONFLICT", "Only a request awaiting administrator approval can be rejected");
      }
      const previousOwnerUserId = request.previous_owner_user_id === null ? null : Number(request.previous_owner_user_id);
      // Rejection never changes ownership, so it remains allowed for a stale
      // request to let operations close the queue with an auditable reason.

      await execute(
        connection,
        "UPDATE wallet_ownership_recovery_requests SET status = 'REJECTED', rejected_by_admin_id = ?, rejection_reason = ?, rejected_at = NOW() WHERE id = ? AND status = 'PENDING_APPROVAL'",
        [Number(actor.id), normalizedReason, requestId],
      );
      await writeWalletOwnershipEvent(connection, {
        walletId: request.wallet_id,
        previousOwnerUserId,
        newOwnerUserId: Number(request.target_user_id),
        actorUserId: Number(actor.id),
        eventType: "RECOVERY_REJECTED",
        recoveryRequestId: requestId,
        reason: normalizedReason,
      });
      await connection.commit();
      return { requestId: String(requestId), walletId: request.wallet_id, status: "REJECTED" as const };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listWalletOwnershipRecoveryRequestsForUser(targetUserId: number) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet recovery");
    const connection = await pool.getConnection();
    try {
      const found = await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        previous_owner_name: string | null;
        requester_name: string | null;
        reason: string;
        created_at: Date | string;
        approved_at: Date | string | null;
      }>(
        connection,
        "SELECT recovery.id, recovery.wallet_id, recovery.previous_owner_user_id, previous_owner.name AS previous_owner_name, requester.name AS requester_name, recovery.reason, recovery.created_at, recovery.approved_at FROM wallet_ownership_recovery_requests recovery LEFT JOIN users previous_owner ON previous_owner.id = recovery.previous_owner_user_id JOIN users requester ON requester.id = recovery.requested_by_admin_id WHERE recovery.target_user_id = ? AND recovery.status = 'PENDING_RECIPIENT_CONFIRMATION' ORDER BY recovery.created_at ASC, recovery.id ASC",
        [targetUserId],
      );
      return found.map((item) => ({
        requestId: String(item.id),
        walletId: item.wallet_id,
        previousOwnerUserId: item.previous_owner_user_id === null ? null : Number(item.previous_owner_user_id),
        previousOwnerName: item.previous_owner_name || "Unassigned wallet",
        requestedByAdminName: item.requester_name || "Operations admin",
        reason: item.reason,
        createdAt: asIso(item.created_at),
        approvedAt: item.approved_at ? asIso(item.approved_at) : null,
      }));
    } finally {
      connection.release();
    }
  },

  async confirmWalletOwnershipRecoveryForUser(targetUserId: number, requestId: number) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet recovery");
    const connection = await pool.getConnection();
    try {
      await beginOwnershipTransaction(connection);
      const candidate = (await rows<RowDataPacket & { wallet_id: string }>(
        connection,
        "SELECT wallet_id FROM wallet_ownership_recovery_requests WHERE id = ? AND target_user_id = ? LIMIT 1",
        [requestId, targetUserId],
      ))[0];
      if (!candidate) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [candidate.wallet_id],
      ))[0];
      if (!account || account.status !== "ACTIVE") throw new LedgerError("NOT_FOUND", "Wallet not found");
      const currentOwner = (await rows<RowDataPacket & { user_id: number }>(
        connection,
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1",
        [candidate.wallet_id],
      ))[0];
      const target = await requireCustomerTarget(connection, targetUserId);
      const request = (await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        ownership_snapshot_event_id: number | null;
        target_user_id: number;
        status: string;
        reason: string;
      }>(
        connection,
        "SELECT id, wallet_id, previous_owner_user_id, ownership_snapshot_event_id, target_user_id, status, reason FROM wallet_ownership_recovery_requests WHERE id = ? AND target_user_id = ? LIMIT 1 FOR UPDATE",
        [requestId, targetUserId],
      ))[0];
      if (!request) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      if (request.status !== "PENDING_RECIPIENT_CONFIRMATION") {
        throw new LedgerError("CONFLICT", "Recovery request is no longer awaiting customer confirmation");
      }
      const previousOwnerUserId = request.previous_owner_user_id === null ? null : Number(request.previous_owner_user_id);
      const currentOwnerUserId = currentOwner ? Number(currentOwner.user_id) : null;
      if (currentOwnerUserId !== previousOwnerUserId) {
        throw new LedgerError("CONFLICT", "Wallet ownership changed after the recovery request was approved");
      }
      const latestTransitionEventId = await latestWalletOwnershipTransitionEventId(connection, request.wallet_id);
      const snapshotEventId = request.ownership_snapshot_event_id === null ? null : Number(request.ownership_snapshot_event_id);
      if (latestTransitionEventId !== snapshotEventId) {
        throw new LedgerError("CONFLICT", "Wallet ownership history changed after the recovery request was approved");
      }

      const activeHold = (await rows<RowDataPacket & { id: number }>(
        connection,
        "SELECT id FROM holds WHERE account_id = ? AND status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1 FOR UPDATE",
        [account.id],
      ))[0];
      if (activeHold) {
        throw new LedgerError("CONFLICT", "Wallet ownership cannot change while active funds holds remain");
      }
      const inFlightTransfer = (await rows<RowDataPacket & { id: number }>(
        connection,
        "SELECT id FROM transfers WHERE (source_wallet_id = ? OR destination_wallet_id = ?) AND status IN ('PENDING', 'PROCESSING', 'REVERSAL_PENDING') LIMIT 1 FOR UPDATE",
        [request.wallet_id, request.wallet_id],
      ))[0];
      if (inFlightTransfer) {
        throw new LedgerError("CONFLICT", "Wallet ownership cannot change while a transfer is in flight");
      }

      if (currentOwnerUserId === null) {
        await execute(
          connection,
          "INSERT INTO wallet_owners (user_id, wallet_id, created_at) VALUES (?, ?, NOW())",
          [Number(target.id), request.wallet_id],
        );
      } else {
        const updated = await execute(
          connection,
          "UPDATE wallet_owners SET user_id = ?, created_at = NOW() WHERE wallet_id = ? AND user_id = ?",
          [Number(target.id), request.wallet_id, currentOwnerUserId],
        );
        if (updated.affectedRows !== 1) {
          throw new LedgerError("CONFLICT", "Wallet owner changed while confirmation was being processed");
        }
      }

      // A previous owner's approval must never carry across a wallet reassignment.
      await execute(
        connection,
        "UPDATE wallet_beneficiaries SET status = 'REJECTED', verified_at = NULL WHERE wallet_id = ? AND status IN ('PENDING', 'ACTIVE')",
        [request.wallet_id],
      );
      await execute(
        connection,
        "UPDATE wallet_ownership_recovery_requests SET status = 'COMPLETED', confirmed_at = NOW(), completed_at = NOW() WHERE id = ? AND status = 'PENDING_RECIPIENT_CONFIRMATION'",
        [requestId],
      );
      await writeWalletOwnershipEvent(connection, {
        walletId: request.wallet_id,
        previousOwnerUserId,
        newOwnerUserId: Number(target.id),
        actorUserId: Number(target.id),
        eventType: "RECOVERED",
        recoveryRequestId: requestId,
        reason: request.reason,
      });
      await connection.commit();
      return { requestId: String(requestId), walletId: request.wallet_id, userId: Number(target.id), completed: true };
    } catch (error) {
      await connection.rollback();
      if ((error as { code?: string })?.code === "ER_DUP_ENTRY") {
        throw new LedgerError("CONFLICT", "Wallet ownership changed while recovery was being confirmed");
      }
      throw error;
    } finally {
      connection.release();
    }
  },

  async declineWalletOwnershipRecoveryForUser(targetUserId: number, requestId: number, rejectionReason: string) {
    const normalizedReason = rejectionReason.trim();
    if (normalizedReason.length < 3 || normalizedReason.length > 255) {
      throw new LedgerError("VALIDATION", "Decline reason must contain 3 to 255 characters");
    }
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet recovery");
    const connection = await pool.getConnection();
    try {
      await beginOwnershipTransaction(connection);
      const candidate = (await rows<RowDataPacket & { wallet_id: string }>(
        connection,
        "SELECT wallet_id FROM wallet_ownership_recovery_requests WHERE id = ? AND target_user_id = ? LIMIT 1",
        [requestId, targetUserId],
      ))[0];
      if (!candidate) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      await connection.query(
        "SELECT id FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [candidate.wallet_id],
      );
      const target = await requireCustomerTarget(connection, targetUserId);
      const request = (await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        target_user_id: number;
        status: string;
      }>(
        connection,
        "SELECT id, wallet_id, previous_owner_user_id, target_user_id, status FROM wallet_ownership_recovery_requests WHERE id = ? AND target_user_id = ? LIMIT 1 FOR UPDATE",
        [requestId, targetUserId],
      ))[0];
      if (!request) throw new LedgerError("NOT_FOUND", "Recovery request not found");
      if (request.status !== "PENDING_RECIPIENT_CONFIRMATION") {
        throw new LedgerError("CONFLICT", "Recovery request is no longer awaiting customer confirmation");
      }
      const previousOwnerUserId = request.previous_owner_user_id === null ? null : Number(request.previous_owner_user_id);
      // Declining does not change ownership; allow the target to close a stale
      // offer after an intervening ownership transition.
      await execute(
        connection,
        "UPDATE wallet_ownership_recovery_requests SET status = 'REJECTED', rejected_by_user_id = ?, rejection_reason = ?, rejected_at = NOW() WHERE id = ? AND status = 'PENDING_RECIPIENT_CONFIRMATION'",
        [Number(target.id), normalizedReason, requestId],
      );
      await writeWalletOwnershipEvent(connection, {
        walletId: request.wallet_id,
        previousOwnerUserId,
        newOwnerUserId: Number(target.id),
        actorUserId: Number(target.id),
        eventType: "RECOVERY_REJECTED",
        recoveryRequestId: requestId,
        reason: normalizedReason,
      });
      await connection.commit();
      return { requestId: String(requestId), walletId: request.wallet_id, status: "REJECTED" as const };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listWalletOwnershipEventsForAdmins(walletId?: string, limit = 100) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for wallet ownership audit");
    const connection = await pool.getConnection();
    try {
      const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
      const where = walletId ? "WHERE event.wallet_id = ?" : "";
      const values: unknown[] = walletId ? [walletId, safeLimit] : [safeLimit];
      const found = await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        previous_owner_name: string | null;
        new_owner_user_id: number | null;
        new_owner_name: string | null;
        actor_user_id: number;
        actor_name: string | null;
        event_type: string;
        recovery_request_id: number | null;
        reason: string;
        created_at: Date | string;
      }>(
        connection,
        `SELECT event.id, event.wallet_id, event.previous_owner_user_id, previous_owner.name AS previous_owner_name, event.new_owner_user_id, new_owner.name AS new_owner_name, event.actor_user_id, actor.name AS actor_name, event.event_type, event.recovery_request_id, event.reason, event.created_at FROM wallet_ownership_events event LEFT JOIN users previous_owner ON previous_owner.id = event.previous_owner_user_id LEFT JOIN users new_owner ON new_owner.id = event.new_owner_user_id JOIN users actor ON actor.id = event.actor_user_id ${where} ORDER BY event.created_at DESC, event.id DESC LIMIT ?`,
        values,
      );
      return found.map((item) => ({
        eventId: String(item.id),
        walletId: item.wallet_id,
        previousOwnerUserId: item.previous_owner_user_id === null ? null : Number(item.previous_owner_user_id),
        previousOwnerName: item.previous_owner_name || null,
        newOwnerUserId: item.new_owner_user_id === null ? null : Number(item.new_owner_user_id),
        newOwnerName: item.new_owner_name || null,
        actorUserId: Number(item.actor_user_id),
        actorName: item.actor_name || "User",
        eventType: item.event_type,
        recoveryRequestId: item.recovery_request_id === null ? null : String(item.recovery_request_id),
        reason: item.reason,
        createdAt: asIso(item.created_at),
      }));
    } finally {
      connection.release();
    }
  },

  async listWalletOwnershipEventsForUser(userId: number, limit = 50) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for customer wallet history");
    const connection = await pool.getConnection();
    try {
      const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
      const found = await rows<RowDataPacket & {
        id: number;
        wallet_id: string;
        previous_owner_user_id: number | null;
        new_owner_user_id: number | null;
        event_type: string;
        reason: string;
        created_at: Date | string;
      }>(
        connection,
        "SELECT id, wallet_id, previous_owner_user_id, new_owner_user_id, event_type, reason, created_at FROM wallet_ownership_events WHERE previous_owner_user_id = ? OR new_owner_user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
        [userId, userId, safeLimit],
      );
      return found.map((item) => ({
        eventId: String(item.id),
        walletId: item.wallet_id,
        previousOwnerUserId: item.previous_owner_user_id === null ? null : Number(item.previous_owner_user_id),
        newOwnerUserId: item.new_owner_user_id === null ? null : Number(item.new_owner_user_id),
        eventType: item.event_type,
        reason: item.reason,
        createdAt: asIso(item.created_at),
      }));
    } finally {
      connection.release();
    }
  },
    async getWalletBalance(walletId: string) {
    const pool = await acquirePool();
    if (!pool) return demoLedger.getWalletBalance(walletId);
    const connection = await pool.getConnection();
    try {
      const account = (await rows<AccountRow>(connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1",
        [walletId]))[0];
      if (!account) throw new LedgerError("NOT_FOUND", `Wallet ${walletId} has no ledger account`);
      const values = await balanceAndHolds(connection, account.id);
      return {
        walletId,
        ledger: formatMoney(values.ledger),
        held: formatMoney(values.held),
        available: formatMoney(values.ledger - values.held),
        currency: "INR" as const,
      };
    } finally {
      connection.release();
    }
  },

  async createTransfer(input: LedgerTransferInput) {
    if (!input.idempotencyKey.trim()) throw new LedgerError("VALIDATION", "Idempotency-Key is required");
    if (input.sourceWalletId === input.destinationWalletId) throw new LedgerError("VALIDATION", "Source and destination wallets must be different");
    const amount = parseMoney(input.amount);
    const normalized = {
      sourceWalletId: input.sourceWalletId,
      destinationWalletId: input.destinationWalletId,
      amount: formatMoney(amount),
      reason: input.reason?.trim() || "Internal transfer",
    };
    const requestHash = createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
    const pool = await acquirePool();
    if (!pool) {
      if (input.ownerUserId !== undefined) {
        throw new Error("DATABASE_URL is required for customer wallet transfers");
      }
      return demoLedger.createTransfer(input);
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await execute(connection,
        "INSERT INTO idempotency_records (principal_id, `key`, request_hash, status, response, expires_at, created_at) VALUES (?, ?, ?, 'IN_PROGRESS', NULL, DATE_ADD(NOW(), INTERVAL 1 DAY), NOW()) ON DUPLICATE KEY UPDATE id = id",
        [input.principalId, input.idempotencyKey, requestHash]);
      const previous = (await rows<IdempotencyRow>(connection,
        "SELECT request_hash, status, response FROM idempotency_records WHERE principal_id = ? AND `key` = ? FOR UPDATE",
        [input.principalId, input.idempotencyKey]))[0];
      if (!previous) throw new Error("Idempotency record could not be claimed");
      if (previous.request_hash !== requestHash) throw new LedgerError("CONFLICT", "Idempotency key was already used with a different payload");
      if (previous.status === "SUCCEEDED" && previous.response) {
        const response = JSON.parse(previous.response);
        await connection.commit();
        return response;
      }
      if (previous.status !== "IN_PROGRESS") throw new LedgerError("CONFLICT", "Idempotency key is not in a retryable state");

      const accounts = await accountRowsForWallets(connection, [input.sourceWalletId, input.destinationWalletId]);
      const source = accounts.find((account) => account.wallet_id === input.sourceWalletId);
      const destination = accounts.find((account) => account.wallet_id === input.destinationWalletId);
      if (!source || !destination) throw new LedgerError("NOT_FOUND", "Source or destination wallet was not found");
      if (source.status !== "ACTIVE" || destination.status !== "ACTIVE") throw new LedgerError("INVALID_STATE", "Both wallet accounts must be active");
      if (input.ownerUserId !== undefined) {
        // Current locking reads after locking both wallet rows serialize
        // authorization with administrator-controlled ownership recovery.
        const sourceOwner = (await rows<RowDataPacket & { id: number }>(
          connection,
          "SELECT id FROM wallet_owners WHERE user_id = ? AND wallet_id = ? LIMIT 1 FOR UPDATE",
          [input.ownerUserId, input.sourceWalletId],
        ))[0];
        if (!sourceOwner) throw new LedgerError("NOT_FOUND", "Wallet not found");
        const beneficiary = (await rows<RowDataPacket & { id: number }>(
          connection,
          "SELECT beneficiary.id FROM wallet_beneficiaries beneficiary JOIN wallet_owners recipient ON recipient.wallet_id = beneficiary.wallet_id AND recipient.user_id = beneficiary.recipient_user_id WHERE beneficiary.user_id = ? AND beneficiary.wallet_id = ? AND beneficiary.status = 'ACTIVE' LIMIT 1 FOR UPDATE",
          [input.ownerUserId, input.destinationWalletId],
        ))[0];
        if (!beneficiary) throw new LedgerError("NOT_FOUND", "Beneficiary not found");
      }
      // Current locking reads prevent stale balances after waiting behind
      // another debit or an ownership transition.
      const sourceBalance = await lockedWalletBalanceAndHolds(connection, source.id);
      if (sourceBalance.ledger - sourceBalance.held < amount) throw new LedgerError("INSUFFICIENT_FUNDS", "Insufficient available balance");

      const reference = `trf_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
      const transactionId = await writePosting(connection, reference, "TRANSFER", [
        { accountId: source.id, entryType: "DEBIT", amount },
        { accountId: destination.id, entryType: "CREDIT", amount },
      ]);
      const createdAt = new Date().toISOString();
      const transferInsert = await execute(connection,
        "INSERT INTO transfers (reference, source_wallet_id, destination_wallet_id, amount, reason, status, ledger_transaction_id, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'COMPLETED', ?, ?, NOW(), NOW())",
        [reference, input.sourceWalletId, input.destinationWalletId, formatMoney(amount), normalized.reason, transactionId, input.idempotencyKey]);
      const transfer = {
        id: String(transferInsert.insertId),
        reference,
        sourceWalletId: input.sourceWalletId,
        destinationWalletId: input.destinationWalletId,
        amount: formatMoney(amount),
        reason: normalized.reason,
        status: "COMPLETED" as const,
        ledgerTransactionId: String(transactionId),
        createdAt,
        idempotencyKey: input.idempotencyKey,
      };
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('transfer.completed', ?, ?, NOW())",
        [transfer.id, JSON.stringify(transfer)]);
      await execute(connection,
        "UPDATE idempotency_records SET status = 'SUCCEEDED', response = ? WHERE principal_id = ? AND `key` = ?",
        [JSON.stringify(transfer), input.principalId, input.idempotencyKey]);
      await connection.commit();
      return transfer;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listTransfers() {
    const pool = await acquirePool();
    if (!pool) return demoLedger.listTransfers();
    const connection = await pool.getConnection();
    try {
      const found = await rows<TransferRow>(connection,
        "SELECT id, reference, source_wallet_id, destination_wallet_id, amount, reason, status, ledger_transaction_id, idempotency_key, created_at FROM transfers ORDER BY created_at DESC, id DESC");
      return found.map(mapTransfer);
    } finally {
      connection.release();
    }
  },

  async getTransfer(id: string) {
    const pool = await acquirePool();
    if (!pool) return demoLedger.getTransfer(id);
    const connection = await pool.getConnection();
    try {
      const found = await rows<TransferRow>(connection,
        "SELECT id, reference, source_wallet_id, destination_wallet_id, amount, reason, status, ledger_transaction_id, idempotency_key, created_at FROM transfers WHERE CAST(id AS CHAR) = ? OR reference = ? LIMIT 1",
        [id, id]);
      if (!found[0]) throw new LedgerError("NOT_FOUND", "Transfer not found");
      return mapTransfer(found[0]);
    } finally {
      connection.release();
    }
  },

  async cancelTransfer(id: string) {
    const pool = await acquirePool();
    if (!pool) return demoLedger.cancelTransfer(id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const transfer = await findTransfer(connection, id);
      if (!transfer) throw new LedgerError("NOT_FOUND", "Transfer not found");
      if (transfer.status === "CANCELLED") {
        await connection.commit();
        return mapTransfer(transfer);
      }
      if (transfer.status !== "PENDING" && transfer.status !== "PROCESSING") throw new LedgerError("INVALID_STATE", "Only pending or processing transfers can be cancelled");
      await execute(connection, "UPDATE transfers SET status = 'CANCELLED', updated_at = NOW() WHERE id = ?", [transfer.id]);
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('transfer.cancelled', ?, ?, NOW())",
        [String(transfer.id), JSON.stringify({ reason: "operator_cancelled" })]);
      await connection.commit();
      return { ...mapTransfer(transfer), status: "CANCELLED" as const };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async reverseTransfer(id: string, reason: string) {
    const pool = await acquirePool();
    if (!pool) return demoLedger.reverseTransfer(id, reason);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const transfer = await findTransfer(connection, id);
      if (!transfer) throw new LedgerError("NOT_FOUND", "Transfer not found");
      if (transfer.status === "REVERSED") {
        await connection.commit();
        return mapTransfer(transfer);
      }
      if (transfer.status !== "COMPLETED" && transfer.status !== "REVERSAL_PENDING") throw new LedgerError("INVALID_STATE", "Only completed or reversal-pending transfers can be reversed");
      const accounts = await accountRowsForWallets(connection, [transfer.source_wallet_id, transfer.destination_wallet_id]);
      const source = accounts.find((account) => account.wallet_id === transfer.source_wallet_id);
      const destination = accounts.find((account) => account.wallet_id === transfer.destination_wallet_id);
      if (!source || !destination) throw new LedgerError("NOT_FOUND", "Transfer wallet account was not found");
      const amount = parseMoney(String(transfer.amount));
      const destinationBalance = await balanceAndHolds(connection, destination.id);
      if (destinationBalance.ledger - destinationBalance.held < amount) {
        await execute(connection, "UPDATE transfers SET status = 'REVERSAL_PENDING', updated_at = NOW() WHERE id = ?", [transfer.id]);
        await execute(connection,
          "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('transfer.reversal_pending', ?, ?, NOW())",
          [String(transfer.id), JSON.stringify({ reason })]);
        await connection.commit();
        return { ...mapTransfer(transfer), status: "REVERSAL_PENDING" as const };
      }
      const reversalReference = `rev_${transfer.reference}`;
      const transactionId = await writePosting(connection, reversalReference, "REVERSAL", [
        { accountId: destination.id, entryType: "DEBIT", amount },
        { accountId: source.id, entryType: "CREDIT", amount },
      ]);
      await execute(connection,
        "INSERT INTO reversals (transfer_id, reason, status, ledger_transaction_id, created_at) VALUES (?, ?, 'POSTED', ?, NOW())",
        [transfer.id, reason, transactionId]);
      await execute(connection, "UPDATE transfers SET status = 'REVERSED', updated_at = NOW() WHERE id = ?", [transfer.id]);
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('transfer.reversed', ?, ?, NOW())",
        [String(transfer.id), JSON.stringify({ reason, ledgerTransactionId: String(transactionId) })]);
      await connection.commit();
      return { ...mapTransfer(transfer), status: "REVERSED" as const };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async createHold(walletId: string, value: string | number, reason?: string) {
    const amount = parseMoney(value);
    const pool = await acquirePool();
    if (!pool) return demoLedger.createHold(walletId, value, reason);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const account = (await accountRowsForWallets(connection, [walletId]))[0];
      if (!account) throw new LedgerError("NOT_FOUND", "Wallet not found");
      if (account.status !== "ACTIVE") throw new LedgerError("INVALID_STATE", "Wallet account is not active");
      const balance = await balanceAndHolds(connection, account.id);
      if (balance.ledger - balance.held < amount) throw new LedgerError("INSUFFICIENT_FUNDS", "Insufficient available balance for hold");
      const inserted = await execute(connection,
        "INSERT INTO holds (account_id, amount, status, reason, created_at) VALUES (?, ?, 'ACTIVE', ?, NOW())",
        [account.id, formatMoney(amount), reason ?? null]);
      await connection.commit();
      return { id: String(inserted.insertId), accountId: account.id, walletId, amount: formatMoney(amount), status: "ACTIVE" as const, reason: reason ?? null };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listHolds() {
    const pool = await acquirePool();
    if (!pool) return demoLedger.listHolds();
    const connection = await pool.getConnection();
    try {
      const found = await rows<RowDataPacket & {
        id: number;
        wallet_id: string | null;
        amount: string | number;
        status: "ACTIVE" | "CAPTURED" | "RELEASED" | "EXPIRED";
        reason: string | null;
        expires_at: Date | string | null;
      }>(connection,
        "SELECT h.id, account.wallet_id, h.amount, h.status, h.reason, h.expires_at FROM holds h JOIN ledger_accounts account ON account.id = h.account_id ORDER BY h.created_at DESC, h.id DESC");
      return found.map((hold) => ({
        id: String(hold.id),
        walletId: hold.wallet_id ?? "",
        amount: formatMoney(asAmount(hold.amount)),
        status: hold.status,
        reason: hold.reason,
        expiresAt: hold.expires_at ? asIso(hold.expires_at) : null,
      }));
    } finally {
      connection.release();
    }
  },

  async releaseHold(id: string) {
    const pool = await acquirePool();
    if (!pool) return demoLedger.releaseHold(id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const found = await rows<HoldRow>(connection, "SELECT id, account_id, amount, status, reason, expires_at, created_at FROM holds WHERE id = ? FOR UPDATE", [id]);
      const hold = found[0];
      if (!hold) throw new LedgerError("NOT_FOUND", "Hold not found");
      if (hold.status !== "ACTIVE") throw new LedgerError("INVALID_STATE", "Only active holds can be released");
      await execute(connection, "UPDATE holds SET status = 'RELEASED' WHERE id = ?", [id]);
      await connection.commit();
      return { id: String(hold.id), accountId: hold.account_id, amount: String(hold.amount), status: "RELEASED" as const, reason: hold.reason };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listOutboxEvents(limit = 100) {
    const boundedLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const pool = await acquirePool();
    if (!pool) {
      return demoLedger.listOutboxEvents(boundedLimit).map((event) => ({
        id: event.id,
        type: event.type,
        aggregateId: event.aggregateId,
        createdAt: event.createdAt,
        publishedAt: null,
        status: "PENDING" as const,
      }));
    }
    const connection = await pool.getConnection();
    try {
      const found = await rows<RowDataPacket & {
        id: number;
        type: string;
        aggregate_id: string;
        created_at: Date | string;
        published_at: Date | string | null;
      }>(connection,
        "SELECT id, type, aggregate_id, created_at, published_at FROM outbox_events ORDER BY created_at DESC, id DESC LIMIT ?",
        [boundedLimit]);
      return found.map((event) => ({
        id: String(event.id),
        type: event.type,
        aggregateId: event.aggregate_id,
        createdAt: asIso(event.created_at),
        publishedAt: event.published_at ? asIso(event.published_at) : null,
        status: event.published_at ? "PUBLISHED" as const : "PENDING" as const,
      }));
    } finally {
      connection.release();
    }
  },

  async listRiskAssessments(limit = 100) {
    const boundedLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const pool = await acquirePool();
    if (!pool) {
      requireDb(pool);
      return [];
    }
    const connection = await pool.getConnection();
    try {
      const found = await rows<RiskAssessmentRow>(
        connection,
        "SELECT id, transfer_id, request_key, customer_reference, transfer_reference, amount, currency, score, decision, assessment_status, ruleset_version, reasons, error_code, review_status, reviewed_by, reviewed_at, review_note, created_at FROM risk_assessments ORDER BY created_at DESC, id DESC LIMIT ?",
        [boundedLimit],
      );
      return found.map(mapRiskAssessment);
    } finally {
      connection.release();
    }
  },

  async assessTransferRisk(transferId: string, idempotencyKey: string) {
    const key = idempotencyKey.trim();
    if (!key || key.length > 255) throw new LedgerError("VALIDATION", "A valid Idempotency-Key is required");
    const requestKey = createHash("sha256").update(`risk-assessment:${transferId}:${key}`).digest("hex");
    const pool = await acquirePool();
    if (!pool) {
      requireDb(pool);
      throw new Error("DATABASE_URL is required for risk assessment persistence");
    }

    let transfer: {
      id: number;
      reference: string;
      source_wallet_id: string;
      destination_wallet_id: string;
      amount: string | number;
      currency: string;
      user_id: number | null;
      created_at: Date | string;
    } | null = null;
    let existing: RiskAssessmentRow | undefined;
    let transactionCount10m = 0;
    let transactionCount24h = 0;
    let isNewBeneficiary = true;

    const connection = await pool.getConnection();
    try {
      existing = (await rows<RiskAssessmentRow>(
        connection,
        "SELECT id, transfer_id, request_key, customer_reference, transfer_reference, amount, currency, score, decision, assessment_status, ruleset_version, reasons, error_code, review_status, reviewed_by, reviewed_at, review_note, created_at FROM risk_assessments WHERE request_key = ? LIMIT 1",
        [requestKey],
      ))[0];
      if (existing?.assessment_status === "SUCCEEDED") return mapRiskAssessment(existing);

      const transferRows = await rows<RowDataPacket & {
        id: number;
        reference: string;
        source_wallet_id: string;
        destination_wallet_id: string;
        amount: string | number;
        currency: string;
        user_id: number | null;
        created_at: Date | string;
      }>(
        connection,
        "SELECT transfer.id, transfer.reference, transfer.source_wallet_id, transfer.destination_wallet_id, transfer.amount, account.currency, owner.user_id, transfer.created_at FROM transfers transfer JOIN ledger_accounts account ON account.wallet_id = transfer.source_wallet_id LEFT JOIN wallet_owners owner ON owner.wallet_id = transfer.source_wallet_id WHERE CAST(transfer.id AS CHAR) = ? OR transfer.reference = ? LIMIT 1",
        [transferId, transferId],
      );
      const foundTransfer = transferRows[0];
      if (!foundTransfer) throw new LedgerError("NOT_FOUND", "Transfer not found");
      transfer = foundTransfer;

      const activity = (await rows<RowDataPacket & {
        count_10m: number | string;
        count_24h: number | string;
      }>(
        connection,
        "SELECT COUNT(*) AS count_24h, COALESCE(SUM(CASE WHEN created_at >= DATE_SUB(?, INTERVAL 10 MINUTE) THEN 1 ELSE 0 END), 0) AS count_10m FROM transfers WHERE source_wallet_id = ? AND id < ? AND created_at >= DATE_SUB(?, INTERVAL 24 HOUR) AND created_at <= ?",
        [transfer.created_at, transfer.source_wallet_id, transfer.id, transfer.created_at, transfer.created_at],
      ))[0];
      transactionCount10m = Number(activity?.count_10m ?? 0);
      transactionCount24h = Number(activity?.count_24h ?? 0);

      const priorBeneficiary = (await rows<RowDataPacket & { id: number }>(
        connection,
        "SELECT id FROM transfers WHERE source_wallet_id = ? AND destination_wallet_id = ? AND id < ? LIMIT 1",
        [transfer.source_wallet_id, transfer.destination_wallet_id, transfer.id],
      ))[0];
      isNewBeneficiary = !priorBeneficiary;
    } finally {
      connection.release();
    }

    if (!transfer) throw new LedgerError("NOT_FOUND", "Transfer not found");

    // Stable pseudonymous reference; do not send database user IDs or wallet IDs
    // to the separate service.
    const customerReference = `cust_${createHash("sha256")
      .update(transfer.user_id === null
        ? `wallet:${transfer.source_wallet_id}`
        : `customer:${transfer.user_id}`)
      .digest("hex")
      .slice(0, 32)}`;

    let assessment: {
      status: "SUCCEEDED" | "FAILED";
      score: number | null;
      decision: "APPROVE" | "REVIEW" | "DECLINE" | null;
      rulesetVersion: string | null;
      reasons: Array<{ code: string; description: string; points: number }>;
      errorCode: string | null;
      reviewStatus: "NOT_REQUIRED" | "PENDING_REVIEW" | "REQUIRES_RETRY";
    };

    try {
      if (transfer.currency !== "INR") {
        throw new RiskServiceError("RISK_SERVICE_REJECTED", "The current risk ruleset supports INR transfers only");
      }
      const risk = await requestRiskScore({
        customer_reference: customerReference,
        transfer_reference: transfer.reference,
        amount: String(transfer.amount),
        currency: "INR",
        transaction_count_10m: transactionCount10m,
        transaction_count_24h: transactionCount24h,
        // The ledger schema does not yet persist failed customer attempts. Do not
        // infer them from reversals or operator cancellations; send the honest zero.
        failed_attempts_1h: 0,
        is_new_beneficiary: isNewBeneficiary,
      });
      assessment = {
        status: "SUCCEEDED",
        score: risk.score,
        decision: risk.decision,
        rulesetVersion: risk.ruleset_version,
        reasons: risk.reasons,
        errorCode: null,
        reviewStatus: risk.decision === "APPROVE" ? "NOT_REQUIRED" : "PENDING_REVIEW",
      };
    } catch (error) {
      const errorCode = error instanceof RiskServiceError ? error.code : "RISK_SERVICE_UNAVAILABLE";
      assessment = {
        status: "FAILED",
        score: null,
        decision: null,
        rulesetVersion: null,
        reasons: [],
        errorCode,
        reviewStatus: "REQUIRES_RETRY",
      };
    }

    const saveConnection = await pool.getConnection();
    try {
      if (existing) {
        await execute(saveConnection,
          "UPDATE risk_assessments SET customer_reference = ?, transfer_reference = ?, amount = ?, currency = ?, score = ?, decision = ?, assessment_status = ?, ruleset_version = ?, reasons = ?, error_code = ?, review_status = ?, reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, created_at = NOW() WHERE id = ?",
          [
            customerReference,
            transfer.reference,
            String(transfer.amount),
            transfer.currency,
            assessment.score,
            assessment.decision,
            assessment.status,
            assessment.rulesetVersion,
            JSON.stringify(assessment.reasons),
            assessment.errorCode,
            assessment.reviewStatus,
            existing.id,
          ]);
      } else {
        await execute(saveConnection,
          "INSERT INTO risk_assessments (transfer_id, request_key, customer_reference, transfer_reference, amount, currency, score, decision, assessment_status, ruleset_version, reasons, error_code, review_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())",
          [
            transfer.id,
            requestKey,
            customerReference,
            transfer.reference,
            String(transfer.amount),
            transfer.currency,
            assessment.score,
            assessment.decision,
            assessment.status,
            assessment.rulesetVersion,
            JSON.stringify(assessment.reasons),
            assessment.errorCode,
            assessment.reviewStatus,
          ]);
      }
    } catch (error) {
      // Concurrent calls with the same request key may both reach the service.
      // The unique key collapses them into one durable result.
      if ((error as { code?: string })?.code !== "ER_DUP_ENTRY") throw error;
      const [winner] = await rows<RiskAssessmentRow>(
        saveConnection,
        "SELECT id, transfer_id, request_key, customer_reference, transfer_reference, amount, currency, score, decision, assessment_status, ruleset_version, reasons, error_code, review_status, reviewed_by, reviewed_at, review_note, created_at FROM risk_assessments WHERE request_key = ? LIMIT 1",
        [requestKey],
      );
      if (!winner) throw error;
      if (winner.assessment_status === "FAILED" && assessment.status === "SUCCEEDED") {
        await execute(saveConnection,
          "UPDATE risk_assessments SET score = ?, decision = ?, assessment_status = 'SUCCEEDED', ruleset_version = ?, reasons = ?, error_code = NULL, review_status = ?, created_at = NOW() WHERE id = ?",
          [assessment.score, assessment.decision, assessment.rulesetVersion, JSON.stringify(assessment.reasons), assessment.reviewStatus, winner.id]);
      }
    } finally {
      saveConnection.release();
    }

    const resultConnection = await pool.getConnection();
    try {
      const saved = (await rows<RiskAssessmentRow>(
        resultConnection,
        "SELECT id, transfer_id, request_key, customer_reference, transfer_reference, amount, currency, score, decision, assessment_status, ruleset_version, reasons, error_code, review_status, reviewed_by, reviewed_at, review_note, created_at FROM risk_assessments WHERE request_key = ? LIMIT 1",
        [requestKey],
      ))[0];
      if (!saved) throw new Error("Risk assessment was not persisted");
      return mapRiskAssessment(saved);
    } finally {
      resultConnection.release();
    }
  },

  async reviewRiskAssessment(
    assessmentId: string,
    reviewerId: number,
    decision: "APPROVED" | "REJECTED",
    note: string,
  ) {
    const normalizedNote = note.trim();
    if (!normalizedNote || normalizedNote.length > 500) {
      throw new LedgerError("VALIDATION", "A review note of 1 to 500 characters is required");
    }
    const pool = await acquirePool();
    if (!pool) {
      requireDb(pool);
      throw new Error("DATABASE_URL is required for risk assessment review");
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const current = (await rows<RowDataPacket & {
        id: number;
        transfer_reference: string;
        score: number | null;
        decision: string | null;
        assessment_status: string;
        review_status: string;
      }>(
        connection,
        "SELECT id, transfer_reference, score, decision, assessment_status, review_status FROM risk_assessments WHERE CAST(id AS CHAR) = ? LIMIT 1 FOR UPDATE",
        [assessmentId],
      ))[0];
      if (!current) throw new LedgerError("NOT_FOUND", "Risk assessment not found");
      if (current.assessment_status !== "SUCCEEDED" || current.review_status !== "PENDING_REVIEW") {
        throw new LedgerError("INVALID_STATE", "Only successful assessments awaiting review can be decided");
      }
      await execute(connection,
        "UPDATE risk_assessments SET review_status = ?, reviewed_by = ?, reviewed_at = NOW(), review_note = ? WHERE id = ?",
        [decision, reviewerId, normalizedNote, current.id]);
      await execute(connection,
        "INSERT INTO operations_audit_events (actor_user_id, action, target_type, target_reference, note, details, created_at) VALUES (?, ?, 'RISK_ASSESSMENT', ?, ?, ?, NOW())",
        [
          reviewerId,
          decision === "APPROVED" ? "RISK_ASSESSMENT_APPROVED" : "RISK_ASSESSMENT_REJECTED",
          current.transfer_reference,
          normalizedNote,
          JSON.stringify({ assessmentId: String(current.id), score: current.score, heuristicDecision: current.decision, humanDecision: decision }),
        ]);

      await connection.commit();

      const saved = (await rows<RiskAssessmentRow>(
        connection,
        "SELECT id, transfer_id, request_key, customer_reference, transfer_reference, amount, currency, score, decision, assessment_status, ruleset_version, reasons, error_code, review_status, reviewed_by, reviewed_at, review_note, created_at FROM risk_assessments WHERE id = ? LIMIT 1",
        [current.id],
      ))[0];
      if (!saved) throw new Error("Reviewed risk assessment could not be reloaded");
      return mapRiskAssessment(saved);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async getOperationsSnapshot() {
    const [transfers, holds, outbox, integrity] = await Promise.all([
      this.listTransfers(),
      this.listHolds(),
      this.listOutboxEvents(100),
      this.integrity(),
    ]);
    const completed = transfers.filter((transfer) => transfer.status === "COMPLETED");
    const inFlight = transfers.filter((transfer) => ["PENDING", "PROCESSING"].includes(transfer.status));
    const reversed = transfers.filter((transfer) => ["REVERSED", "REVERSAL_PENDING"].includes(transfer.status));
    let paymentIntentCount = transfers.length;
    let deliveryPending = outbox.filter((event) => event.status === "PENDING").length;
    let deliveryDeadLetter = 0;
    let deliverySucceeded = 0;
    let workerLastSeenAt: string | null = null;
    const pool = await acquirePool();
    if (pool) {
      const connection = await pool.getConnection();
      try {
        const paymentCounts = await rows<RowDataPacket & { total: number }>(
          connection,
          "SELECT COUNT(*) AS total FROM payment_intents",
        );
        paymentIntentCount = Number(paymentCounts[0]?.total ?? 0);
        const deliveryCounts = await rows<RowDataPacket & { pending: number; dead_letter: number; succeeded: number }>(
          connection,
          "SELECT SUM(status IN ('PENDING','PROCESSING')) AS pending, SUM(status = 'DEAD_LETTER') AS dead_letter, SUM(status = 'SUCCEEDED') AS succeeded FROM outbox_deliveries",
        );
        deliveryPending += Number(deliveryCounts[0]?.pending ?? 0);
        deliveryDeadLetter = Number(deliveryCounts[0]?.dead_letter ?? 0);
        deliverySucceeded = Number(deliveryCounts[0]?.succeeded ?? 0);
        const heartbeat = await rows<RowDataPacket & { last_seen: Date | string | null }>(
          connection,
          "SELECT MAX(last_seen_at) AS last_seen FROM worker_heartbeats WHERE worker_name LIKE 'fincore-%'",
        );
        if (heartbeat[0]?.last_seen) workerLastSeenAt = asIso(heartbeat[0].last_seen);
      } finally {
        connection.release();
      }
    }
    return {
      asOf: new Date().toISOString(),
      paymentIntents: paymentIntentCount,
      completedTransfers: completed.length,
      inFlightTransfers: inFlight.length,
      reversedTransfers: reversed.length,
      completedAmount: formatMoney(completed.reduce((sum, transfer) => sum + parseMoney(transfer.amount), 0n)),
      activeHolds: holds.filter((hold) => hold.status === "ACTIVE").length,
      outboxPending: deliveryPending,
      outboxDeadLetter: deliveryDeadLetter,
      outboxSucceeded: deliverySucceeded,
      workerLastSeenAt,
      balancedTransactions: integrity.balancedTransactions,
      postedTransactions: integrity.postedTransactions,
      providerRails: "SANDBOX_ONLY" as const,
      webhookDispatcher: "DURABLE_OUTBOX_WORKER" as const,
      settlementProcessor: "SANDBOX_RECONCILIATION" as const,
      transfers: transfers.slice(0, 20),
      recentOutbox: outbox.slice(0, 20),
      reversals: reversed.slice(0, 20),
    };
  },

  async getStatement(walletId: string) {
    const pool = await acquirePool();
    if (!pool) return demoLedger.getStatement(walletId);
    const connection = await pool.getConnection();
    try {
      const account = (await rows<AccountRow>(connection, "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1", [walletId]))[0];
      if (!account) throw new LedgerError("NOT_FOUND", "Wallet not found");
      const balance = await balanceAndHolds(connection, account.id);
      const entries = await rows<RowDataPacket & { reference: string; entry_type: string; amount: string | number; created_at: Date | string }>(connection,
        "SELECT txn.reference, entry.entry_type, entry.amount, entry.created_at FROM ledger_entries entry JOIN ledger_transactions txn ON txn.id = entry.transaction_id WHERE entry.account_id = ? AND txn.status = 'POSTED' ORDER BY entry.id ASC",
        [account.id]);
      return {
        walletId,
        currency: "INR",
        openingBalance: "0",
        closingBalance: formatMoney(balance.ledger),
        availableBalance: formatMoney(balance.ledger - balance.held),
        lines: entries.map((entry) => ({
          reference: entry.reference,
          amount: formatMoney(entry.entry_type === "CREDIT" ? parseMoney(String(entry.amount)) : -parseMoney(String(entry.amount))),
          createdAt: asIso(entry.created_at),
        })),
      };
    } finally {
      connection.release();
    }
  },

  async integrity() {
    const pool = await acquirePool();
    if (!pool) return demoLedger.integrity();
    const connection = await pool.getConnection();
    try {
      const invalid = (await rows<RowDataPacket & { invalid: number }>(connection,
        "SELECT COUNT(*) AS invalid FROM (SELECT txn.id FROM ledger_transactions txn LEFT JOIN ledger_entries entry ON entry.transaction_id = txn.id WHERE txn.status = 'POSTED' GROUP BY txn.id HAVING COUNT(entry.id) < 2 OR COALESCE(SUM(CASE WHEN entry.entry_type = 'DEBIT' THEN entry.amount ELSE 0 END), 0) <> COALESCE(SUM(CASE WHEN entry.entry_type = 'CREDIT' THEN entry.amount ELSE 0 END), 0)) broken"))[0]?.invalid ?? 0;
      const posted = (await rows<RowDataPacket & { total: number }>(connection, "SELECT COUNT(*) AS total FROM ledger_transactions WHERE status = 'POSTED'"))[0]?.total ?? 0;
      const pending = (await rows<RowDataPacket & { total: number }>(connection, "SELECT COUNT(*) AS total FROM outbox_events WHERE published_at IS NULL"))[0]?.total ?? 0;
      return { balancedTransactions: Number(invalid) === 0, postedTransactions: Number(posted), outboxPending: Number(pending) };
    } finally {
      connection.release();
    }
  },
};
