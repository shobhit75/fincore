import { createHash, randomUUID } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "./db";
import { assertWalletOwnership, persistentLedger } from "./persistent-ledger";
import { formatMoney, LedgerError, parseMoney } from "./ledger";
import { SANDBOX_PROVIDER, createSandboxPaymentIntent } from "./sandbox-provider";

type PaymentIntentRow = RowDataPacket & {
  id: number;
  reference: string;
  user_id: number;
  wallet_id: string;
  provider: string;
  provider_payment_id: string;
  amount: string | number;
  currency: string;
  status: "CREATED" | "SUCCEEDED" | "FAILED";
  request_hash: string;
  idempotency_key: string;
  ledger_transaction_id: number | null;
  created_at: Date | string;
  completed_at: Date | string | null;
};

type WebhookEventRow = RowDataPacket & {
  id: number;
  payload_hash: string;
  processing_status: "RECEIVED" | "PROCESSED" | "IGNORED" | "FAILED";
  error_code: string | null;
};

export type SandboxWebhookEvent = {
  id: string;
  type: "payment.succeeded" | "payment.failed";
  data: {
    payment_id: string;
    payment_reference: string;
    amount: string;
    currency: "INR";
  };
};

async function execute(connection: PoolConnection, sql: string, values: any[] = []) {
  const [result] = await connection.execute<ResultSetHeader>(sql, values);
  return result;
}

async function query<T extends RowDataPacket>(connection: PoolConnection, sql: string, values: unknown[] = []): Promise<T[]> {
  const [result] = await connection.query<T[]>(sql, values);
  return result;
}

function asIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapPaymentIntent(row: PaymentIntentRow) {
  return {
    id: String(row.id),
    reference: row.reference,
    walletId: row.wallet_id,
    provider: row.provider,
    providerPaymentId: row.provider_payment_id,
    checkoutReference: `sandbox://checkout/${row.provider_payment_id}`,
    amount: formatMoney(parseMoney(String(row.amount))),
    currency: row.currency,
    status: row.status,
    ledgerTransactionId: row.ledger_transaction_id === null ? null : String(row.ledger_transaction_id),
    createdAt: asIso(row.created_at),
    completedAt: row.completed_at ? asIso(row.completed_at) : null,
  };
}

function requireDatabase() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for persistent payment intents");
  }
}

/**
 * Create a customer-owned sandbox wallet-funding intent. The user ID always
 * comes from the authenticated server-side session, never the request body.
 */
