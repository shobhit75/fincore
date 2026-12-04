import { randomUUID } from "node:crypto";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import {
  claimDueOutboxWebhookDeliveries,
  markOutboxWebhookDelivered,
  markOutboxWebhookFailed,
} from "./outbox-webhook-storage";

const databaseAvailable = Boolean(process.env.DATABASE_URL);
const prefix = `phase11-webhook-storage:${randomUUID()}`;
let pool: Pool | null = null;

function getTestPool(): Pool {
  if (!pool) throw new Error("Test MySQL pool is not available");
  return pool;
}

async function insertDelivery(suffix: string): Promise<{ eventId: number; deliveryId: number }> {
  const payload = JSON.stringify({ reference: `${prefix}:${suffix}`, suffix });
  const [eventResult] = await getTestPool().execute(
    "INSERT INTO outbox_events (type, aggregate_id, payload, created_at, published_at) VALUES (?, ?, ?, NOW(), NOW())",
    ["test.webhook.delivery", `${prefix}:${suffix}`, payload],
  );
  const eventId = Number((eventResult as ResultSetHeader).insertId);
  const [deliveryResult] = await getTestPool().execute(
    "INSERT INTO outbox_webhook_deliveries (outbox_event_id, event_type, aggregate_id, payload, status, attempt_count, next_attempt_at, created_at) VALUES (?, ?, ?, ?, 'PENDING', 0, DATE_SUB(NOW(), INTERVAL 2 SECOND), NOW())",
    [eventId, "test.webhook.delivery", `${prefix}:${suffix}`, payload],
  );
  return { eventId, deliveryId: Number((deliveryResult as ResultSetHeader).insertId) };
}

async function readDelivery(id: number) {
  const [rows] = await getTestPool().query<(RowDataPacket & {
    status: string;
    attempt_count: number;
    next_attempt_at: Date;
    locked_until: Date | null;
    lease_token: string | null;
    last_error: string | null;
    delivered_at: Date | null;
  })[]>(
    "SELECT status, attempt_count, next_attempt_at, locked_until, lease_token, last_error, delivered_at FROM outbox_webhook_deliveries WHERE id = ?",
    [id],
  );
  return rows[0];
}

