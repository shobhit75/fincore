import { createHash, randomUUID } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "./db";
import { assertWalletOwnership } from "./persistent-ledger";
import { formatMoney, LedgerError, parseMoney } from "./ledger";
import { signSandboxWebhook, verifySandboxWebhookSignature } from "./sandbox-provider";
import { paymentService, type SandboxWebhookEvent } from "./payment-service";

type PaymentRow = RowDataPacket & {
  id: number;
  reference: string;
  user_id: number;
  wallet_id: string;
  provider: string;
  provider_payment_id: string;
  amount: string | number;
  currency: string;
  status: "CREATED" | "SUCCEEDED" | "FAILED";
  ledger_transaction_id: number | null;
};
type RefundRow = RowDataPacket & {
  id: number;
  reference: string;
  payment_intent_id: number;
  user_id: number;
  amount: string | number;
  reason: string;
  status: "SUCCEEDED" | "FAILED";
  error_code: string | null;
  ledger_transaction_id: number | null;
  created_at: Date | string;
  completed_at: Date | string | null;
};
type AccountRow = RowDataPacket & {
  id: number;
  wallet_id: string | null;
  account_code: string;
  status: string;
};
type DisputeRow = RowDataPacket & {
  id: number;
  reference: string;
  payment_intent_id: number;
  payment_reference: string;
  user_id: number;
  reason: string;
  status: "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";
  opened_at: Date | string;
  updated_at: Date | string;
  closed_at: Date | string | null;
};
type ReconciliationRunRow = RowDataPacket & {
  id: number;
  reference: string;
  provider: string;
  status: "MATCHED" | "EXCEPTIONS";
  total_items: number;
  matched_items: number;
  exception_items: number;
  created_at: Date | string;
};
type InternalRecord = {
  recordType: "PAYMENT" | "REFUND";
  externalReference: string;
  internalReference: string;
  amount: string;
  currency: string;
};
export type SettlementInputRecord = {
  externalReference: string;
  recordType: "PAYMENT" | "REFUND";
  amount: string;
  currency: string;
  status: "SETTLED" | "FAILED";
};

async function recordAudit(connection: PoolConnection, actorUserId: number, action: string, targetType: string, targetReference: string, details: unknown, note?: string): Promise<void> {
  if (!Number.isInteger(actorUserId) || actorUserId < 1) throw new LedgerError("VALIDATION", "A valid administrator actor is required");
  await execute(connection,
    "INSERT INTO operations_audit_events (actor_user_id, action, target_type, target_reference, note, details, created_at) VALUES (?, ?, ?, ?, ?, ?, NOW())",
    [actorUserId, action, targetType, targetReference, note?.trim().slice(0, 1000) || null, JSON.stringify(details ?? {})]);
}
async function execute(connection: PoolConnection, sql: string, values: any[] = []): Promise<ResultSetHeader> {
  const [result] = await connection.execute<ResultSetHeader>(sql, values);
  return result;
}
async function query<T extends RowDataPacket>(connection: PoolConnection, sql: string, values: any[] = []): Promise<T[]> {
  const [result] = await connection.query<T[]>(sql, values);
  return result;
}
function asIso(value: Date | string | null): string | null {
  return value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
function requireDatabase() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for persistent payment operations");
}

/** Parse persisted non-negative accounting totals, including legitimate zero balances. */
function parseNonNegativeMoney(value: string | number): bigint {
  const raw = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(raw);
  if (!match) throw new LedgerError("VALIDATION", "Persisted amount is not a non-negative INR decimal");
  return BigInt(match[1]) * 10_000n + BigInt((match[2] ?? "").padEnd(4, "0"));
}
function formatRefund(row: RefundRow) {
  return {
    id: String(row.id),
    reference: row.reference,
    paymentIntentId: String(row.payment_intent_id),
    userId: String(row.user_id),
    amount: formatMoney(parseMoney(String(row.amount))),
    reason: row.reason,
    status: row.status,
    errorCode: row.error_code,
    ledgerTransactionId: row.ledger_transaction_id === null ? null : String(row.ledger_transaction_id),
    createdAt: asIso(row.created_at),
    completedAt: asIso(row.completed_at),
  };
}
function formatDispute(row: DisputeRow) {
  return {
    id: String(row.id),
    reference: row.reference,
    paymentIntentId: String(row.payment_intent_id),
    paymentReference: row.payment_reference,
    userId: String(row.user_id),
    reason: row.reason,
    status: row.status,
    openedAt: asIso(row.opened_at),
    updatedAt: asIso(row.updated_at),
    closedAt: asIso(row.closed_at),
  };
}
function formatRun(row: ReconciliationRunRow) {
  return {
    id: String(row.id),
    reference: row.reference,
    provider: row.provider,
    status: row.status,
    totalItems: Number(row.total_items),
    matchedItems: Number(row.matched_items),
    exceptionItems: Number(row.exception_items),
    createdAt: asIso(row.created_at),
  };
}
async function writePosting(
  connection: PoolConnection,
  reference: string,
  lines: Array<{ accountId: number; type: "DEBIT" | "CREDIT"; amount: bigint }>,
): Promise<number> {
  const debits = lines.filter((line) => line.type === "DEBIT").reduce((sum, line) => sum + line.amount, 0n);
  const credits = lines.filter((line) => line.type === "CREDIT").reduce((sum, line) => sum + line.amount, 0n);
  if (lines.length < 2 || debits !== credits || lines.some((line) => line.amount <= 0n)) {
    throw new LedgerError("VALIDATION", "Refund posting must contain balanced positive debit and credit entries");
  }
  const inserted = await execute(connection,
    "INSERT INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, 'WALLET_REFUND', 'POSTED', 'INR', NOW(), NOW())",
    [reference]);
  const transactionId = Number(inserted.insertId);
  for (const line of lines) {
    await execute(connection,
      "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, ?, ?, NOW())",
      [transactionId, line.accountId, line.type, formatMoney(line.amount)]);
  }
  return transactionId;
}

