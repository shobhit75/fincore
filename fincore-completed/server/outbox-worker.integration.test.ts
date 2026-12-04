import { randomUUID } from "node:crypto";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import { dispatchOutboxBatch } from "./outbox-worker";

const databaseAvailable = Boolean(process.env.DATABASE_URL);
const prefix = `phase11-outbox-projection:${randomUUID()}`;
let pool: Pool | null = null;

function getTestPool(): Pool {
  if (!pool) throw new Error("Test MySQL pool is not available");
  return pool;
}

async function insertUnpublishedEvent(suffix: string): Promise<number> {
  const [result] = await getTestPool().execute(
    "INSERT INTO outbox_events (type, aggregate_id, payload, created_at) VALUES (?, ?, ?, NOW())",
    ["test.projection.event", `${prefix}:${suffix}`, JSON.stringify({ suffix })],
  );
  return Number((result as ResultSetHeader).insertId);
}

describe.skipIf(!databaseAvailable)("existing worker outbox projections", () => {
  beforeAll(async () => {
    const configuredPool = await getSqlPool();
    if (!configuredPool) throw new Error("DATABASE_URL is required for outbox projection integration tests");
    pool = configuredPool;
  });

  afterAll(async () => {
    if (!pool) return;
    const [events] = await getTestPool().query<(RowDataPacket & { id: number })[]>(
      "SELECT id FROM outbox_events WHERE aggregate_id LIKE ?",
      [`${prefix}%`],
    );
    const ids = events.map((event) => Number(event.id));
    if (!ids.length) return;
    const marks = ids.map(() => "?").join(", ");
    const [deliveries] = await getTestPool().query<(RowDataPacket & { id: number })[]>(
      `SELECT id FROM outbox_deliveries WHERE outbox_event_id IN (${marks})`,
      ids,
    );
    const deliveryIds = deliveries.map((delivery) => Number(delivery.id));
    if (deliveryIds.length) {
      const notificationMarks = deliveryIds.map(() => "?").join(", ");
      await getTestPool().execute(
        `DELETE FROM notifications WHERE delivery_id IN (${notificationMarks})`,
        deliveryIds,
      );
      await getTestPool().execute(
        `DELETE FROM outbox_deliveries WHERE id IN (${notificationMarks})`,
        deliveryIds,
      );
    }
    await getTestPool().execute(
      `DELETE FROM outbox_webhook_deliveries WHERE outbox_event_id IN (${marks})`,
      ids,
    );
    await getTestPool().execute(`DELETE FROM outbox_events WHERE id IN (${marks})`, ids);
  });

  it("materializes notification and signed-webhook projections atomically in the same worker dispatcher", async () => {
    const eventId = await insertUnpublishedEvent("enabled");
    await expect(dispatchOutboxBatch(10, true, [eventId])).resolves.toBe(1);

    const [events] = await getTestPool().query<(RowDataPacket & { published_at: Date | null })[]>(
      "SELECT published_at FROM outbox_events WHERE id = ?",
      [eventId],
    );
    const [notifications] = await getTestPool().query<(RowDataPacket & { id: number; status: string })[]>(
      "SELECT id, status FROM outbox_deliveries WHERE outbox_event_id = ?",
      [eventId],
    );
    const [webhooks] = await getTestPool().query<(RowDataPacket & { id: number; status: string; payload: string })[]>(
      "SELECT id, status, payload FROM outbox_webhook_deliveries WHERE outbox_event_id = ?",
      [eventId],
    );

    expect(events[0].published_at).not.toBeNull();
    expect(notifications).toHaveLength(1);
    expect(notifications[0].status).toBe("PENDING");
    expect(webhooks).toHaveLength(1);
    expect(webhooks[0].status).toBe("PENDING");
    expect(webhooks[0].payload).toBe('{"suffix":"enabled"}');
  });

  it("keeps external delivery absent when the opt-in flag is disabled", async () => {
    const eventId = await insertUnpublishedEvent("disabled");
    await expect(dispatchOutboxBatch(10, false, [eventId])).resolves.toBe(1);

    const [notifications] = await getTestPool().query<(RowDataPacket & { id: number })[]>(
      "SELECT id FROM outbox_deliveries WHERE outbox_event_id = ?",
      [eventId],
    );
    const [webhooks] = await getTestPool().query<(RowDataPacket & { id: number })[]>(
      "SELECT id FROM outbox_webhook_deliveries WHERE outbox_event_id = ?",
      [eventId],
    );
    expect(notifications).toHaveLength(1);
    expect(webhooks).toHaveLength(0);
  });
});
