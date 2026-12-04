import { randomUUID } from "node:crypto";
import type { Pool, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSqlPool, getUserByOpenId, upsertUser } from "./db";
import {
  claimDueOutboxEvents,
  markOutboxEventFailed,
  markOutboxEventPublished,
  requeueDeadLetterOutboxEvent,
} from "./outbox-storage";

const prefix = `phase8-outbox-test:${randomUUID()}`;
let pool: Pool | null = null;
let actorUserId = 0;
const actorOpenId = `phase9-outbox-admin:${randomUUID()}`;

function getTestPool(): Pool {
  if (!pool) throw new Error("Test MySQL pool is not available");
  return pool;
}

async function insertEvent(suffix: string): Promise<number> {
  const [result] = await getTestPool().execute(
    "INSERT INTO outbox_events (type, aggregate_id, payload, created_at, next_attempt_at) VALUES (?, ?, ?, NOW(), DATE_SUB(NOW(), INTERVAL 1 SECOND))",
    ["test.outbox.delivery", `${prefix}:${suffix}`, JSON.stringify({ suffix })],
  );
  return Number((result as ResultSetHeader).insertId);
}

async function readEvent(id: number) {
  const [rows] = await getTestPool().query<(RowDataPacket & {
    published_at: Date | null;
    dead_lettered_at: Date | null;
    attempt_count: number;
    next_attempt_at: Date;
    lease_token: string | null;
    last_error: string | null;
  })[]>(
    "SELECT published_at, dead_lettered_at, attempt_count, next_attempt_at, lease_token, last_error FROM outbox_events WHERE id = ?",
    [id],
  );
  return rows[0];
}

