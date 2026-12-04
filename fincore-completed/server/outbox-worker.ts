import { randomUUID } from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import { getSqlPool } from "./db";
import { loadOutboxWebhookConfig, processOutboxWebhookDeliveryBatch } from "./outbox-webhook";

const MAX_ATTEMPTS = 8;
const STALE_LOCK_SECONDS = 120;

type OutboxEventRow = RowDataPacket & {
  id: number;
  type: string;
  aggregate_id: string;
  payload: string;
};
type DeliveryRow = RowDataPacket & {
  id: number;
  outbox_event_id: number;
  event_type: string;
  aggregate_id: string;
  payload: string;
  attempt_count: number;
};
type UserRow = RowDataPacket & { user_id: number };

async function execute(connection: PoolConnection, sql: string, values: any[] = []): Promise<ResultSetHeader> {
  const [result] = await connection.execute<ResultSetHeader>(sql, values);
  return result;
}
async function query<T extends RowDataPacket>(connection: PoolConnection, sql: string, values: any[] = []): Promise<T[]> {
  const [result] = await connection.query<T[]>(sql, values);
  return result;
}
function safeJson(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    throw new Error("OUTBOX_PAYLOAD_INVALID");
  }
}
function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

async function getPool(): Promise<Pool> {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required for the outbox worker");
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available");
  return pool;
}

export async function dispatchOutboxBatch(
  limit = 50,
  includeSignedWebhookDeliveries = false,
  onlyIds?: number[],
): Promise<number> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const scopedIds = onlyIds?.map((id) => {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error("Outbox event IDs must be positive safe integers");
    return id;
  });
  if (scopedIds && scopedIds.length === 0) return 0;
  const idFilter = scopedIds ? ` AND id IN (${scopedIds.map(() => "?").join(",")})` : "";
  const pool = await getPool();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const events = await query<OutboxEventRow>(connection,
      `SELECT id, type, aggregate_id, payload FROM outbox_events WHERE published_at IS NULL${idFilter} ORDER BY id ASC LIMIT ? FOR UPDATE SKIP LOCKED`,
      [...(scopedIds ?? []), safeLimit]);
    for (const event of events) {
      await execute(connection,
        "INSERT INTO outbox_deliveries (outbox_event_id, event_type, aggregate_id, payload, status, attempt_count, available_at, created_at) VALUES (?, ?, ?, ?, 'PENDING', 0, NOW(), NOW()) ON DUPLICATE KEY UPDATE outbox_event_id = VALUES(outbox_event_id)",
        [event.id, event.type, event.aggregate_id, event.payload]);
      if (includeSignedWebhookDeliveries) {
        // This is a second durable projection, not a second dispatcher. It is
        // materialized in the same transaction as the notification projection.
        await execute(connection,
          "INSERT INTO outbox_webhook_deliveries (outbox_event_id, event_type, aggregate_id, payload, status, attempt_count, next_attempt_at, created_at) VALUES (?, ?, ?, ?, 'PENDING', 0, NOW(), NOW()) ON DUPLICATE KEY UPDATE outbox_event_id = VALUES(outbox_event_id)",
          [event.id, event.type, event.aggregate_id, event.payload]);
      }
      await execute(connection, "UPDATE outbox_events SET published_at = NOW() WHERE id = ? AND published_at IS NULL", [event.id]);
    }
    await connection.commit();
    return events.length;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function recipientsForDelivery(connection: PoolConnection, type: string, aggregateId: string, payload: Record<string, unknown>): Promise<number[]> {
  const userIds = new Set<number>();
  const addOwners = async (walletId: string | null) => {
    if (!walletId) return;
    const found = await query<UserRow>(connection,
      "SELECT user_id FROM wallet_owners WHERE wallet_id = ?",
      [walletId]);
    for (const row of found) userIds.add(Number(row.user_id));
  };

  if (type === "transfer.completed") {
    await addOwners(asString(payload.sourceWalletId));
    await addOwners(asString(payload.destinationWalletId));
  } else if (type === "wallet.deposit.completed" || type === "wallet.deposit.failed" || type === "refund.completed") {
    const userId = asString(payload.userId);
    if (userId && Number.isInteger(Number(userId)) && Number(userId) > 0) userIds.add(Number(userId));
    else await addOwners(asString(payload.walletId));
  } else if (type.startsWith("dispute.")) {
    const userId = asString(payload.userId);
    if (userId && Number.isInteger(Number(userId)) && Number(userId) > 0) userIds.add(Number(userId));
    else {
      const found = await query<UserRow>(connection,
        "SELECT user_id FROM disputes WHERE reference = ? LIMIT 1",
        [asString(payload.disputeReference) ?? aggregateId]);
      for (const row of found) userIds.add(Number(row.user_id));
    }
  } else if (type === "transfer.cancelled" || type === "transfer.reversed" || type === "transfer.reversal_pending") {
    const found = await query<RowDataPacket & { source_wallet_id: string; destination_wallet_id: string }>(connection,
      "SELECT source_wallet_id, destination_wallet_id FROM transfers WHERE CAST(id AS CHAR) = ? LIMIT 1",
      [aggregateId]);
    if (found[0]) {
      await addOwners(found[0].source_wallet_id);
      await addOwners(found[0].destination_wallet_id);
    }
  }
  return [...userIds];
}

