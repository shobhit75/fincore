import { createHmac, randomUUID } from "node:crypto";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import {
  deliverClaimedOutboxWebhookEvent,
  type OutboxWebhookConfig,
} from "./outbox-webhook";
import type { ClaimedOutboxWebhookDelivery } from "./outbox-webhook-storage";
import { startSignedWebhookTestReceiver, type SignedWebhookTestReceiver } from "./test-support/signed-webhook-receiver";

const databaseAvailable = Boolean(process.env.DATABASE_URL);
const prefix = `phase12-webhook-receiver:${randomUUID()}`;
const receiverTable = `test_webhook_receiver_${randomUUID().replace(/-/g, "")}`;
const secret = "phase12-integration-webhook-secret-at-least-32-bytes";
let pool: Pool | null = null;
let receiver: SignedWebhookTestReceiver | null = null;

function getTestPool(): Pool {
  if (!pool) throw new Error("Test MySQL pool is not available");
  return pool;
}

function getReceiver(): SignedWebhookTestReceiver {
  if (!receiver) throw new Error("Signed webhook test receiver is not available");
  return receiver;
}

async function postSignedEvent(input: {
  eventId: string;
  payload: string;
  eventType?: string;
  timestamp?: number;
  signedPayload?: string;
  signature?: string;
}): Promise<Response> {
  const eventType = input.eventType ?? "test.receiver.accepted";
  const timestamp = input.timestamp ?? Math.floor(Date.now() / 1_000);
  const signedPayload = input.signedPayload ?? input.payload;
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${input.eventId}.${eventType}.${signedPayload}`, "utf8")
    .digest("hex");
  const signature = input.signature ?? `t=${timestamp},v1=${digest}`;

  return fetch(getReceiver().url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-FinCore-Event-Id": input.eventId,
      "X-FinCore-Event-Type": eventType,
      "X-FinCore-Timestamp": String(timestamp),
      "X-FinCore-Signature": signature,
    },
    body: input.payload,
  });
}

describe.skipIf(!databaseAvailable)("FinCore sender to durable signed webhook receiver", () => {
  beforeAll(async () => {
    const configuredPool = await getSqlPool();
    if (!configuredPool) throw new Error("DATABASE_URL is required for receiver integration tests");
    pool = configuredPool;

    await getTestPool().query(
      `CREATE TABLE \`${receiverTable}\` (
        event_id VARCHAR(32) NOT NULL PRIMARY KEY,
        event_type VARCHAR(128) NOT NULL,
        payload MEDIUMTEXT NOT NULL,
        received_at DATETIME(3) NOT NULL
      ) ENGINE=InnoDB`,
    );

    receiver = await startSignedWebhookTestReceiver({
      signingSecret: secret,
      persistOnce: async (event) => {
        const [result] = await getTestPool().execute<ResultSetHeader>(
          `INSERT IGNORE INTO \`${receiverTable}\` (event_id, event_type, payload, received_at)
           VALUES (?, ?, ?, ?)`,
          [event.eventId, event.eventType, event.payload, event.receivedAt],
        );
        if (result.affectedRows === 1) return "inserted";
        const [existing] = await getTestPool().execute<(RowDataPacket & {
          event_type: string;
          payload: string;
        })[]>(
          `SELECT event_type, payload FROM \`${receiverTable}\` WHERE event_id = ?`,
          [event.eventId],
        );
        return existing[0]?.event_type === event.eventType && existing[0]?.payload === event.payload
          ? "duplicate"
          : "conflict";
      },
    });
  }, 15_000);

  afterAll(async () => {
    if (receiver) await receiver.close();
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
    await getTestPool().query(`DROP TABLE IF EXISTS \`${receiverTable}\``);
  }, 15_000);

  it("accepts a valid signature once, deduplicates repeats, and rejects forged, stale or altered requests", async () => {
    const firstEventId = String(Date.now() * 100);
    const payload = JSON.stringify({ transferId: `${prefix}:signature-check`, amountMinor: 1250 });

    const accepted = await postSignedEvent({ eventId: firstEventId, payload });
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ accepted: true });

    const duplicate = await postSignedEvent({ eventId: firstEventId, payload });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual({ accepted: true, duplicate: true });

    const conflictingReuse = await postSignedEvent({
      eventId: firstEventId,
      payload: JSON.stringify({ transferId: `${prefix}:same-id-different-payload`, amountMinor: 1250 }),
    });
    expect(conflictingReuse.status).toBe(409);
    expect(await conflictingReuse.json()).toEqual({ error: "IDEMPOTENCY_CONFLICT" });

    const invalidSignature = await postSignedEvent({
      eventId: String(Number(firstEventId) + 1),
      payload,
      signature: `t=${Math.floor(Date.now() / 1_000)},v1=${"0".repeat(64)}`,
    });
    expect(invalidSignature.status).toBe(401);

    const tampered = await postSignedEvent({
      eventId: String(Number(firstEventId) + 2),
      payload: JSON.stringify({ transferId: `${prefix}:tampered`, amountMinor: 9999 }),
      signedPayload: payload,
    });
    expect(tampered.status).toBe(401);

    const stale = await postSignedEvent({
      eventId: String(Number(firstEventId) + 3),
      payload,
      timestamp: Math.floor(Date.now() / 1_000) - 600,
    });
    expect(stale.status).toBe(401);
    expect(await stale.json()).toEqual({ error: "STALE_TIMESTAMP" });

    const [rows] = await getTestPool().execute<(RowDataPacket & { event_id: string; payload: string })[]>(
      `SELECT event_id, payload FROM \`${receiverTable}\` WHERE event_id = ?`,
      [firstEventId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toBe(payload);
  }, 15_000);

  it("retries after receiver 503 and commits one durable event after recovery", async () => {
    const eventType = "test.receiver.retry";
    const aggregateId = `${prefix}:retry`;
    const payload = JSON.stringify({ transferId: aggregateId, state: "COMPLETED" });
    const [eventResult] = await getTestPool().execute<ResultSetHeader>(
      "INSERT INTO outbox_events (type, aggregate_id, payload, created_at, published_at) VALUES (?, ?, ?, NOW(), NOW())",
      [eventType, aggregateId, payload],
    );
    const outboxEventId = Number(eventResult.insertId);
    const firstLeaseToken = randomUUID();
    const [deliveryResult] = await getTestPool().execute<ResultSetHeader>(
      `INSERT INTO outbox_webhook_deliveries
        (outbox_event_id, event_type, aggregate_id, payload, status, attempt_count, next_attempt_at, locked_until, lease_token, created_at)
       VALUES (?, ?, ?, ?, 'PROCESSING', 1, NOW(), DATE_ADD(NOW(), INTERVAL 2 MINUTE), ?, NOW())`,
      [outboxEventId, eventType, aggregateId, payload, firstLeaseToken],
    );
    const deliveryId = Number(deliveryResult.insertId);
    const config: OutboxWebhookConfig = {
      targetUrl: getReceiver().url,
      signingSecret: secret,
      pollIntervalMs: 5_000,
      batchSize: 1,
      maxAttempts: 3,
      leaseMs: 60_000,
      requestTimeoutMs: 5_000,
    };
    const firstDelivery: ClaimedOutboxWebhookDelivery = {
      id: deliveryId,
      outboxEventId,
      type: eventType,
      aggregateId,
      payload,
      attemptCount: 1,
      leaseToken: firstLeaseToken,
    };

    getReceiver().setUnavailable(true);
    await expect(deliverClaimedOutboxWebhookEvent(firstDelivery, config)).resolves.toBe("retry_scheduled");

    const [pendingRows] = await getTestPool().execute<(RowDataPacket & {
      status: string;
      attempt_count: number;
      last_error: string | null;
    })[]>(
      "SELECT status, attempt_count, last_error FROM outbox_webhook_deliveries WHERE id = ?",
      [deliveryId],
    );
    expect(pendingRows[0]).toMatchObject({
      status: "PENDING",
      attempt_count: 1,
      last_error: "HTTP_503",
    });

    // Advance the retry clock for the integration test and establish a new lease.
    const secondLeaseToken = randomUUID();
    const [reclaimed] = await getTestPool().execute<ResultSetHeader>(
      `UPDATE outbox_webhook_deliveries
          SET status = 'PROCESSING',
              attempt_count = 2,
              next_attempt_at = NOW(),
              locked_until = DATE_ADD(NOW(), INTERVAL 2 MINUTE),
              lease_token = ?
        WHERE id = ? AND status = 'PENDING'`,
      [secondLeaseToken, deliveryId],
    );
    expect(reclaimed.affectedRows).toBe(1);
    getReceiver().setUnavailable(false);

    const secondDelivery: ClaimedOutboxWebhookDelivery = {
      ...firstDelivery,
      attemptCount: 2,
      leaseToken: secondLeaseToken,
    };
    await expect(deliverClaimedOutboxWebhookEvent(secondDelivery, config)).resolves.toBe("delivered");

    const [finalRows] = await getTestPool().execute<(RowDataPacket & {
      status: string;
      attempt_count: number;
      last_error: string | null;
      delivered_at: Date | null;
    })[]>(
      "SELECT status, attempt_count, last_error, delivered_at FROM outbox_webhook_deliveries WHERE id = ?",
      [deliveryId],
    );
    expect(finalRows[0]).toMatchObject({ status: "SUCCEEDED", attempt_count: 2, last_error: null });
    expect(finalRows[0].delivered_at).not.toBeNull();

    const [receiverRows] = await getTestPool().execute<(RowDataPacket & { event_id: string; payload: string })[]>(
      `SELECT event_id, payload FROM \`${receiverTable}\` WHERE event_id = ?`,
      [String(outboxEventId)],
    );
    expect(receiverRows).toHaveLength(1);
    expect(receiverRows[0].payload).toBe(payload);
  }, 15_000);
});