describe("transactional outbox storage", () => {
  beforeAll(async () => {
    const configuredPool = await getSqlPool();
    if (!configuredPool) throw new Error("DATABASE_URL is required for outbox integration tests");
    pool = configuredPool;
    await upsertUser({ openId: actorOpenId, name: "Outbox Recovery Admin", role: "admin" });
    const actor = await getUserByOpenId(actorOpenId);
    if (!actor) throw new Error("Outbox recovery actor was not persisted");
    actorUserId = actor.id;
  });

  afterAll(async () => {
    if (!pool) return;
    await getTestPool().execute(
      "DELETE FROM outbox_delivery_actions WHERE actor_user_id = ? OR outbox_event_id IN (SELECT id FROM outbox_events WHERE aggregate_id LIKE ?)",
      [actorUserId, `${prefix}%`],
    );
    await getTestPool().execute("DELETE FROM outbox_events WHERE aggregate_id LIKE ?", [`${prefix}%`]);
    if (actorUserId) await getTestPool().execute("DELETE FROM users WHERE id = ?", [actorUserId]);
  });

  it("uses SKIP LOCKED and unique lease tokens when two workers race for one row", async () => {
    const id = await insertEvent("claim-race");
    const now = new Date();
    const [first, second] = await Promise.all([
      claimDueOutboxEvents({ limit: 10, leaseMs: 30_000, maxAttempts: 8, now, onlyIds: [id] }),
      claimDueOutboxEvents({ limit: 10, leaseMs: 30_000, maxAttempts: 8, now, onlyIds: [id] }),
    ]);
    const matching = [...first, ...second].filter((event) => event.id === id);
    expect(matching).toHaveLength(1);
    expect(matching[0].attemptCount).toBe(1);
    await expect(markOutboxEventPublished(matching[0], now)).resolves.toBe(true);
    expect((await readEvent(id)).published_at).not.toBeNull();
  });

  it("schedules transient retries with backoff, then dead-letters at the attempt limit", async () => {
    const id = await insertEvent("retry-limit");
    const now = new Date();
    const firstClaim = (await claimDueOutboxEvents({ limit: 10, leaseMs: 30_000, maxAttempts: 8, now, onlyIds: [id] }))
      .find((event) => event.id === id);
    expect(firstClaim).toBeDefined();

    await expect(markOutboxEventFailed(firstClaim!, {
      errorCode: "HTTP_503",
      retryable: true,
      maxAttempts: 2,
      now,
    })).resolves.toBe("retry_scheduled");
    const firstState = await readEvent(id);
    expect(firstState.attempt_count).toBe(1);
    expect(firstState.last_error).toBe("HTTP_503");
    expect(firstState.dead_lettered_at).toBeNull();
    expect(firstState.next_attempt_at.getTime()).toBeGreaterThan(now.getTime());

    // MySQL TIMESTAMP values have second precision in this schema. Put the
    // retry time a full second before the simulated claim clock, not 1 ms
    // before it, so the due check is deterministic across SQL modes/timezones.
    const dueAgain = new Date(now.getTime() + 60_000);
    await getTestPool().execute(
      "UPDATE outbox_events SET next_attempt_at = DATE_SUB(?, INTERVAL 1 SECOND), locked_until = NULL WHERE id = ?",
      [dueAgain, id],
    );
    const dueState = await readEvent(id);
    expect(dueState.attempt_count).toBe(1);
    expect(dueState.next_attempt_at.getTime()).toBeLessThanOrEqual(dueAgain.getTime());

    const secondClaim = (await claimDueOutboxEvents({
      limit: 10,
      leaseMs: 30_000,
      maxAttempts: 2,
      now: dueAgain,
      onlyIds: [id],
    })).find((event) => event.id === id);
    expect(secondClaim?.attemptCount).toBe(2);

    await expect(markOutboxEventFailed(secondClaim!, {
      errorCode: "HTTP_503",
      retryable: true,
      maxAttempts: 2,
      now: dueAgain,
    })).resolves.toBe("dead_lettered");
    const finalState = await readEvent(id);
    expect(finalState.dead_lettered_at).not.toBeNull();
    expect(finalState.lease_token).toBeNull();
    expect(finalState.last_error).toBe("HTTP_503");

    const later = new Date(dueAgain.getTime() + 60_000);
    const claimsAfterDeadLetter = await claimDueOutboxEvents({ limit: 10, leaseMs: 30_000, maxAttempts: 8, now: later, onlyIds: [id] });
    expect(claimsAfterDeadLetter.some((event) => event.id === id)).toBe(false);
  });

  it("prevents an expired worker lease from updating a newer claim", async () => {
    const id = await insertEvent("lease-replacement");
    const start = new Date();
    const oldClaim = (await claimDueOutboxEvents({ limit: 10, leaseMs: 1_000, maxAttempts: 2, now: start, onlyIds: [id] }))
      .find((event) => event.id === id);
    expect(oldClaim).toBeDefined();

    const reclaimAt = new Date(start.getTime() + 2_000);
    await getTestPool().execute(
      "UPDATE outbox_events SET locked_until = DATE_SUB(?, INTERVAL 1 SECOND) WHERE id = ?",
      [reclaimAt, id],
    );
    const newClaim = (await claimDueOutboxEvents({
      limit: 10,
      leaseMs: 30_000,
      maxAttempts: 2,
      now: reclaimAt,
      onlyIds: [id],
    })).find((event) => event.id === id);
    expect(newClaim).toBeDefined();
    expect(newClaim?.leaseToken).not.toBe(oldClaim?.leaseToken);

    await expect(markOutboxEventPublished(oldClaim!, reclaimAt)).resolves.toBe(false);
    // The old lease token can no longer mutate state, even before a newer
    // worker claims it; use a later, still-valid lease for the actual publish.
    const validPublishTime = new Date(reclaimAt.getTime() + 1_000);
    await expect(markOutboxEventPublished(newClaim!, validPublishTime)).resolves.toBe(true);
  });

  it("dead-letters a worker crash after the final permitted lease expires", async () => {
    const id = await insertEvent("crashed-final-attempt");
    const start = new Date();
    const finalAttempt = (await claimDueOutboxEvents({
      limit: 10,
      leaseMs: 1_000,
      maxAttempts: 1,
      now: start,
      onlyIds: [id],
    })).find((event) => event.id === id);
    expect(finalAttempt?.attemptCount).toBe(1);

    const afterLease = new Date(start.getTime() + 2_000);
    await getTestPool().execute(
      "UPDATE outbox_events SET locked_until = DATE_SUB(?, INTERVAL 1 SECOND) WHERE id = ?",
      [afterLease, id],
    );
    const retry = await claimDueOutboxEvents({
      limit: 10,
      leaseMs: 30_000,
      maxAttempts: 1,
      now: afterLease,
      onlyIds: [id],
    });
    expect(retry.some((event) => event.id === id)).toBe(false);
    const state = await readEvent(id);
    expect(state.dead_lettered_at).not.toBeNull();
    expect(state.last_error).toBe("MAX_ATTEMPTS_EXHAUSTED");
  });

  it("requeues a dead-letter event and appends an immutable administrator action", async () => {
    const id = await insertEvent("manual-recovery");
    const now = new Date();
    const claimed = (await claimDueOutboxEvents({
      limit: 10,
      leaseMs: 30_000,
      maxAttempts: 1,
      now,
      onlyIds: [id],
    })).find((event) => event.id === id);
    expect(claimed).toBeDefined();

    await expect(markOutboxEventFailed(claimed!, {
      errorCode: "HTTP_503",
      retryable: true,
      maxAttempts: 1,
      now,
    })).resolves.toBe("dead_lettered");

    const reason = "Receiver was restored and verified for replay";
    await expect(requeueDeadLetterOutboxEvent(id, actorUserId, reason, new Date(now.getTime() + 1_000)))
      .resolves.toMatchObject({
        eventId: id,
        requeued: true,
        previousAttemptCount: 1,
        previousLastError: "HTTP_503",
      });

    const recovered = await readEvent(id);
    expect(recovered.dead_lettered_at).toBeNull();
    expect(recovered.attempt_count).toBe(0);
    expect(recovered.last_error).toBeNull();
    expect(recovered.lease_token).toBeNull();

    const [actions] = await getTestPool().query<(RowDataPacket & {
      action: string;
      actor_user_id: number;
      reason: string;
      previous_attempt_count: number;
      previous_last_error: string | null;
    })[]>(
      "SELECT action, actor_user_id, reason, previous_attempt_count, previous_last_error FROM outbox_delivery_actions WHERE outbox_event_id = ?",
      [id],
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      action: "REQUEUED",
      actor_user_id: actorUserId,
      reason,
      previous_attempt_count: 1,
      previous_last_error: "HTTP_503",
    });

    await expect(requeueDeadLetterOutboxEvent(id, actorUserId, reason))
      .rejects.toThrow("Only dead-lettered unpublished events can be requeued");
    const [actionCount] = await getTestPool().query<(RowDataPacket & { total: number })[]>(
      "SELECT COUNT(*) AS total FROM outbox_delivery_actions WHERE outbox_event_id = ?",
      [id],
    );
    expect(Number(actionCount[0].total)).toBe(1);
  });

  it("dead-letters permanent delivery errors immediately", async () => {
    const id = await insertEvent("permanent-failure");
    const now = new Date();
    const claimed = (await claimDueOutboxEvents({ limit: 10, leaseMs: 30_000, maxAttempts: 8, now, onlyIds: [id] }))
      .find((event) => event.id === id);
    expect(claimed).toBeDefined();

    await expect(markOutboxEventFailed(claimed!, {
      errorCode: "HTTP_400",
      retryable: false,
      maxAttempts: 8,
      now,
    })).resolves.toBe("dead_lettered");
    expect((await readEvent(id)).dead_lettered_at).not.toBeNull();
  });
});