function notificationFor(type: string, payload: Record<string, unknown>, aggregateId: string): { title: string; body: string } {
  const reference = asString(payload.reference)
    ?? asString(payload.refundReference)
    ?? asString(payload.disputeReference)
    ?? asString(payload.paymentReference)
    ?? asString(payload.payment_reference)
    ?? aggregateId;
  const amount = asString(payload.amount);
  if (type === "transfer.completed") return { title: "Transfer completed", body: `Transfer ${reference}${amount ? ` for INR ${amount}` : ""} has been posted to the ledger.` };
  if (type === "wallet.deposit.completed") return { title: "Wallet funded", body: `Sandbox payment ${reference}${amount ? ` for INR ${amount}` : ""} has been credited to your wallet.` };
  if (type === "wallet.deposit.failed") return { title: "Top-up not completed", body: `Sandbox payment ${reference}${amount ? ` for INR ${amount}` : ""} was not completed. No wallet credit was posted.` };
  if (type === "refund.completed") return { title: "Refund completed", body: `Wallet refund ${reference}${amount ? ` for INR ${amount}` : ""} has been posted.` };
  if (type === "dispute.opened") return { title: "Dispute received", body: `Your dispute ${reference} has been recorded for administrator review.` };
  if (type === "dispute.resolved" || type === "dispute.rejected") return { title: "Dispute updated", body: `Dispute ${reference} status: ${String(payload.status ?? type.slice("dispute.".length)).toUpperCase()}.` };
  if (type === "dispute.under_review") return { title: "Dispute under review", body: `Dispute ${reference} has moved into administrator review.` };
  if (type === "transfer.reversed") return { title: "Transfer reversed", body: `Transfer ${reference} has been reversed with a compensating ledger posting.` };
  if (type === "transfer.reversal_pending") return { title: "Transfer reversal pending", body: `Transfer ${reference} requires operational review before reversal can complete.` };
  if (type === "transfer.cancelled") return { title: "Transfer cancelled", body: `Transfer ${reference} was cancelled before posting.` };
  return { title: "FinCore operations event", body: `Event ${type} (${reference}) was processed.` };
}

async function consumeDelivery(pool: Pool, delivery: DeliveryRow, workerId: string): Promise<void> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const payload = safeJson(delivery.payload);
    const users = await recipientsForDelivery(connection, delivery.event_type, delivery.aggregate_id, payload);
    const message = notificationFor(delivery.event_type, payload, delivery.aggregate_id);
    for (const userId of users) {
      await execute(connection,
        "INSERT INTO notifications (user_id, delivery_id, title, body, created_at) VALUES (?, ?, ?, ?, NOW()) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)",
        [userId, delivery.id, message.title, message.body]);
    }
    const updated = await execute(connection,
      "UPDATE outbox_deliveries SET status = 'SUCCEEDED', locked_at = NULL, locked_by = NULL, last_error = NULL, processed_at = NOW() WHERE id = ? AND status = 'PROCESSING' AND locked_by = ?",
      [delivery.id, workerId]);
    if (updated.affectedRows !== 1) throw new Error("OUTBOX_LEASE_LOST");
    await execute(connection,
      "INSERT INTO worker_heartbeats (worker_name, last_seen_at, last_error, processed_count) VALUES (?, NOW(), NULL, 1) ON DUPLICATE KEY UPDATE last_seen_at = NOW(), last_error = NULL, processed_count = processed_count + 1",
      [workerId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    const nextAttempt = Number(delivery.attempt_count) + 1;
    const dead = nextAttempt >= MAX_ATTEMPTS;
    const delaySeconds = Math.min(900, 2 ** Math.min(nextAttempt, 10));
    const message = (error instanceof Error ? error.message : "OUTBOX_HANDLER_FAILED")
      .replace(/\s+/g, " ").slice(0, 1000);
    const retryConnection = await pool.getConnection();
    try {
      await retryConnection.beginTransaction();
      await execute(retryConnection,
        "UPDATE outbox_deliveries SET status = ?, available_at = DATE_ADD(NOW(), INTERVAL ? SECOND), locked_at = NULL, locked_by = NULL, last_error = ?, processed_at = ? WHERE id = ? AND status = 'PROCESSING' AND locked_by = ?",
        [dead ? "DEAD_LETTER" : "PENDING", delaySeconds, message, dead ? new Date() : null, delivery.id, workerId]);
      await execute(retryConnection,
        "INSERT INTO worker_heartbeats (worker_name, last_seen_at, last_error, processed_count) VALUES (?, NOW(), ?, 0) ON DUPLICATE KEY UPDATE last_seen_at = NOW(), last_error = VALUES(last_error)",
        [workerId, message]);
      await retryConnection.commit();
    } catch (retryError) {
      await retryConnection.rollback();
      throw retryError;
    } finally {
      retryConnection.release();
    }
  } finally {
    connection.release();
  }
}

