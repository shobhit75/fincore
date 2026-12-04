import { randomUUID } from "node:crypto";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "./db";
import { LedgerError } from "./ledger";

type OutboxRow = RowDataPacket & {
  id: number;
  type: string;
  aggregate_id: string;
  payload: string;
  attempt_count: number;
};

export type ClaimedOutboxEvent = {
  id: number;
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
  const [result] = await connection.query<T[]>(sql, values);
  return result;
}

function boundedInteger(value: number, min: number, max: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

/**
 * Claim due outbox events under row locks and assign a fresh lease token.
 *
 * SKIP LOCKED allows independent dispatcher processes to claim separate
 * batches. The token prevents a worker whose lease expired from overwriting a
 * later worker's delivery state. Delivery remains at-least-once: receivers
 * must deduplicate on event ID.
 */
export async function claimDueOutboxEvents(options: {
  limit: number;
  leaseMs: number;
  maxAttempts: number;
  now?: Date;
  /** Optional row filter used by isolated integration tests and admin tooling. */
  onlyIds?: number[];
}): Promise<ClaimedOutboxEvent[]> {
  const limit = boundedInteger(options.limit, 1, 100, "Outbox batch size");
  const leaseMs = boundedInteger(options.leaseMs, 1_000, 300_000, "Outbox lease");
  const maxAttempts = boundedInteger(options.maxAttempts, 1, 20, "Outbox max attempts");
  const onlyIds = options.onlyIds?.map((id) => boundedInteger(id, 1, Number.MAX_SAFE_INTEGER, "Outbox event ID"));
  if (onlyIds && onlyIds.length === 0) return [];
  const now = options.now ?? new Date();
  const leaseUntil = new Date(now.getTime() + leaseMs);
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing outbox claim");

  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;

    // If a process crashed after consuming its final permitted attempt,
    // mark the unlocked lease as dead-lettered before selecting new work.
    const idFilter = onlyIds ? ` AND id IN (${onlyIds.map(() => "?").join(",")})` : "";
    await connection.execute(
      `UPDATE outbox_events
          SET dead_lettered_at = ?,
              locked_until = NULL,
              lease_token = NULL,
              last_error = 'MAX_ATTEMPTS_EXHAUSTED'
        WHERE published_at IS NULL
          AND dead_lettered_at IS NULL
          AND attempt_count >= ?
          AND next_attempt_at <= ?
          AND (locked_until IS NULL OR locked_until <= ?)${idFilter}`,
      [now, maxAttempts, now, now, ...(onlyIds ?? [])],
    );

    const due = await selectRows<OutboxRow>(
      connection,
      `SELECT id, type, aggregate_id, payload, attempt_count
         FROM outbox_events
        WHERE published_at IS NULL
          AND dead_lettered_at IS NULL
          AND attempt_count < ?
          AND next_attempt_at <= ?
          AND (locked_until IS NULL OR locked_until <= ?)${idFilter}
        ORDER BY next_attempt_at ASC, created_at ASC, id ASC
        LIMIT ?
        FOR UPDATE SKIP LOCKED`,
      [maxAttempts, now, now, ...(onlyIds ?? []), limit],
    );

    const claimed: ClaimedOutboxEvent[] = [];
    for (const row of due) {
      const leaseToken = randomUUID();
      const [updated] = await connection.execute<ResultSetHeader>(
        `UPDATE outbox_events
            SET attempt_count = attempt_count + 1,
                locked_until = ?,
                lease_token = ?
          WHERE id = ?
            AND published_at IS NULL
            AND dead_lettered_at IS NULL`,
        [leaseUntil, leaseToken, row.id],
      );
      if (updated.affectedRows !== 1) continue;
      claimed.push({
        id: Number(row.id),
        type: row.type,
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

export async function markOutboxEventPublished(
  event: Pick<ClaimedOutboxEvent, "id" | "leaseToken">,
  publishedAt = new Date(),
): Promise<boolean> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing outbox completion");
  const [result] = await pool.execute<ResultSetHeader>(
    `UPDATE outbox_events
        SET published_at = ?,
            locked_until = NULL,
            lease_token = NULL,
            last_error = NULL
      WHERE id = ?
        AND lease_token = ?
        AND locked_until > ?
        AND published_at IS NULL
        AND dead_lettered_at IS NULL`,
    [publishedAt, event.id, event.leaseToken, publishedAt],
  );
  return result.affectedRows === 1;
}


type DeadLetterEventRow = RowDataPacket & {
  id: number;
  published_at: Date | string | null;
  dead_lettered_at: Date | string | null;
  locked_until: Date | string | null;
  lease_token: string | null;
  attempt_count: number;
  last_error: string | null;
};

export type RequeuedOutboxEvent = {
  eventId: number;
  requeued: true;
  previousAttemptCount: number;
  previousLastError: string | null;
  requeuedAt: string;
};

/**
 * Explicitly requeue one dead-lettered unpublished event.
 *
 * The stable outbox ID is preserved so downstream consumers can deduplicate
 * a delivery that may have succeeded remotely before an earlier acknowledgement
 * was lost. An immutable action row records who requeued it and why.
 */
export async function requeueDeadLetterOutboxEvent(
  eventId: number,
  actorUserId: number,
  reason: string,
  now = new Date(),
): Promise<RequeuedOutboxEvent> {
  boundedInteger(eventId, 1, Number.MAX_SAFE_INTEGER, "Outbox event ID");
  boundedInteger(actorUserId, 1, Number.MAX_SAFE_INTEGER, "Administrator user ID");
  const normalizedReason = reason.trim();
  if (normalizedReason.length < 3 || normalizedReason.length > 255) {
    throw new LedgerError("VALIDATION", "A recovery reason between 3 and 255 characters is required");
  }

  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing outbox recovery");

  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;

    const events = await selectRows<DeadLetterEventRow>(
      connection,
      `SELECT id, published_at, dead_lettered_at, locked_until, lease_token,
              attempt_count, last_error
         FROM outbox_events
        WHERE id = ?
        FOR UPDATE`,
      [eventId],
    );
    const event = events[0];
    if (!event) throw new LedgerError("NOT_FOUND", "Outbox event not found");
    if (event.published_at !== null || event.dead_lettered_at === null) {
      throw new LedgerError("INVALID_STATE", "Only dead-lettered unpublished events can be requeued");
    }
    const lockedUntilMs = event.locked_until instanceof Date
      ? event.locked_until.getTime()
      : event.locked_until === null
        ? 0
        : new Date(event.locked_until).getTime();
    if (event.lease_token !== null && lockedUntilMs > now.getTime()) {
      throw new LedgerError("CONFLICT", "Outbox event still has an active delivery lease");
    }

    const previousAttemptCount = Number(event.attempt_count);
    const previousLastError = event.last_error;
    const [updated] = await connection.execute<ResultSetHeader>(
      `UPDATE outbox_events
          SET attempt_count = 0,
              next_attempt_at = ?,
              locked_until = NULL,
              lease_token = NULL,
              last_error = NULL,
              dead_lettered_at = NULL
        WHERE id = ?
          AND published_at IS NULL
          AND dead_lettered_at IS NOT NULL`,
      [now, eventId],
    );
    if (updated.affectedRows !== 1) {
      throw new LedgerError("CONFLICT", "Outbox event state changed; refresh and retry");
    }

    await connection.execute(
      `INSERT INTO outbox_delivery_actions
        (outbox_event_id, actor_user_id, action, reason, previous_attempt_count, previous_last_error)
       VALUES (?, ?, 'REQUEUED', ?, ?, ?)`,
      [eventId, actorUserId, normalizedReason, previousAttemptCount, previousLastError],
    );

    await connection.commit();
    transactionStarted = false;
    return {
      eventId,
      requeued: true,
      previousAttemptCount,
      previousLastError,
      requeuedAt: now.toISOString(),
    };
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export function computeOutboxRetryDelayMs(attemptCount: number): number {
  const attempt = boundedInteger(attemptCount, 1, 100, "Outbox attempt count");
  const base = 1_000 * (2 ** Math.min(attempt - 1, 12));
  return Math.min(base, 60 * 60 * 1_000);
}

/**
 * Record a sanitized delivery failure. Permanent HTTP responses and exhausted
 * retry budgets go to the dead-letter state; transient errors get exponential
 * backoff. Only stable error codes are persisted, never remote response text.
 */
export async function markOutboxEventFailed(
  event: Pick<ClaimedOutboxEvent, "id" | "leaseToken" | "attemptCount">,
  options: {
    errorCode: string;
    retryable: boolean;
    maxAttempts: number;
    now?: Date;
  },
): Promise<"retry_scheduled" | "dead_lettered" | "lease_lost"> {
  const maxAttempts = boundedInteger(options.maxAttempts, 1, 20, "Outbox max attempts");
  const now = options.now ?? new Date();
  const errorCode = /^[A-Z0-9_]{1,64}$/.test(options.errorCode)
    ? options.errorCode
    : "DELIVERY_FAILED";
  const deadLetter = !options.retryable || event.attemptCount >= maxAttempts;
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing outbox failure update");

  const sql = deadLetter
    ? `UPDATE outbox_events
          SET dead_lettered_at = ?,
              locked_until = NULL,
              lease_token = NULL,
              last_error = ?
        WHERE id = ?
          AND lease_token = ?
          AND locked_until > ?
          AND published_at IS NULL
          AND dead_lettered_at IS NULL`
    : `UPDATE outbox_events
          SET next_attempt_at = ?,
              locked_until = NULL,
              lease_token = NULL,
              last_error = ?
        WHERE id = ?
          AND lease_token = ?
          AND locked_until > ?
          AND published_at IS NULL
          AND dead_lettered_at IS NULL`;
  const nextAttemptAt = new Date(now.getTime() + computeOutboxRetryDelayMs(event.attemptCount));
  const values = deadLetter
    ? [now, errorCode, event.id, event.leaseToken, now]
    : [nextAttemptAt, errorCode, event.id, event.leaseToken, now];
  const [result] = await pool.execute<ResultSetHeader>(sql, values);
  if (result.affectedRows !== 1) return "lease_lost";
  return deadLetter ? "dead_lettered" : "retry_scheduled";
}
