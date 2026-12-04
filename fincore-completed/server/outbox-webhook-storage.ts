import { randomUUID } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "./db";

type OutboxWebhookRow = RowDataPacket & {
  id: number;
  outbox_event_id: number;
  event_type: string;
  aggregate_id: string;
  payload: string;
  attempt_count: number;
};

export type ClaimedOutboxWebhookDelivery = {
  id: number;
  outboxEventId: number;
  type: string;
  aggregateId: string;
  payload: string;
  attemptCount: number;
  leaseToken: string;
};

async function selectRows<T extends RowDataPacket>(
  connection: PoolConnection,
  sql: string,
  values: unknown[] = [],
): Promise<T[]> {
  const [rows] = await connection.query<T[]>(sql, values);
  return rows;
}

function boundedInteger(value: number, min: number, max: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function requirePool() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for signed outbox delivery");
  return getSqlPool();
}

/**
 * Claim rows with SKIP LOCKED and a per-attempt lease token. This queue is
 * independent from outbox_deliveries, which produces in-app notifications.
 */
export async function claimDueOutboxWebhookDeliveries(options: {
  limit: number;
  leaseMs: number;
  maxAttempts: number;
  now?: Date;
}): Promise<ClaimedOutboxWebhookDelivery[]> {
  const limit = boundedInteger(options.limit, 1, 100, "Webhook batch size");
  const leaseMs = boundedInteger(options.leaseMs, 1_000, 300_000, "Webhook lease");
  const maxAttempts = boundedInteger(options.maxAttempts, 1, 20, "Webhook max attempts");
  const now = options.now ?? new Date();
  const leaseUntil = new Date(now.getTime() + leaseMs);
  const pool = await requirePool();
  if (!pool) throw new Error("Database is not available; refusing webhook delivery claim");

  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;

    // Recover a worker crash during its final permitted attempt.
    await connection.execute(
      `UPDATE outbox_webhook_deliveries
          SET status = 'DEAD_LETTER',
              locked_until = NULL,
              lease_token = NULL,
              last_error = 'MAX_ATTEMPTS_EXHAUSTED'
        WHERE attempt_count >= ?
          AND (
            (status = 'PENDING' AND next_attempt_at <= ?)
            OR (status = 'PROCESSING' AND (locked_until IS NULL OR locked_until <= ?))
          )`,
      [maxAttempts, now, now],
    );

    const due = await selectRows<OutboxWebhookRow>(
      connection,
      `SELECT id, outbox_event_id, event_type, aggregate_id, payload, attempt_count
         FROM outbox_webhook_deliveries
        WHERE attempt_count < ?
          AND next_attempt_at <= ?
          AND (
            status = 'PENDING'
            OR (status = 'PROCESSING' AND (locked_until IS NULL OR locked_until <= ?))
          )
        ORDER BY next_attempt_at ASC, created_at ASC, id ASC
        LIMIT ?
        FOR UPDATE SKIP LOCKED`,
      [maxAttempts, now, now, limit],
    );

    const claimed: ClaimedOutboxWebhookDelivery[] = [];
    for (const row of due) {
      const leaseToken = randomUUID();
      const [updated] = await connection.execute<ResultSetHeader>(
        `UPDATE outbox_webhook_deliveries
            SET status = 'PROCESSING',
                attempt_count = attempt_count + 1,
                locked_until = ?,
                lease_token = ?
          WHERE id = ?
            AND attempt_count < ?
            AND (
              status = 'PENDING'
              OR (status = 'PROCESSING' AND (locked_until IS NULL OR locked_until <= ?))
            )`,
        [leaseUntil, leaseToken, row.id, maxAttempts, now],
      );
      if (updated.affectedRows !== 1) continue;
      claimed.push({
        id: Number(row.id),
        outboxEventId: Number(row.outbox_event_id),
        type: row.event_type,
        aggregateId: row.aggregate_id,
        payload: row.payload,
        attemptCount: Number(row.attempt_count) + 1,
        leaseToken,
      });
    }

    await connection.commit();
    transactionStarted = false;
    return claimed;
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function markOutboxWebhookDelivered(
  delivery: Pick<ClaimedOutboxWebhookDelivery, "id" | "leaseToken">,
  deliveredAt = new Date(),
): Promise<boolean> {
  const pool = await requirePool();
  if (!pool) throw new Error("Database is not available; refusing webhook completion");
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE outbox_webhook_deliveries
        SET status = 'SUCCEEDED',
            delivered_at = ?,
            locked_until = NULL,
            lease_token = NULL,
            last_error = NULL
      WHERE id = ?
        AND status = 'PROCESSING'
        AND lease_token = ?
        AND locked_until > ?`,
    [deliveredAt, delivery.id, delivery.leaseToken, deliveredAt],
  );
  return result.affectedRows === 1;
}

export function computeOutboxWebhookRetryDelayMs(attemptCount: number): number {
  const attempt = boundedInteger(attemptCount, 1, 100, "Webhook attempt count");
  return Math.min(60 * 60 * 1_000, 1_000 * (2 ** Math.min(attempt - 1, 12)));
}

/** Persist only stable error codes; never store response text or secrets. */
export async function markOutboxWebhookFailed(
  delivery: Pick<ClaimedOutboxWebhookDelivery, "id" | "leaseToken" | "attemptCount">,
  options: {
    errorCode: string;
    retryable: boolean;
    maxAttempts: number;
    now?: Date;
  },
): Promise<"retry_scheduled" | "dead_lettered" | "lease_lost"> {
  const maxAttempts = boundedInteger(options.maxAttempts, 1, 20, "Webhook max attempts");
  const now = options.now ?? new Date();
  const errorCode = /^[A-Z0-9_]{1,64}$/.test(options.errorCode)
    ? options.errorCode
    : "DELIVERY_FAILED";
  const deadLetter = !options.retryable || delivery.attemptCount >= maxAttempts;
  const nextAttemptAt = new Date(now.getTime() + computeOutboxWebhookRetryDelayMs(delivery.attemptCount));
  const pool = await requirePool();
  if (!pool) throw new Error("Database is not available; refusing webhook failure update");

  const sql = deadLetter
    ? `UPDATE outbox_webhook_deliveries
          SET status = 'DEAD_LETTER',
              locked_until = NULL,
              lease_token = NULL,
              last_error = ?
        WHERE id = ?
          AND status = 'PROCESSING'
          AND lease_token = ?
          AND locked_until > ?`
    : `UPDATE outbox_webhook_deliveries
          SET status = 'PENDING',
              next_attempt_at = ?,
              locked_until = NULL,
              lease_token = NULL,
              last_error = ?
        WHERE id = ?
          AND status = 'PROCESSING'
          AND lease_token = ?
          AND locked_until > ?`;
  const values = deadLetter
    ? [errorCode, delivery.id, delivery.leaseToken, now]
    : [nextAttemptAt, errorCode, delivery.id, delivery.leaseToken, now];
  const [result] = await pool.execute<ResultSetHeader>(sql, values);
  if (result.affectedRows !== 1) return "lease_lost";
  return deadLetter ? "dead_lettered" : "retry_scheduled";
}