export async function processOutboxDeliveryBatch(workerId: string, limit = 25): Promise<{ claimed: number; succeeded: number; deadLettered: number }> {
  const pool = await getPool();
  const connection = await pool.getConnection();
  let deliveries: DeliveryRow[] = [];
  try {
    await connection.beginTransaction();
    deliveries = await query<DeliveryRow>(connection,
      "SELECT id, outbox_event_id, event_type, aggregate_id, payload, attempt_count FROM outbox_deliveries WHERE (status = 'PENDING' AND available_at <= NOW()) OR (status = 'PROCESSING' AND locked_at < DATE_SUB(NOW(), INTERVAL ? SECOND)) ORDER BY id ASC LIMIT ? FOR UPDATE SKIP LOCKED",
      [STALE_LOCK_SECONDS, Math.max(1, Math.min(100, Math.floor(limit)))]);
    for (const delivery of deliveries) {
      await execute(connection,
        "UPDATE outbox_deliveries SET status = 'PROCESSING', attempt_count = attempt_count + 1, locked_at = NOW(), locked_by = ? WHERE id = ?",
        [workerId, delivery.id]);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  let succeeded = 0;
  let deadLettered = 0;
  for (const delivery of deliveries) {
    await consumeDelivery(pool, delivery, workerId);
    const statusConnection = await pool.getConnection();
    try {
      const current = await query<RowDataPacket & { status: string }>(statusConnection,
        "SELECT status FROM outbox_deliveries WHERE id = ? LIMIT 1",
        [delivery.id]);
      if (current[0]?.status === "SUCCEEDED") succeeded += 1;
      if (current[0]?.status === "DEAD_LETTER") deadLettered += 1;
    } finally {
      statusConnection.release();
    }
  }
  return { claimed: deliveries.length, succeeded, deadLettered };
}

export async function runOutboxWorkerOnce(workerId = `fincore-worker-${process.pid}-${randomUUID().slice(0, 8)}`) {
  // Validate opt-in configuration before projecting events. Invalid enabled
  // configuration must not silently mark new events as externally delivered.
  const webhookConfig = loadOutboxWebhookConfig();
  const dispatched = await dispatchOutboxBatch(50, webhookConfig !== null);
  const processed = await processOutboxDeliveryBatch(workerId);
  const webhook = webhookConfig
    ? await processOutboxWebhookDeliveryBatch(workerId, webhookConfig)
    : { claimed: 0, delivered: 0, retryScheduled: 0, deadLettered: 0, leaseLost: 0, workerId };
  const pool = await getPool();
  // Expired JWTs are rejected by their exp claim even after their denylist row is removed.
  // A bounded delete prevents unbounded growth without monopolizing the worker connection.
  await pool.execute("DELETE FROM session_revocations WHERE expires_at <= NOW() LIMIT 500");
  await pool.execute(
    "INSERT INTO worker_heartbeats (worker_name, last_seen_at, last_error, processed_count) VALUES (?, NOW(), NULL, 0) ON DUPLICATE KEY UPDATE last_seen_at = NOW(), last_error = NULL",
    [workerId],
  );
  return { dispatched, ...processed, webhook, workerId };
}