export const paymentOperations = {
  async createRefund(userId: number, paymentReference: string, amountInput: string, reasonInput: string, idempotencyKey: string) {
    requireDatabase();
    if (!Number.isInteger(userId) || userId < 1) throw new LedgerError("VALIDATION", "A valid customer is required");
    if (!idempotencyKey.trim() || idempotencyKey.length > 255) throw new LedgerError("VALIDATION", "A valid Idempotency-Key is required");
    const amount = parseMoney(amountInput);
    const amountText = formatMoney(amount);
    const reason = reasonInput.trim();
    if (!reason || reason.length > 255) throw new LedgerError("VALIDATION", "A refund reason is required");
    const requestHash = createHash("sha256")
      .update(JSON.stringify({ paymentReference, amount: amountText, reason }))
      .digest("hex");
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const payment = (await query<PaymentRow>(connection,
        "SELECT id, reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, ledger_transaction_id FROM payment_intents WHERE reference = ? AND user_id = ? LIMIT 1 FOR UPDATE",
        [paymentReference, userId]))[0];
      if (!payment) throw new LedgerError("NOT_FOUND", "Payment intent not found");
      if (payment.status !== "SUCCEEDED") throw new LedgerError("INVALID_STATE", "Only successful sandbox payments can be refunded");
      const normalized = {
        paymentIntentId: Number(payment.id),
        userId,
        amount: amountText,
        reason,
        idempotencyKey,
      };
      const refundReference = `rfd_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
      const inserted = await execute(connection,
        "INSERT INTO refunds (reference, payment_intent_id, user_id, amount, reason, status, error_code, idempotency_key, request_hash, ledger_transaction_id, created_at) VALUES (?, ?, ?, ?, ?, 'FAILED', 'PROCESSING', ?, ?, NULL, NOW()) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)",
        [refundReference, payment.id, userId, amountText, reason, idempotencyKey, requestHash]);
      const refundId = Number(inserted.insertId);
      const existing = (await query<RefundRow>(connection,
        "SELECT id, reference, payment_intent_id, user_id, amount, reason, status, error_code, ledger_transaction_id, created_at, completed_at FROM refunds WHERE id = ? LIMIT 1 FOR UPDATE",
        [refundId]))[0];
      if (!existing) throw new Error("Refund record could not be loaded");
      const storedHashRows = await query<RowDataPacket & { request_hash: string }>(
        connection, "SELECT request_hash FROM refunds WHERE id = ? LIMIT 1", [refundId],
      );
      if (storedHashRows[0]?.request_hash !== requestHash) {
        throw new LedgerError("CONFLICT", "Idempotency key was already used with a different refund request");
      }
      if (existing.error_code !== "PROCESSING") {
        await connection.commit();
        return formatRefund(existing);
      }

      const alreadyRefundedRows = await query<RowDataPacket & { refunded: string | number }>(
        connection,
        "SELECT COALESCE(SUM(amount), 0) AS refunded FROM refunds WHERE payment_intent_id = ? AND status = 'SUCCEEDED'",
        [payment.id],
      );
      const alreadyRefunded = parseNonNegativeMoney(String(alreadyRefundedRows[0]?.refunded ?? "0"));
      const paymentAmount = parseMoney(String(payment.amount));
      if (amount > paymentAmount - alreadyRefunded) {
        throw new LedgerError("VALIDATION", "Refund amount exceeds the remaining refundable payment amount");
      }

      await assertWalletOwnership(connection, userId, payment.wallet_id);
      const accounts = await query<AccountRow>(connection,
        "SELECT id, wallet_id, account_code, status FROM ledger_accounts WHERE wallet_id = ? OR account_code = 'system:platform-cash' ORDER BY id FOR UPDATE",
        [payment.wallet_id]);
      const wallet = accounts.find((row) => row.wallet_id === payment.wallet_id);
      const cash = accounts.find((row) => row.account_code === "system:platform-cash");
      if (!wallet || !cash || wallet.status !== "ACTIVE" || cash.status !== "ACTIVE") {
        throw new LedgerError("INVALID_STATE", "Refund ledger accounts must be active");
      }
      const balanceRows = await query<RowDataPacket & { balance: string | number; held: string | number }>(
        connection,
        "SELECT COALESCE(SUM(CASE WHEN e.entry_type = 'CREDIT' THEN e.amount ELSE -e.amount END), 0) AS balance, (SELECT COALESCE(SUM(h.amount),0) FROM holds h WHERE h.account_id = ? AND h.status = 'ACTIVE' AND (h.expires_at IS NULL OR h.expires_at > NOW())) AS held FROM ledger_entries e WHERE e.account_id = ?",
        [wallet.id, wallet.id],
      );
      const balance = parseNonNegativeMoney(String(balanceRows[0]?.balance ?? "0"));
      const held = parseNonNegativeMoney(String(balanceRows[0]?.held ?? "0"));
      if (balance - held < amount) {
        await execute(connection,
          "UPDATE refunds SET status = 'FAILED', error_code = 'INSUFFICIENT_AVAILABLE_BALANCE', completed_at = NOW() WHERE id = ?",
          [refundId]);
        const failed = (await query<RefundRow>(connection,
          "SELECT id, reference, payment_intent_id, user_id, amount, reason, status, error_code, ledger_transaction_id, created_at, completed_at FROM refunds WHERE id = ?",
          [refundId]))[0];
        await connection.commit();
        if (!failed) throw new Error("Failed refund record could not be reloaded");
        return formatRefund(failed);
      }

      const transactionId = await writePosting(connection, `refund:${existing.reference}`, [
        { accountId: wallet.id, type: "DEBIT", amount },
        { accountId: cash.id, type: "CREDIT", amount },
      ]);
      await execute(connection,
        "UPDATE refunds SET status = 'SUCCEEDED', error_code = NULL, ledger_transaction_id = ?, completed_at = NOW() WHERE id = ?",
        [transactionId, refundId]);
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('refund.completed', ?, ?, NOW())",
        [existing.reference, JSON.stringify({
          refundReference: existing.reference,
          paymentReference: payment.reference,
          walletId: payment.wallet_id,
          userId: String(userId),
          amount: amountText,
          currency: "INR",
        })]);
      const saved = (await query<RefundRow>(connection,
        "SELECT id, reference, payment_intent_id, user_id, amount, reason, status, error_code, ledger_transaction_id, created_at, completed_at FROM refunds WHERE id = ?",
        [refundId]))[0];
      await connection.commit();
      if (!saved) throw new Error("Refund result could not be reloaded");
      return formatRefund(saved);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listRefunds(userId?: number) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const where = userId === undefined ? "" : "WHERE r.user_id = ?";
      const found = await query<RefundRow>(connection,
        `SELECT r.id, r.reference, r.payment_intent_id, r.user_id, r.amount, r.reason, r.status, r.error_code, r.ledger_transaction_id, r.created_at, r.completed_at FROM refunds r ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT 200`,
        userId === undefined ? [] : [userId]);
      return found.map(formatRefund);
    } finally {
      connection.release();
    }
  },

  async createDispute(userId: number, paymentReference: string, reasonInput: string) {
    requireDatabase();
    const reason = reasonInput.trim();
    if (!reason || reason.length > 500) throw new LedgerError("VALIDATION", "A dispute reason is required");
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const payment = (await query<PaymentRow>(connection,
        "SELECT id, reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, ledger_transaction_id FROM payment_intents WHERE reference = ? AND user_id = ? LIMIT 1 FOR UPDATE",
        [paymentReference, userId]))[0];
      if (!payment) throw new LedgerError("NOT_FOUND", "Payment intent not found");
      if (payment.status !== "SUCCEEDED") throw new LedgerError("INVALID_STATE", "Only successful payments can be disputed");
      const reference = `dsp_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
      const inserted = await execute(connection,
        "INSERT INTO disputes (reference, payment_intent_id, user_id, reason, status, opened_at, updated_at) VALUES (?, ?, ?, ?, 'OPEN', NOW(), NOW())",
        [reference, payment.id, userId, reason]);
      const disputeId = Number(inserted.insertId);
      await execute(connection,
        "INSERT INTO dispute_events (dispute_id, actor_user_id, event_type, note, created_at) VALUES (?, ?, 'OPENED', ?, NOW())",
        [disputeId, userId, reason]);
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('dispute.opened', ?, ?, NOW())",
        [reference, JSON.stringify({ disputeReference: reference, paymentReference, userId: String(userId), status: "OPEN" })]);
      const saved = (await query<DisputeRow>(connection,
        "SELECT d.id, d.reference, d.payment_intent_id, p.reference AS payment_reference, d.user_id, d.reason, d.status, d.opened_at, d.updated_at, d.closed_at FROM disputes d JOIN payment_intents p ON p.id = d.payment_intent_id WHERE d.id = ?",
        [disputeId]))[0];
      await connection.commit();
      if (!saved) throw new Error("Dispute could not be reloaded");
      return formatDispute(saved);
    } catch (error) {
      await connection.rollback();
      if ((error as { code?: string })?.code === "ER_DUP_ENTRY") {
        throw new LedgerError("CONFLICT", "A dispute has already been opened for this payment");
      }
      throw error;
    } finally {
      connection.release();
    }
  },

  async listDisputes(userId?: number) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const where = userId === undefined ? "" : "WHERE d.user_id = ?";
      const found = await query<DisputeRow>(connection,
        `SELECT d.id, d.reference, d.payment_intent_id, p.reference AS payment_reference, d.user_id, d.reason, d.status, d.opened_at, d.updated_at, d.closed_at FROM disputes d JOIN payment_intents p ON p.id = d.payment_intent_id ${where} ORDER BY d.updated_at DESC, d.id DESC LIMIT 200`,
        userId === undefined ? [] : [userId]);
      return found.map(formatDispute);
    } finally {
      connection.release();
    }
  },

  async listDisputeEvents(disputeId: string) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const found = await query<RowDataPacket & { id: number; event_type: string; note: string; actor_user_id: number; created_at: Date | string }>(
        connection,
        "SELECT id, event_type, note, actor_user_id, created_at FROM dispute_events WHERE dispute_id = ? ORDER BY created_at ASC, id ASC",
        [disputeId],
      );
      return found.map((row) => ({
        id: String(row.id),
        eventType: row.event_type,
        note: row.note,
        actorUserId: String(row.actor_user_id),
        createdAt: asIso(row.created_at),
      }));
    } finally {
      connection.release();
    }
  },

  async reviewDispute(adminUserId: number, disputeId: string, nextStatus: "UNDER_REVIEW" | "RESOLVED" | "REJECTED", noteInput: string) {
    requireDatabase();
    const note = noteInput.trim();
    if (!note || note.length > 1000) throw new LedgerError("VALIDATION", "A review note is required");
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const dispute = (await query<DisputeRow>(connection,
        "SELECT d.id, d.reference, d.payment_intent_id, p.reference AS payment_reference, d.user_id, d.reason, d.status, d.opened_at, d.updated_at, d.closed_at FROM disputes d JOIN payment_intents p ON p.id = d.payment_intent_id WHERE CAST(d.id AS CHAR) = ? OR d.reference = ? LIMIT 1 FOR UPDATE",
        [disputeId, disputeId]))[0];
      if (!dispute) throw new LedgerError("NOT_FOUND", "Dispute not found");
      if (dispute.status === "RESOLVED" || dispute.status === "REJECTED") {
        if (dispute.status === nextStatus) {
          await connection.commit();
          return formatDispute(dispute);
        }
        throw new LedgerError("INVALID_STATE", "Closed disputes cannot be changed");
      }
      if (nextStatus === "UNDER_REVIEW" && dispute.status !== "OPEN") {
        throw new LedgerError("INVALID_STATE", "Only an open dispute can enter review");
      }
      if ((nextStatus === "RESOLVED" || nextStatus === "REJECTED") && dispute.status !== "UNDER_REVIEW") {
        throw new LedgerError("INVALID_STATE", "A dispute must be under review before it can be closed");
      }
      await execute(connection,
        "UPDATE disputes SET status = ?, updated_at = NOW(), closed_at = ? WHERE id = ?",
        [nextStatus, nextStatus === "RESOLVED" || nextStatus === "REJECTED" ? new Date() : null, dispute.id]);
      await execute(connection,
        "INSERT INTO dispute_events (dispute_id, actor_user_id, event_type, note, created_at) VALUES (?, ?, ?, ?, NOW())",
        [dispute.id, adminUserId, nextStatus, note]);
      await recordAudit(
        connection,
        adminUserId,
        "DISPUTE_" + nextStatus,
        "DISPUTE",
        dispute.reference,
        { paymentReference: dispute.payment_reference, previousStatus: dispute.status, nextStatus },
        note,
      );
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES (?, ?, ?, NOW())",
        [`dispute.${nextStatus.toLowerCase()}`, dispute.reference, JSON.stringify({
          disputeReference: dispute.reference,
          paymentReference: dispute.payment_reference,
          status: nextStatus,
          reviewedBy: String(adminUserId),
        })]);
      const saved = (await query<DisputeRow>(connection,
        "SELECT d.id, d.reference, d.payment_intent_id, p.reference AS payment_reference, d.user_id, d.reason, d.status, d.opened_at, d.updated_at, d.closed_at FROM disputes d JOIN payment_intents p ON p.id = d.payment_intent_id WHERE d.id = ?",
        [dispute.id]))[0];
      await connection.commit();
      if (!saved) throw new Error("Reviewed dispute could not be reloaded");
      return formatDispute(saved);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async reconcileSandboxBatch(adminUserId: number, input: {
    sourceFileName?: string;
    records: SettlementInputRecord[];
  }) {
    requireDatabase();
    if (!Array.isArray(input.records) || input.records.length < 1 || input.records.length > 2000) {
      throw new LedgerError("VALIDATION", "A settlement batch must contain between 1 and 2000 records");
    }
    const normalized = input.records.map((record) => ({
      ...record,
      externalReference: record.externalReference.trim(),
      amount: formatMoney(parseMoney(record.amount)),
      currency: record.currency.trim().toUpperCase(),
      status: record.status.toUpperCase() as "SETTLED" | "FAILED",
    }));
    if (normalized.some((record) => !record.externalReference || record.externalReference.length > 128
      || !["PAYMENT", "REFUND"].includes(record.recordType)
      || !["INR"].includes(record.currency)
      || !["SETTLED", "FAILED"].includes(record.status))) {
      throw new LedgerError("VALIDATION", "Settlement records contain unsupported references, types, currencies or statuses");
    }
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const expectedPayments = await query<RowDataPacket & { provider_payment_id: string; reference: string; amount: string | number; currency: string }>(
        connection,
        "SELECT provider_payment_id, reference, amount, currency FROM payment_intents WHERE provider = 'sandbox' AND status = 'SUCCEEDED' FOR UPDATE",
      );
      const expectedRefunds = await query<RowDataPacket & { reference: string; amount: string | number }>(
        connection,
        "SELECT reference, amount FROM refunds WHERE status = 'SUCCEEDED' FOR UPDATE",
      );
      const expected = new Map<string, InternalRecord>();
      for (const row of expectedPayments) {
        expected.set(`PAYMENT:${row.provider_payment_id}`, {
          recordType: "PAYMENT", externalReference: row.provider_payment_id,
          internalReference: row.reference, amount: formatMoney(parseMoney(String(row.amount))), currency: row.currency,
        });
      }
      for (const row of expectedRefunds) {
        expected.set(`REFUND:${row.reference}`, {
          recordType: "REFUND", externalReference: row.reference,
          internalReference: row.reference, amount: formatMoney(parseMoney(String(row.amount))), currency: "INR",
        });
      }
      const counts = new Map<string, number>();
      for (const record of normalized) {
        const key = `${record.recordType}:${record.externalReference}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const seen = new Set<string>();
      const items: Array<{
        recordType: "PAYMENT" | "REFUND";
        externalReference: string;
        internalReference: string | null;
        expectedAmount: string | null;
        observedAmount: string | null;
        expectedCurrency: string | null;
        observedCurrency: string | null;
        exceptionCode: string | null;
        status: "MATCHED" | "EXCEPTION";
        detail: string;
      }> = [];

      for (const record of normalized) {
        const key = `${record.recordType}:${record.externalReference}`;
        const match = expected.get(key);
        let exceptionCode: string | null = null;
        let detail = "Provider settlement matches the persisted internal record";
        if ((counts.get(key) ?? 0) > 1) {
          exceptionCode = "DUPLICATE_PROVIDER_RECORD";
          detail = "The settlement batch contains the same provider reference more than once";
        } else if (!match) {
          exceptionCode = "MISSING_INTERNAL_RECORD";
          detail = "The provider settlement record has no successful internal payment or refund";
        } else if (record.status !== "SETTLED") {
          exceptionCode = "STATUS_MISMATCH";
          detail = "The provider did not report this record as settled";
        } else if (record.amount !== match.amount) {
          exceptionCode = "AMOUNT_MISMATCH";
          detail = "The provider amount differs from the internal record";
        } else if (record.currency !== match.currency) {
          exceptionCode = "CURRENCY_MISMATCH";
          detail = "The provider currency differs from the internal record";
        }
        seen.add(key);
        items.push({
          recordType: record.recordType,
          externalReference: record.externalReference,
          internalReference: match?.internalReference ?? null,
          expectedAmount: match?.amount ?? null,
          observedAmount: record.amount,
          expectedCurrency: match?.currency ?? null,
          observedCurrency: record.currency,
          exceptionCode,
          status: exceptionCode ? "EXCEPTION" : "MATCHED",
          detail,
        });
      }
      for (const [key, record] of expected) {
        if (seen.has(key)) continue;
        items.push({
          recordType: record.recordType,
          externalReference: record.externalReference,
          internalReference: record.internalReference,
          expectedAmount: record.amount,
          observedAmount: null,
          expectedCurrency: record.currency,
          observedCurrency: null,
          exceptionCode: "MISSING_PROVIDER_RECORD",
          status: "EXCEPTION",
          detail: "A successful internal payment or refund is absent from the provider settlement batch",
        });
      }

      const matchedItems = items.filter((item) => item.status === "MATCHED").length;
      const exceptionItems = items.length - matchedItems;
      const batchReference = `stb_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
      const batchResult = await execute(connection,
        "INSERT INTO provider_settlement_batches (reference, provider, source_file_name, imported_by, row_count, created_at) VALUES (?, 'sandbox', ?, ?, ?, NOW())",
        [batchReference, input.sourceFileName?.trim().slice(0, 255) || null, adminUserId, normalized.length]);
      const batchId = Number(batchResult.insertId);
      for (const record of normalized) {
        await execute(connection,
          "INSERT INTO provider_settlement_records (batch_id, external_reference, record_type, amount, currency, status, raw_payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())",
          [batchId, record.externalReference, record.recordType, record.amount, record.currency, record.status, JSON.stringify(record)]);
      }
      const runReference = `rec_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
      const runResult = await execute(connection,
        "INSERT INTO reconciliation_runs (reference, batch_id, provider, status, total_items, matched_items, exception_items, created_by, created_at) VALUES (?, ?, 'sandbox', ?, ?, ?, ?, ?, NOW())",
        [runReference, batchId, exceptionItems === 0 ? "MATCHED" : "EXCEPTIONS", items.length, matchedItems, exceptionItems, adminUserId]);
      const runId = Number(runResult.insertId);
      await recordAudit(
        connection,
        adminUserId,
        "SANDBOX_RECONCILIATION_IMPORTED",
        "RECONCILIATION",
        runReference,
        { batchReference, totalItems: items.length, matchedItems, exceptionItems, sourceFileName: input.sourceFileName ?? null },
      );
      for (const item of items) {
        await execute(connection,
          "INSERT INTO reconciliation_items (run_id, record_type, external_reference, internal_reference, expected_amount, observed_amount, expected_currency, observed_currency, exception_code, status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())",
          [runId, item.recordType, item.externalReference, item.internalReference, item.expectedAmount, item.observedAmount, item.expectedCurrency, item.observedCurrency, item.exceptionCode, item.status, item.detail]);
      }
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('reconciliation.completed', ?, ?, NOW())",
        [runReference, JSON.stringify({ reconciliationReference: runReference, status: exceptionItems === 0 ? "MATCHED" : "EXCEPTIONS", totalItems: items.length, matchedItems, exceptionItems })]);
      await connection.commit();
      return {
        id: String(runId), reference: runReference, batchReference,
        provider: "sandbox" as const,
        status: exceptionItems === 0 ? "MATCHED" as const : "EXCEPTIONS" as const,
        totalItems: items.length, matchedItems, exceptionItems,
        items,
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listReconciliationRuns(limit = 100) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const found = await query<ReconciliationRunRow>(connection,
        "SELECT id, reference, provider, status, total_items, matched_items, exception_items, created_at FROM reconciliation_runs ORDER BY created_at DESC, id DESC LIMIT ?",
        [Math.max(1, Math.min(200, Math.floor(limit)))]);
      return found.map(formatRun);
    } finally {
      connection.release();
    }
  },

  async getReconciliationRun(runId: string) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const run = (await query<ReconciliationRunRow>(connection,
        "SELECT id, reference, provider, status, total_items, matched_items, exception_items, created_at FROM reconciliation_runs WHERE CAST(id AS CHAR) = ? OR reference = ? LIMIT 1",
        [runId, runId]))[0];
      if (!run) throw new LedgerError("NOT_FOUND", "Reconciliation run not found");
      const items = await query<RowDataPacket & {
        id: number; record_type: string; external_reference: string; internal_reference: string | null;
        expected_amount: string | number | null; observed_amount: string | number | null;
        expected_currency: string | null; observed_currency: string | null; exception_code: string | null;
        status: string; detail: string;
      }>(connection,
        "SELECT id, record_type, external_reference, internal_reference, expected_amount, observed_amount, expected_currency, observed_currency, exception_code, status, detail FROM reconciliation_items WHERE run_id = ? ORDER BY id ASC",
        [run.id]);
      return {
        ...formatRun(run),
        items: items.map((item) => ({
          id: String(item.id), recordType: item.record_type,
          externalReference: item.external_reference, internalReference: item.internal_reference,
          expectedAmount: item.expected_amount === null ? null : String(item.expected_amount),
          observedAmount: item.observed_amount === null ? null : String(item.observed_amount),
          expectedCurrency: item.expected_currency, observedCurrency: item.observed_currency,
          exceptionCode: item.exception_code, status: item.status, detail: item.detail,
        })),
      };
    } finally {
      connection.release();
    }
  },

  async simulateSandboxPaymentEvent(adminUserId: number, paymentReference: string, type: "payment.succeeded" | "payment.failed") {
    requireDatabase();
    const secret = process.env.SANDBOX_WEBHOOK_SECRET;
    if (!secret || secret.length < 32) throw new LedgerError("INVALID_STATE", "SANDBOX_WEBHOOK_SECRET must be configured for sandbox callbacks");
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    let event: SandboxWebhookEvent;
    try {
      const payment = (await query<PaymentRow>(connection,
        "SELECT id, reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, ledger_transaction_id FROM payment_intents WHERE reference = ? LIMIT 1",
        [paymentReference]))[0];
      if (!payment) throw new LedgerError("NOT_FOUND", "Payment intent not found");
      if (payment.provider !== "sandbox") {
        throw new LedgerError("INVALID_STATE", "Only sandbox payment intents can receive simulated provider callbacks");
      }
      event = {
        id: `evt_admin_${randomUUID().replaceAll("-", "")}`,
        type,
        data: {
          payment_id: payment.provider_payment_id,
          payment_reference: payment.reference,
          amount: formatMoney(parseMoney(String(payment.amount))),
          currency: "INR",
        },
      };
    } finally {
      connection.release();
    }
    const rawBody = Buffer.from(JSON.stringify(event));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signSandboxWebhook(rawBody, timestamp, secret);
    if (!verifySandboxWebhookSignature({ rawBody, timestamp, signature, secret })) {
      throw new Error("Internal sandbox webhook signature verification failed");
    }
    const auditConnection = await pool.getConnection();
    try {
      await auditConnection.beginTransaction();
      await recordAudit(
        auditConnection,
        adminUserId,
        "SANDBOX_WEBHOOK_SIMULATION_REQUESTED",
        "PAYMENT",
        paymentReference,
        { providerEventId: event.id, eventType: type },
      );
      await auditConnection.commit();
    } catch (error) {
      await auditConnection.rollback();
      throw error;
    } finally {
      auditConnection.release();
    }
    const result = await paymentService.processSandboxWebhook(event, rawBody);
    return { ...result, simulatedBy: String(adminUserId), sandboxOnly: true as const };
  },

  async listNotifications(userId: number, limit = 50) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const found = await query<RowDataPacket & { id: number; title: string; body: string; read_at: Date | string | null; created_at: Date | string }>(
        connection,
        "SELECT id, title, body, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
        [userId, Math.max(1, Math.min(100, Math.floor(limit)))],
      );
      return found.map((item) => ({
        id: String(item.id), title: item.title, body: item.body,
        readAt: asIso(item.read_at), createdAt: asIso(item.created_at),
      }));
    } finally {
      connection.release();
    }
  },

  async markNotificationRead(userId: number, notificationId: string) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const [result] = await pool.execute<ResultSetHeader>(
      "UPDATE notifications SET read_at = COALESCE(read_at, NOW()) WHERE CAST(id AS CHAR) = ? AND user_id = ?",
      [notificationId, userId],
    );
    if (result.affectedRows === 0) {
      const connection = await pool.getConnection();
      try {
        const found = await query<RowDataPacket & { id: number }>(connection,
          "SELECT id FROM notifications WHERE CAST(id AS CHAR) = ? AND user_id = ? LIMIT 1",
          [notificationId, userId]);
        if (!found[0]) throw new LedgerError("NOT_FOUND", "Notification not found");
      } finally {
        connection.release();
      }
    }
    return { id: notificationId, read: true };
  },

  async listAuditEvents(limit = 100) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const found = await query<RowDataPacket & {
        id: number; actor_user_id: number; action: string; target_type: string;
        target_reference: string; note: string | null; details: string; created_at: Date | string;
      }>(connection,
        "SELECT id, actor_user_id, action, target_type, target_reference, note, details, created_at FROM operations_audit_events ORDER BY created_at DESC, id DESC LIMIT ?",
        [Math.max(1, Math.min(200, Math.floor(limit)))]);
      return found.map((row) => ({
        id: String(row.id),
        actorUserId: String(row.actor_user_id),
        action: row.action,
        targetType: row.target_type,
        targetReference: row.target_reference,
        note: row.note,
        details: row.details,
        createdAt: asIso(row.created_at),
      }));
    } finally {
      connection.release();
    }
  },

  async listOutboxDeliveries(limit = 100) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const found = await query<RowDataPacket & {
        id: number; event_type: string; aggregate_id: string; status: string;
        attempt_count: number; available_at: Date | string; last_error: string | null;
        created_at: Date | string; processed_at: Date | string | null;
      }>(connection,
        "SELECT id, event_type, aggregate_id, status, attempt_count, available_at, last_error, created_at, processed_at FROM outbox_deliveries ORDER BY id DESC LIMIT ?",
        [Math.max(1, Math.min(200, Math.floor(limit)))]);
      return found.map((item) => ({
        id: String(item.id), eventType: item.event_type, aggregateId: item.aggregate_id,
        status: item.status, attemptCount: Number(item.attempt_count),
        availableAt: asIso(item.available_at), lastError: item.last_error,
        createdAt: asIso(item.created_at), processedAt: asIso(item.processed_at),
      }));
    } finally {
      connection.release();
    }
  },

  async listOutboundWebhookDeliveries(limit = 100) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const found = await query<RowDataPacket & {
        id: number; outbox_event_id: number; event_type: string; aggregate_id: string;
        status: string; attempt_count: number; next_attempt_at: Date | string;
        last_error: string | null; created_at: Date | string; delivered_at: Date | string | null;
      }>(connection,
        "SELECT id, outbox_event_id, event_type, aggregate_id, status, attempt_count, next_attempt_at, last_error, created_at, delivered_at FROM outbox_webhook_deliveries ORDER BY id DESC LIMIT ?",
        [Math.max(1, Math.min(200, Math.floor(limit)))]);
      return found.map((item) => ({
        id: String(item.id),
        outboxEventId: String(item.outbox_event_id),
        eventType: item.event_type,
        aggregateId: item.aggregate_id,
        status: item.status,
        attemptCount: Number(item.attempt_count),
        nextAttemptAt: asIso(item.next_attempt_at),
        lastError: item.last_error,
        createdAt: asIso(item.created_at),
        deliveredAt: asIso(item.delivered_at),
      }));
    } finally {
      connection.release();
    }
  },

  async retryOutboundWebhookDeadLetter(adminUserId: number, deliveryId: string, noteInput: string) {
    requireDatabase();
    const note = noteInput.trim();
    if (!note || note.length > 1000) throw new LedgerError("VALIDATION", "A retry reason is required");
    if (!/^\\d+$/.test(deliveryId) || !Number.isSafeInteger(Number(deliveryId)) || Number(deliveryId) < 1) {
      throw new LedgerError("VALIDATION", "A valid webhook delivery ID is required");
    }
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const delivery = (await query<RowDataPacket & {
        id: number; outbox_event_id: number; event_type: string; aggregate_id: string;
        attempt_count: number; last_error: string | null;
      }>(
        connection,
        "SELECT id, outbox_event_id, event_type, aggregate_id, attempt_count, last_error FROM outbox_webhook_deliveries WHERE id = ? AND status = 'DEAD_LETTER' LIMIT 1 FOR UPDATE",
        [Number(deliveryId)],
      ))[0];
      if (!delivery) throw new LedgerError("INVALID_STATE", "Only dead-lettered webhook deliveries can be retried");

      await execute(connection,
        "UPDATE outbox_webhook_deliveries SET status = 'PENDING', attempt_count = 0, next_attempt_at = NOW(), locked_until = NULL, lease_token = NULL, last_error = NULL, delivered_at = NULL WHERE id = ? AND status = 'DEAD_LETTER'",
        [delivery.id]);
      await recordAudit(
        connection,
        adminUserId,
        "OUTBOX_WEBHOOK_DEAD_LETTER_RETRY",
        "OUTBOX_WEBHOOK_DELIVERY",
        String(delivery.id),
        {
          outboxEventId: Number(delivery.outbox_event_id),
          eventType: delivery.event_type,
          aggregateId: delivery.aggregate_id,
          previousAttemptCount: Number(delivery.attempt_count),
          previousLastError: delivery.last_error,
        },
        note,
      );
      await connection.commit();
      return { id: String(delivery.id), status: "PENDING" as const };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async retryDeadLetter(adminUserId: number, deliveryId: string, noteInput: string) {
    requireDatabase();
    const note = noteInput.trim();
    if (!note || note.length > 1000) throw new LedgerError("VALIDATION", "A retry reason is required");
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const delivery = (await query<RowDataPacket & { id: number; event_type: string; aggregate_id: string }>(
        connection,
        "SELECT id, event_type, aggregate_id FROM outbox_deliveries WHERE CAST(id AS CHAR) = ? AND status = 'DEAD_LETTER' LIMIT 1 FOR UPDATE",
        [deliveryId],
      ))[0];
      if (!delivery) throw new LedgerError("INVALID_STATE", "Only dead-lettered deliveries can be retried");
      await execute(connection,
        "UPDATE outbox_deliveries SET status = 'PENDING', attempt_count = 0, available_at = NOW(), locked_at = NULL, locked_by = NULL, last_error = NULL, processed_at = NULL WHERE id = ?",
        [delivery.id]);
      await recordAudit(
        connection,
        adminUserId,
        "OUTBOX_DEAD_LETTER_RETRY",
        "OUTBOX_DELIVERY",
        String(delivery.id),
        { eventType: delivery.event_type, aggregateId: delivery.aggregate_id },
        note,
      );
      await connection.commit();
      return { id: String(delivery.id), status: "PENDING" as const };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
};