export const paymentService = {
  async createPaymentIntent(userId: number, walletId: string, amountInput: string, idempotencyKey: string) {
    requireDatabase();
    if (!Number.isInteger(userId) || userId < 1) throw new LedgerError("VALIDATION", "A valid customer is required");
    if (!idempotencyKey.trim() || idempotencyKey.length > 255) throw new LedgerError("VALIDATION", "A valid Idempotency-Key is required");

    const amount = parseMoney(amountInput);
    const amountText = formatMoney(amount);
    // Ensures normal ledger initialization and checks ownership before the payment write.
    await persistentLedger.getWalletBalanceForUser(userId, walletId);
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");

    const normalized = { walletId, amount: amountText, currency: "INR", provider: SANDBOX_PROVIDER };
    const requestHash = createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
    const providerIntent = createSandboxPaymentIntent();
    const reference = `pay_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await assertWalletOwnership(connection, userId, walletId);
      const inserted = await execute(connection,
        "INSERT INTO payment_intents (reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, request_hash, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'INR', 'CREATED', ?, ?, NOW(), NOW()) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)",
        [reference, userId, walletId, SANDBOX_PROVIDER, providerIntent.providerPaymentId, amountText, requestHash, idempotencyKey]);
      const paymentId = Number(inserted.insertId);
      if (!Number.isSafeInteger(paymentId) || paymentId < 1) throw new Error("Payment intent could not be created");
      const saved = (await query<PaymentIntentRow>(connection,
        "SELECT id, reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, request_hash, idempotency_key, ledger_transaction_id, created_at, completed_at FROM payment_intents WHERE id = ? LIMIT 1 FOR UPDATE",
        [paymentId]))[0];
      if (!saved) throw new Error("Payment intent could not be loaded after creation");
      if (saved.request_hash !== requestHash) {
        throw new LedgerError("CONFLICT", "Idempotency key was already used with a different payment request");
      }
      await connection.commit();
      return mapPaymentIntent(saved);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async listPaymentIntentsAdmin(limit = 100) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      const found = await query<PaymentIntentRow>(connection,
        "SELECT id, reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, request_hash, idempotency_key, ledger_transaction_id, created_at, completed_at FROM payment_intents ORDER BY created_at DESC, id DESC LIMIT ?",
        [Math.max(1, Math.min(200, Math.floor(limit)))]);
      return found.map((row) => {
        const item = mapPaymentIntent(row);
        return {
          reference: item.reference,
          walletId: item.walletId,
          provider: item.provider,
          providerPaymentId: item.providerPaymentId,
          amount: item.amount,
          currency: item.currency,
          status: item.status,
          createdAt: item.createdAt,
          completedAt: item.completedAt,
        };
      });
    } finally {
      connection.release();
    }
  },

  async listPaymentIntents(userId: number, walletId: string) {
    requireDatabase();
    await persistentLedger.getWalletBalanceForUser(userId, walletId);
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const connection = await pool.getConnection();
    try {
      await assertWalletOwnership(connection, userId, walletId);
      const found = await query<PaymentIntentRow>(connection,
        "SELECT id, reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, request_hash, idempotency_key, ledger_transaction_id, created_at, completed_at FROM payment_intents WHERE user_id = ? AND wallet_id = ? ORDER BY created_at DESC, id DESC LIMIT 50",
        [userId, walletId]);
      return found.map(mapPaymentIntent);
    } finally {
      connection.release();
    }
  },

  /**
   * Apply an already signature-verified sandbox provider event. Event receipt,
   * payment state transition, balanced ledger entries and outbox record commit
   * in one SQL transaction. Duplicate event IDs cannot credit twice.
   */
  async processSandboxWebhook(event: SandboxWebhookEvent, rawBody: Buffer) {
    requireDatabase();
    const pool = await getSqlPool();
    if (!pool) throw new Error("Database is not available");
    const payloadHash = createHash("sha256").update(rawBody).digest("hex");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const eventInsert = await execute(connection,
        "INSERT INTO provider_webhook_events (provider, provider_event_id, event_type, payment_reference, payload_hash, payload, processing_status, received_at) VALUES (?, ?, ?, ?, ?, ?, 'RECEIVED', NOW()) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)",
        [SANDBOX_PROVIDER, event.id, event.type, event.data.payment_reference, payloadHash, rawBody.toString("utf8")]);
      const eventRowId = Number(eventInsert.insertId);
      const savedEvent = (await query<WebhookEventRow>(connection,
        "SELECT id, payload_hash, processing_status, error_code FROM provider_webhook_events WHERE id = ? LIMIT 1 FOR UPDATE",
        [eventRowId]))[0];
      if (!savedEvent) throw new Error("Webhook event could not be loaded");
      if (savedEvent.payload_hash !== payloadHash) {
        throw new LedgerError("CONFLICT", "Provider event ID was reused with a different payload");
      }
      if (savedEvent.processing_status !== "RECEIVED") {
        await connection.commit();
        return {
          eventId: event.id,
          duplicate: true,
          processingStatus: savedEvent.processing_status,
          errorCode: savedEvent.error_code,
        };
      }

      const payment = (await query<PaymentIntentRow>(connection,
        "SELECT id, reference, user_id, wallet_id, provider, provider_payment_id, amount, currency, status, request_hash, idempotency_key, ledger_transaction_id, created_at, completed_at FROM payment_intents WHERE provider = ? AND provider_payment_id = ? AND reference = ? LIMIT 1 FOR UPDATE",
        [SANDBOX_PROVIDER, event.data.payment_id, event.data.payment_reference]))[0];

      if (!payment) {
        await execute(connection,
          "UPDATE provider_webhook_events SET processing_status = 'FAILED', error_code = 'PAYMENT_NOT_FOUND', processed_at = NOW() WHERE id = ?",
          [savedEvent.id]);
        await connection.commit();
        return { eventId: event.id, duplicate: false, processingStatus: "FAILED", errorCode: "PAYMENT_NOT_FOUND" };
      }

      const eventAmount = formatMoney(parseMoney(event.data.amount));
      const persistedAmount = formatMoney(parseMoney(String(payment.amount)));
      if (event.data.currency !== payment.currency || eventAmount !== persistedAmount) {
        await execute(connection,
          "UPDATE provider_webhook_events SET processing_status = 'FAILED', error_code = 'PAYMENT_MISMATCH', processed_at = NOW() WHERE id = ?",
          [savedEvent.id]);
        await connection.commit();
        return { eventId: event.id, duplicate: false, processingStatus: "FAILED", errorCode: "PAYMENT_MISMATCH" };
      }

      if (payment.status !== "CREATED") {
        await execute(connection,
          "UPDATE provider_webhook_events SET processing_status = 'IGNORED', error_code = 'PAYMENT_ALREADY_FINAL', processed_at = NOW() WHERE id = ?",
          [savedEvent.id]);
        await connection.commit();
        return { eventId: event.id, duplicate: false, processingStatus: "IGNORED", errorCode: "PAYMENT_ALREADY_FINAL" };
      }

      if (event.type === "payment.failed") {
        await execute(connection,
          "UPDATE payment_intents SET status = 'FAILED', updated_at = NOW(), completed_at = NOW() WHERE id = ? AND status = 'CREATED'",
          [payment.id]);
        await execute(connection,
          "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('wallet.deposit.failed', ?, ?, NOW())",
          [payment.reference, JSON.stringify({
            paymentReference: payment.reference,
            walletId: payment.wallet_id,
            userId: String(payment.user_id),
            amount: persistedAmount,
            currency: "INR",
            errorCode: "PROVIDER_PAYMENT_FAILED",
          })]);
        await execute(connection,
          "UPDATE provider_webhook_events SET processing_status = 'PROCESSED', processed_at = NOW() WHERE id = ?",
          [savedEvent.id]);
        await connection.commit();
        return { eventId: event.id, duplicate: false, processingStatus: "PROCESSED", paymentStatus: "FAILED" };
      }

      const accounts = await query<AccountRow>(connection,
        "SELECT id, wallet_id, account_code, status FROM ledger_accounts WHERE (wallet_id = ? OR account_code = 'system:platform-cash') ORDER BY id FOR UPDATE",
        [payment.wallet_id]);
      const wallet = accounts.find((account) => account.wallet_id === payment.wallet_id);
      const cash = accounts.find((account) => account.account_code === "system:platform-cash");
      if (!wallet || !cash || wallet.status !== "ACTIVE" || cash.status !== "ACTIVE") {
        await execute(connection,
          "UPDATE provider_webhook_events SET processing_status = 'FAILED', error_code = 'LEDGER_ACCOUNT_UNAVAILABLE', processed_at = NOW() WHERE id = ?",
          [savedEvent.id]);
        await connection.commit();
        return { eventId: event.id, duplicate: false, processingStatus: "FAILED", errorCode: "LEDGER_ACCOUNT_UNAVAILABLE" };
      }

      const amount = parseMoney(persistedAmount);
      const ledgerReference = `deposit:${payment.reference}`;
      const transactionInsert = await execute(connection,
        "INSERT INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, 'WALLET_DEPOSIT', 'POSTED', 'INR', NOW(), NOW())",
        [ledgerReference]);
      const ledgerTransactionId = Number(transactionInsert.insertId);
      // Customer wallet is a liability: funding it debits platform cash and credits the wallet.
      await execute(connection,
        "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, 'DEBIT', ?, NOW()), (?, ?, 'CREDIT', ?, NOW())",
        [ledgerTransactionId, cash.id, persistedAmount, ledgerTransactionId, wallet.id, persistedAmount]);
      await execute(connection,
        "UPDATE payment_intents SET status = 'SUCCEEDED', ledger_transaction_id = ?, updated_at = NOW(), completed_at = NOW() WHERE id = ? AND status = 'CREATED'",
        [ledgerTransactionId, payment.id]);
      await execute(connection,
        "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES ('wallet.deposit.completed', ?, ?, NOW())",
        [payment.reference, JSON.stringify({
          paymentReference: payment.reference,
          walletId: payment.wallet_id,
          userId: String(payment.user_id),
          amount: persistedAmount,
          currency: "INR",
          ledgerTransactionId: String(ledgerTransactionId),
        })]);
      await execute(connection,
        "UPDATE provider_webhook_events SET processing_status = 'PROCESSED', processed_at = NOW() WHERE id = ?",
        [savedEvent.id]);
      await connection.commit();
      return {
        eventId: event.id,
        duplicate: false,
        processingStatus: "PROCESSED",
        paymentReference: payment.reference,
        paymentStatus: "SUCCEEDED",
        ledgerTransactionId: String(ledgerTransactionId),
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },
};

type AccountRow = RowDataPacket & {
  id: number;
  wallet_id: string | null;
  account_code: string;
  status: string;
};