describe.skipIf(!databaseAvailable)("MySQL signed webhook delivery storage", () => {
  beforeAll(async () => {
    const configuredPool = await getSqlPool();
    if (!configuredPool) throw new Error("DATABASE_URL is required for webhook delivery integration tests");
    pool = configuredPool;
  });

  afterAll(async () => {
    if (!pool) return;
    const [events] = await getTestPool().query<(RowDataPacket & { id: number })[]>(
      "SELECT id FROM outbox_events WHERE aggregate_id LIKE ?",
      [`${prefix}%`],
    );
    const eventIds = events.map((event) => Number(event.id));
    if (eventIds.length) {
      const marks = eventIds.map(() => "?").join(", ");
      await getTestPool().execute(
        `DELETE FROM outbox_webhook_deliveries WHERE outbox_event_id IN (${marks})`,
        eventIds,
      );
      await getTestPool().execute(`DELETE FROM outbox_events WHERE id IN (${marks})`, eventIds);
    }
  });

  it("uses SKIP LOCKED and assigns one unique lease when two workers race", async () => {
    const { deliveryId } = await insertDelivery("claim-race");
    const now = new Date();
    const [first, second] = await Promise.all([
      claimDueOutboxWebhookDeliveries({ limit: 10, leaseMs: 30_000, maxAttempts: 8, now }),
      claimDueOutboxWebhookDeliveries({ limit: 10, leaseMs: 30_000, maxAttempts: 8, now }),
    ]);
    const matching = [...first, ...second].filter((delivery) => delivery.id === deliveryId);
    expect(matching).toHaveLength(1);
    expect(matching[0].attemptCount).toBe(1);
    expect(await markOutboxWebhookDelivered(matching[0], now)).toBe(true);
    expect(await readDelivery(deliveryId)).toMatchObject({ status: "SUCCEEDED", attempt_count: 1 });
  });

  it("backs off transient failures then dead-letters when the attempt budget is exhausted", async () => {
    const { deliveryId } = await insertDelivery("retry-limit");
    const now = new Date();
    const firstClaim = (await claimDueOutboxWebhookDeliveries({
      limit: 10, leaseMs: 30_000, maxAttempts: 8, now,
    })).find((delivery) => delivery.id === deliveryId);
    expect(firstClaim).toBeDefined();

    await expect(markOutboxWebhookFailed(firstClaim!, {
      errorCode: "HTTP_503", retryable: true, maxAttempts: 2, now,
    })).resolves.toBe("retry_scheduled");
    const firstState = await readDelivery(deliveryId);
    expect(firstState).toMatchObject({ status: "PENDING", attempt_count: 1, last_error: "HTTP_503" });
    expect(firstState.next_attempt_at.getTime()).toBeGreaterThan(now.getTime());

    const dueAgain = new Date(now.getTime() + 60_000);
    await getTestPool().execute(
      "UPDATE outbox_webhook_deliveries SET next_attempt_at = DATE_SUB(?, INTERVAL 1 SECOND), locked_until = NULL WHERE id = ?",
      [dueAgain, deliveryId],
    );
    const secondClaim = (await claimDueOutboxWebhookDeliveries({
      limit: 10, leaseMs: 30_000, maxAttempts: 2, now: dueAgain,
    })).find((delivery) => delivery.id === deliveryId);
    expect(secondClaim?.attemptCount).toBe(2);

    await expect(markOutboxWebhookFailed(secondClaim!, {
      errorCode: "HTTP_503", retryable: true, maxAttempts: 2, now: dueAgain,
    })).resolves.toBe("dead_lettered");
    expect(await readDelivery(deliveryId)).toMatchObject({
      status: "DEAD_LETTER",
      attempt_count: 2,
      lease_token: null,
      last_error: "HTTP_503",
    });
  });

  it("prevents an expired delivery lease from overwriting a newer claim", async () => {
    const { deliveryId } = await insertDelivery("lease-replacement");
    const start = new Date();
    const oldClaim = (await claimDueOutboxWebhookDeliveries({
      limit: 10, leaseMs: 1_000, maxAttempts: 3, now: start,
    })).find((delivery) => delivery.id === deliveryId);
    expect(oldClaim).toBeDefined();

    const reclaimAt = new Date(start.getTime() + 2_000);
    await getTestPool().execute(
      "UPDATE outbox_webhook_deliveries SET locked_until = DATE_SUB(?, INTERVAL 1 SECOND) WHERE id = ?",
      [reclaimAt, deliveryId],
    );
    const newClaim = (await claimDueOutboxWebhookDeliveries({
      limit: 10, leaseMs: 30_000, maxAttempts: 3, now: reclaimAt,
    })).find((delivery) => delivery.id === deliveryId);
    expect(newClaim).toBeDefined();
    expect(newClaim?.leaseToken).not.toBe(oldClaim?.leaseToken);

    expect(await markOutboxWebhookDelivered(oldClaim!, reclaimAt)).toBe(false);
    expect(await markOutboxWebhookDelivered(newClaim!, new Date(reclaimAt.getTime() + 1_000))).toBe(true);
  });

  it("recovers a crash during the final attempt into dead letter after lease expiry", async () => {
    const { deliveryId } = await insertDelivery("crashed-final-attempt");
    const start = new Date();
    const finalClaim = (await claimDueOutboxWebhookDeliveries({
      limit: 10, leaseMs: 1_000, maxAttempts: 1, now: start,
    })).find((delivery) => delivery.id === deliveryId);
    expect(finalClaim?.attemptCount).toBe(1);

    const afterLease = new Date(start.getTime() + 2_000);
    await getTestPool().execute(
      "UPDATE outbox_webhook_deliveries SET locked_until = DATE_SUB(?, INTERVAL 1 SECOND) WHERE id = ?",
      [afterLease, deliveryId],
    );
    const claimedAfterCrash = await claimDueOutboxWebhookDeliveries({
      limit: 10, leaseMs: 30_000, maxAttempts: 1, now: afterLease,
    });
    expect(claimedAfterCrash.some((delivery) => delivery.id === deliveryId)).toBe(false);
    expect(await readDelivery(deliveryId)).toMatchObject({
      status: "DEAD_LETTER",
      attempt_count: 1,
      lease_token: null,
      last_error: "MAX_ATTEMPTS_EXHAUSTED",
    });
  });
});
