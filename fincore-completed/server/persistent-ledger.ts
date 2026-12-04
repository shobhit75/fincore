import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import { getSqlPool } from "./db";
import { LedgerError, formatMoney, ledger as demoLedger, parseMoney } from "./ledger";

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
    await connection.beginTransaction();
    // Read the wallet handle first without a lock, then acquire locks in the
    // same order as request creation: account -> wallet owner -> beneficiary.
    // Re-read and validate the request under lock before changing its state.
    const candidate = (await rows<RowDataPacket & { wallet_id: string }>(
      connection,
      "SELECT wallet_id FROM wallet_beneficiaries WHERE id = ? AND recipient_user_id = ? LIMIT 1",
      [requestId, recipientUserId],
    ))[0];
    if (!candidate) throw new LedgerError("NOT_FOUND", "Beneficiary request not found");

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
      status: "PENDING" | "ACTIVE" | "REJECTED";
    }>(
      connection,
      "SELECT id, wallet_id, recipient_user_id, status FROM wallet_beneficiaries WHERE id = ? AND recipient_user_id = ? LIMIT 1 FOR UPDATE",
      [requestId, recipientUserId],
    ))[0];
    if (!request || request.wallet_id !== candidate.wallet_id) {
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
        "SELECT beneficiary.id, beneficiary.wallet_id, beneficiary.alias, account.currency, NULLIF(TRIM(requester.name), '') AS requester_name, beneficiary.created_at FROM wallet_beneficiaries beneficiary JOIN ledger_accounts account ON account.wallet_id = beneficiary.wallet_id JOIN users requester ON requester.id = beneficiary.user_id JOIN wallet_owners owner ON owner.wallet_id = beneficiary.wallet_id AND owner.user_id = beneficiary.recipient_user_id WHERE beneficiary.recipient_user_id = ? AND beneficiary.status = 'PENDING' AND account.status = 'ACTIVE' ORDER BY beneficiary.created_at ASC, beneficiary.id ASC",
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
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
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

  async assignWalletOwner(userId: number, walletId: string) {
    const pool = await acquirePool();
    if (!pool) throw new Error("DATABASE_URL is required for wallet provisioning");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const user = (await rows<RowDataPacket & { id: number }>(
        connection,
        "SELECT id FROM users WHERE id = ? FOR UPDATE",
        [userId],
      ))[0];
      if (!user) throw new LedgerError("NOT_FOUND", "User not found");

      const account = (await rows<AccountRow>(
        connection,
        "SELECT id, wallet_id, account_code, account_type, status FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [walletId],
      ))[0];
      if (!account) throw new LedgerError("NOT_FOUND", "Wallet not found");

      const current = (await rows<RowDataPacket & { user_id: number }>(
        connection,
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [walletId],
      ))[0];
      if (current) {
        if (Number(current.user_id) !== userId) {
          throw new LedgerError("CONFLICT", "Wallet is already assigned to another user");
        }
        await connection.commit();
        return { userId, walletId, assigned: true, alreadyAssigned: true };
      }

      await execute(
        connection,
        "INSERT INTO wallet_owners (user_id, wallet_id, created_at) VALUES (?, ?, NOW())",
        [userId, walletId],
      );
      await connection.commit();
      return { userId, walletId, assigned: true, alreadyAssigned: false };
    } catch (error) {
      await connection.rollback();
      if ((error as { code?: string })?.code === "ER_DUP_ENTRY") {
        throw new LedgerError("CONFLICT", "Wallet ownership changed concurrently; retry the operation");
      }
      throw error;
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
        // Revalidate customer authorization after locking both wallet rows.
        // This makes authorization a current read and serializes it with any
        // administrator-controlled ownership recovery/reassignment.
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
      const sourceBalance = await balanceAndHolds(connection, source.id);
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
        attemptCount: 0,
        nextAttemptAt: event.createdAt,
        lastError: null,
        deadLetteredAt: null,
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
        attempt_count: number;
        next_attempt_at: Date | string;
        last_error: string | null;
        dead_lettered_at: Date | string | null;
      }>(connection,
        "SELECT id, type, aggregate_id, created_at, published_at, attempt_count, next_attempt_at, last_error, dead_lettered_at FROM outbox_events ORDER BY created_at DESC, id DESC LIMIT ?",
        [boundedLimit]);
      return found.map((event) => ({
        id: String(event.id),
        type: event.type,
        aggregateId: event.aggregate_id,
        createdAt: asIso(event.created_at),
        publishedAt: event.published_at ? asIso(event.published_at) : null,
        attemptCount: Number(event.attempt_count),
        nextAttemptAt: asIso(event.next_attempt_at),
        lastError: event.last_error,
        deadLetteredAt: event.dead_lettered_at ? asIso(event.dead_lettered_at) : null,
        status: event.dead_lettered_at
          ? "DEAD_LETTER" as const
          : event.published_at
            ? "PUBLISHED" as const
            : "PENDING" as const,
      }));
    } finally {
      connection.release();
    }
  },

  async listRiskAssessments(limit = 100) {
    const boundedLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const transfers = await this.listTransfers();
    const chronological = [...transfers].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
    const selected = chronological.slice(-boundedLimit);
    return selected.map((transfer) => {
      const createdAt = Date.parse(transfer.createdAt);
      const prior = chronological.filter((candidate) =>
        candidate.sourceWalletId === transfer.sourceWalletId &&
        candidate.id !== transfer.id &&
        Date.parse(candidate.createdAt) < createdAt
      );
      const recent = prior.filter((candidate) => createdAt - Date.parse(candidate.createdAt) <= 10 * 60 * 1000);
      const baseline = prior
        .filter((candidate) => createdAt - Date.parse(candidate.createdAt) <= 30 * 24 * 60 * 60 * 1000)
        .map((candidate) => Number(candidate.amount))
        .filter((amount) => Number.isFinite(amount) && amount > 0)
        .sort((a, b) => a - b);
      const median = baseline.length === 0
        ? 0
        : baseline.length % 2 === 1
          ? baseline[Math.floor(baseline.length / 2)]
          : (baseline[baseline.length / 2 - 1] + baseline[baseline.length / 2]) / 2;
      const amount = Number(transfer.amount);
      const velocity = Math.min(1, recent.length / 4);
      const amountAnomaly = median > 0
        ? Math.max(0, Math.min(1, (amount / median - 1) / 4))
        : 0.25;
      const newBeneficiary = prior.some((candidate) => candidate.destinationWalletId === transfer.destinationWalletId) ? 0 : 0.5;
      const exceptions = prior.filter((candidate) =>
        createdAt - Date.parse(candidate.createdAt) <= 7 * 24 * 60 * 60 * 1000 &&
        ["CANCELLED", "REVERSAL_PENDING", "REVERSED"].includes(candidate.status)
      );
      const operationalExceptions = Math.min(1, exceptions.length / 3);
      const hour = new Date(createdAt).getUTCHours();
      const offHours = hour < 6 || hour >= 22 ? 1 : 0;
      const signals = { velocity, amountAnomaly, newBeneficiary, operationalExceptions, offHours };
      const score = Number((
        0.30 * velocity +
        0.25 * amountAnomaly +
        0.20 * newBeneficiary +
        0.15 * operationalExceptions +
        0.10 * offHours
      ).toFixed(4));
      const band = score >= 0.65 ? "HIGH" as const : score >= 0.35 ? "MEDIUM" as const : "LOW" as const;
      const reasons = [
        ...(velocity >= 0.5 ? ["Several transfers originated from this wallet within ten minutes"] : []),
        ...(amountAnomaly >= 0.5 ? ["Amount is materially above this wallet's recent transfer baseline"] : []),
        ...(newBeneficiary > 0 ? ["This is a first observed transfer to the destination wallet"] : []),
        ...(operationalExceptions > 0 ? ["Recent cancelled or reversed transfers were observed for the source wallet"] : []),
        ...(offHours > 0 ? ["Transfer timestamp falls in the UTC off-hours window"] : []),
      ];
      if (reasons.length === 0) reasons.push("No elevated signal was found in the available transfer history");
      return {
        transferId: transfer.id,
        reference: transfer.reference,
        sourceWalletId: transfer.sourceWalletId,
        destinationWalletId: transfer.destinationWalletId,
        amount: transfer.amount,
        createdAt: transfer.createdAt,
        score,
        band,
        ruleVersion: "RV-2026.12-demo",
        signals,
        reasons,
        limitations: [
          "Derived from internal ledger transfer history only",
          "No customer identity, device, IP, external beneficiary, or provider-failure telemetry is connected",
          "This is an explanatory review signal, not a fraud verdict or automated payment block",
        ],
      };
    }).reverse();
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
    return {
      asOf: new Date().toISOString(),
      paymentIntents: transfers.length,
      completedTransfers: completed.length,
      inFlightTransfers: inFlight.length,
      reversedTransfers: reversed.length,
      completedAmount: formatMoney(completed.reduce((sum, transfer) => sum + parseMoney(transfer.amount), 0n)),
      activeHolds: holds.filter((hold) => hold.status === "ACTIVE").length,
      outboxPending: integrity.outboxPending,
      outboxDeadLettered: integrity.outboxDeadLettered,
      balancedTransactions: integrity.balancedTransactions,
      postedTransactions: integrity.postedTransactions,
      providerRails: "NOT_CONNECTED" as const,
      webhookDispatcher: process.env.FINCORE_OUTBOX_ENABLED === "true" ? "ENABLED" as const : "DISABLED" as const,
      settlementProcessor: "NOT_CONNECTED" as const,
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
    if (!pool) {
      const demo = await demoLedger.integrity();
      return { ...demo, outboxDeadLettered: 0 };
    }
    const connection = await pool.getConnection();
    try {
      const invalid = (await rows<RowDataPacket & { invalid: number }>(connection,
        "SELECT COUNT(*) AS invalid FROM (SELECT txn.id FROM ledger_transactions txn LEFT JOIN ledger_entries entry ON entry.transaction_id = txn.id WHERE txn.status = 'POSTED' GROUP BY txn.id HAVING COUNT(entry.id) < 2 OR COALESCE(SUM(CASE WHEN entry.entry_type = 'DEBIT' THEN entry.amount ELSE 0 END), 0) <> COALESCE(SUM(CASE WHEN entry.entry_type = 'CREDIT' THEN entry.amount ELSE 0 END), 0)) broken"))[0]?.invalid ?? 0;
      const posted = (await rows<RowDataPacket & { total: number }>(connection, "SELECT COUNT(*) AS total FROM ledger_transactions WHERE status = 'POSTED'"))[0]?.total ?? 0;
      const pending = (await rows<RowDataPacket & { total: number }>(
        connection,
        "SELECT COUNT(*) AS total FROM outbox_events WHERE published_at IS NULL AND dead_lettered_at IS NULL",
      ))[0]?.total ?? 0;
      const deadLettered = (await rows<RowDataPacket & { total: number }>(
        connection,
        "SELECT COUNT(*) AS total FROM outbox_events WHERE dead_lettered_at IS NOT NULL",
      ))[0]?.total ?? 0;
      return {
        balancedTransactions: Number(invalid) === 0,
        postedTransactions: Number(posted),
        outboxPending: Number(pending),
        outboxDeadLettered: Number(deadLettered),
      };
    } finally {
      connection.release();
    }
  },
};
