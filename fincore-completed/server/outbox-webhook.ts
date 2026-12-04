import { createHmac } from "node:crypto";
import {
  claimDueOutboxWebhookDeliveries,
  markOutboxWebhookDelivered,
  markOutboxWebhookFailed,
  type ClaimedOutboxWebhookDelivery,
} from "./outbox-webhook-storage";

export type OutboxWebhookConfig = {
  targetUrl: string;
  signingSecret: string;
  pollIntervalMs: number;
  batchSize: number;
  maxAttempts: number;
  leaseMs: number;
  requestTimeoutMs: number;
};

type Environment = Record<string, string | undefined>;

function readInteger(
  env: Environment,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${key} must be an integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be between ${min} and ${max}`);
  }
  return value;
}

/**
 * Optional, operator-configured destination. The destination is never derived
 * from event data. Production requires HTTPS; loopback HTTP is test/dev only.
 */
export function loadOutboxWebhookConfig(env: Environment = process.env): OutboxWebhookConfig | null {
  if (env.FINCORE_OUTBOX_ENABLED !== "true") return null;

  const targetRaw = env.FINCORE_OUTBOX_WEBHOOK_URL?.trim();
  const signingSecret = env.FINCORE_OUTBOX_SIGNING_SECRET ?? "";
  if (!targetRaw) throw new Error("FINCORE_OUTBOX_WEBHOOK_URL is required when signed outbox delivery is enabled");
  if (Buffer.byteLength(signingSecret, "utf8") < 32) {
    throw new Error("FINCORE_OUTBOX_SIGNING_SECRET must contain at least 32 UTF-8 bytes");
  }

  let target: URL;
  try {
    target = new URL(targetRaw);
  } catch {
    throw new Error("FINCORE_OUTBOX_WEBHOOK_URL must be a valid absolute URL");
  }
  if (target.username || target.password || target.search || target.hash) {
    throw new Error("FINCORE_OUTBOX_WEBHOOK_URL must not contain credentials, query parameters or fragments");
  }

  const production = env.NODE_ENV === "production";
  const loopbackHttpAllowed = !production
    && target.protocol === "http:"
    && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname);
  if (target.protocol !== "https:" && !loopbackHttpAllowed) {
    throw new Error("FINCORE_OUTBOX_WEBHOOK_URL must use HTTPS (HTTP is allowed only for loopback development/test)");
  }

  const pollIntervalMs = readInteger(env, "FINCORE_OUTBOX_POLL_INTERVAL_MS", 5_000, 500, 60_000);
  const batchSize = readInteger(env, "FINCORE_OUTBOX_BATCH_SIZE", 20, 1, 100);
  const maxAttempts = readInteger(env, "FINCORE_OUTBOX_MAX_ATTEMPTS", 8, 1, 20);
  const leaseMs = readInteger(env, "FINCORE_OUTBOX_LEASE_MS", 60_000, 1_000, 300_000);
  const requestTimeoutMs = readInteger(env, "FINCORE_OUTBOX_REQUEST_TIMEOUT_MS", 10_000, 1_000, 60_000);
  const requiredLeaseMs = Math.ceil(batchSize / 5) * requestTimeoutMs + 5_000;
  if (leaseMs < requiredLeaseMs) {
    throw new Error("FINCORE_OUTBOX_LEASE_MS must cover the configured webhook batch processing window");
  }

  return {
    targetUrl: target.toString(),
    signingSecret,
    pollIntervalMs,
    batchSize,
    maxAttempts,
    leaseMs,
    requestTimeoutMs,
  };
}

/** Signature covers the timestamp, stable event ID/type and exact persisted payload bytes. */
export function signOutboxWebhookEvent(
  event: Pick<ClaimedOutboxWebhookDelivery, "outboxEventId" | "type" | "payload">,
  signingSecret: string,
  timestampSeconds: number,
): string {
  const signedContent = `${timestampSeconds}.${event.outboxEventId}.${event.type}.${event.payload}`;
  const digest = createHmac("sha256", signingSecret).update(signedContent, "utf8").digest("hex");
  return `t=${timestampSeconds},v1=${digest}`;
}

function failureCodeFor(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  return name === "AbortError" || name === "TimeoutError" ? "DELIVERY_TIMEOUT" : "NETWORK_ERROR";
}

export type OutboxWebhookDeliveryResult =
  | "delivered"
  | "retry_scheduled"
  | "dead_lettered"
  | "lease_lost";

export async function deliverClaimedOutboxWebhookEvent(
  delivery: ClaimedOutboxWebhookDelivery,
  config: OutboxWebhookConfig,
  fetcher: typeof fetch = fetch,
  now = new Date(),
): Promise<OutboxWebhookDeliveryResult> {
  const timestampSeconds = Math.floor(now.getTime() / 1_000);
  const signature = signOutboxWebhookEvent(delivery, config.signingSecret, timestampSeconds);
  let response: Response;
  try {
    response = await fetcher(config.targetUrl, {
      method: "POST",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(config.requestTimeoutMs),
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-FinCore-Event-Id": String(delivery.outboxEventId),
        "X-FinCore-Event-Type": delivery.type,
        "X-FinCore-Timestamp": String(timestampSeconds),
        "X-FinCore-Signature": signature,
        "X-FinCore-Delivery-Attempt": String(delivery.attemptCount),
      },
      body: delivery.payload,
    });
  } catch (error) {
    return markOutboxWebhookFailed(delivery, {
      errorCode: failureCodeFor(error),
      retryable: true,
      maxAttempts: config.maxAttempts,
      now,
    });
  }

  try {
    if (response.ok) {
      const updated = await markOutboxWebhookDelivered(delivery, now);
      return updated ? "delivered" : "lease_lost";
    }
    const status = response.status;
    const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
    return await markOutboxWebhookFailed(delivery, {
      errorCode: `HTTP_${status}`,
      retryable,
      maxAttempts: config.maxAttempts,
      now,
    });
  } finally {
    // Never retain arbitrary remote response bodies.
    try {
      await response.body?.cancel();
    } catch {
      // State has already been recorded; cleanup is best-effort.
    }
  }
}

/** Invoked by the existing FinCore worker loop; no second dispatcher process is created. */
export async function processOutboxWebhookDeliveryBatch(
  workerId: string,
  config: OutboxWebhookConfig,
): Promise<{
  claimed: number;
  delivered: number;
  retryScheduled: number;
  deadLettered: number;
  leaseLost: number;
  workerId: string;
}> {
  // workerId is intentionally part of the result/trace context only. Each row
  // uses a cryptographically random lease token as the state-transition guard.
  const deliveries = await claimDueOutboxWebhookDeliveries({
    limit: config.batchSize,
    leaseMs: config.leaseMs,
    maxAttempts: config.maxAttempts,
  });
  const totals = { delivered: 0, retryScheduled: 0, deadLettered: 0, leaseLost: 0 };
  const concurrency = 5;
  for (let offset = 0; offset < deliveries.length; offset += concurrency) {
    const wave = deliveries.slice(offset, offset + concurrency);
    await Promise.all(wave.map(async (delivery) => {
      let result: OutboxWebhookDeliveryResult;
      try {
        result = await deliverClaimedOutboxWebhookEvent(delivery, config);
      } catch {
        // A failed DB update leaves the lease to expire and be reclaimed.
        totals.leaseLost += 1;
        return;
      }
      if (result === "delivered") totals.delivered += 1;
      else if (result === "retry_scheduled") totals.retryScheduled += 1;
      else if (result === "dead_lettered") totals.deadLettered += 1;
      else totals.leaseLost += 1;
    }));
  }
  return { claimed: deliveries.length, ...totals, workerId };
}
