import { randomUUID } from "node:crypto";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSqlPool, getUserByOpenId, upsertUser } from "./db";
import { paymentOperations } from "./payment-operations";

const databaseAvailable = Boolean(process.env.DATABASE_URL);
const suffix = randomUUID();
const actorOpenId = `phase11-webhook-admin:${suffix}`;
const aggregateId = `phase11-webhook-retry:${suffix}`;
let pool: Pool | null = null;
let actorUserId = 0;
let deliveryId = 0;
let eventId = 0;

function getTestPool(): Pool {
  if (!pool) throw new Error("Test MySQL pool is not available");
  return pool;
}

describe.skipIf(!databaseAvailable)("MySQL signed webhook dead-letter recovery", () => {
  beforeAll(async () => {
    const configuredPool = await getSqlPool();
    if (!configuredPool) throw new Error("DATABASE_URL is required for webhook recovery integration tests");
    pool = configuredPool;
    await upsertUser({ openId: actorOpenId, name: "Webhook Recovery Admin", role: "admin" });
    const actor = await getUserByOpenId(actorOpenId);
    if (!actor) throw new Error("Webhook recovery admin was not persisted");
    actorUserId = actor.id;

    const [eventResult] = await getTestPool().execute(
      "INSERT INTO outbox_events (type, aggregate_id, payload, created_at, published_at) VALUES (?, ?, ?, NOW(), NOW())",
      ["test.webhook.recovery", aggregateId, JSON.stringify({ reference: aggregateId })],
    );
    eventId = Number((eventResult as ResultSetHeader).insertId);
    const [deliveryResult] = await getTestPool().execute(
      "INSERT INTO outbox_webhook_deliveries (outbox_event_id, event_type, aggregate_id, payload, status, attempt_count, next_attempt_at, last_error, created_at) VALUES (?, ?, ?, ?, 'DEAD_LETTER', 8, NOW(), 'HTTP_503', NOW())",
      [eventId, "test.webhook.recovery", aggregateId, JSON.stringify({ reference: aggregateId })],
    );
    deliveryId = Number((deliveryResult as ResultSetHeader).insertId);
  });

  afterAll(async () => {
    if (!pool) return;
    if (actorUserId) {
      await getTestPool().execute(
        "DELETE FROM operations_audit_events WHERE actor_user_id = ? AND target_type = 'OUTBOX_WEBHOOK_DELIVERY'",
        [actorUserId],
      );
    }
    if (deliveryId) await getTestPool().execute("DELETE FROM outbox_webhook_deliveries WHERE id = ?", [deliveryId]);
    if (eventId) await getTestPool().execute("DELETE FROM outbox_events WHERE id = ?", [eventId]);
    if (actorUserId) await getTestPool().execute("DELETE FROM users WHERE id = ?", [actorUserId]);
  });

  it("requeues only a dead-letter delivery and records the administrator and previous failure atomically", async () => {
    const note = "Receiver recovered and signed retry endpoint verified";
    await expect(paymentOperations.retryOutboundWebhookDeadLetter(actorUserId, String(deliveryId), note))
      .resolves.toEqual({ id: String(deliveryId), status: "PENDING" });

    const [deliveries] = await getTestPool().query<(RowDataPacket & {
      status: string; attempt_count: number; lease_token: string | null; last_error: string | null;
    })[]>(
      "SELECT status, attempt_count, lease_token, last_error FROM outbox_webhook_deliveries WHERE id = ?",
      [deliveryId],
    );
    expect(deliveries[0]).toMatchObject({
      status: "PENDING",
      attempt_count: 0,
      lease_token: null,
      last_error: null,
    });

    const [audit] = await getTestPool().query<(RowDataPacket & {
      actor_user_id: number; action: string; target_type: string; target_reference: string;
      note: string; details: string;
    })[]>(
      "SELECT actor_user_id, action, target_type, target_reference, note, details FROM operations_audit_events WHERE actor_user_id = ? AND action = 'OUTBOX_WEBHOOK_DEAD_LETTER_RETRY' AND target_reference = ?",
      [actorUserId, String(deliveryId)],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actor_user_id: actorUserId,
      action: "OUTBOX_WEBHOOK_DEAD_LETTER_RETRY",
      target_type: "OUTBOX_WEBHOOK_DELIVERY",
      target_reference: String(deliveryId),
      note,
    });
    expect(JSON.parse(audit[0].details)).toMatchObject({
      outboxEventId: eventId,
      eventType: "test.webhook.recovery",
      aggregateId,
      previousAttemptCount: 8,
      previousLastError: "HTTP_503",
    });

    await expect(paymentOperations.retryOutboundWebhookDeadLetter(actorUserId, String(deliveryId), note))
      .rejects.toThrow("Only dead-lettered webhook deliveries can be retried");
  });

  it("rejects invalid delivery identifiers and missing recovery reasons", async () => {
    await expect(paymentOperations.retryOutboundWebhookDeadLetter(actorUserId, "not-a-number", "Receiver recovered"))
      .rejects.toThrow("valid webhook delivery ID");
    await expect(paymentOperations.retryOutboundWebhookDeadLetter(actorUserId, String(deliveryId), "  "))
      .rejects.toThrow("retry reason is required");
  });
});
