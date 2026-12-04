import { createHmac } from "node:crypto";
import {
  claimDueOutboxEvents,
  markOutboxEventFailed,
  markOutboxEventPublished,
  type ClaimedOutboxEvent,
} from "../outbox-storage";

export type OutboxDispatcherConfig = {
  targetUrl: string;
  signingSecret: string;
  pollIntervalMs: number;
  batchSize: number;
  maxAttempts: number;
  leaseMs: number;
  requestTimeoutMs: number;
};

export type OutboxDeliveryResult =
  | "published"
  | "retry_scheduled"
  | "dead_lettered"
  | "lease_lost";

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
 * The target is an operator-controlled environment value, never an event field.
 * Production dispatch requires HTTPS. Local HTTP is permitted only for loopback
 * development/test receivers, which prevents accidental cleartext production
 * delivery and avoids turning the worker into a user-controlled SSRF proxy.
 */
export function loadOutboxDispatcherConfig(env: Environment = process.env): OutboxDispatcherConfig | null {
  if (env.FINCORE_OUTBOX_ENABLED !== "true") return null;

  const targetRaw = env.FINCORE_OUTBOX_WEBHOOK_URL?.trim();
  const signingSecret = env.FINCORE_OUTBOX_SIGNING_SECRET ?? "";
  if (!targetRaw) throw new Error("FINCORE_OUTBOX_WEBHOOK_URL is required when the outbox dispatcher is enabled");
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
  const localHttpAllowed = !production
    && target.protocol === "http:"
    && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(target.hostname);
  if (target.protocol !== "https:" && !localHttpAllowed) {
    throw new Error("Outbox webhook target must use HTTPS (HTTP is allowed only for loopback development/test)");
  }

  const pollIntervalMs = readInteger(env, "FINCORE_OUTBOX_POLL_INTERVAL_MS", 5_000, 500, 60_000);
  const batchSize = readInteger(env, "FINCORE_OUTBOX_BATCH_SIZE", 20, 1, 100);
  const maxAttempts = readInteger(env, "FINCORE_OUTBOX_MAX_ATTEMPTS", 8, 1, 20);
  const leaseMs = readInteger(env, "FINCORE_OUTBOX_LEASE_MS", 60_000, 1_000, 300_000);
  const requestTimeoutMs = readInteger(env, "FINCORE_OUTBOX_REQUEST_TIMEOUT_MS", 10_000, 1_000, 60_000);
  // Batches are delivered with a concurrency cap of five. Require enough lease
  // time for every bounded wave plus state persistence, otherwise a second
  // worker could reclaim an event while the first request is still in flight.
  const requiredLeaseMs = Math.ceil(batchSize / 5) * requestTimeoutMs + 5_000;
  if (leaseMs < requiredLeaseMs) {
    throw new Error("FINCORE_OUTBOX_LEASE_MS must cover the configured batch processing window");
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

/** Signature input is timestamp + event ID + event type + exact raw payload. */
export function signOutboxEvent(
  event: Pick<ClaimedOutboxEvent, "id" | "type" | "payload">,
  signingSecret: string,
  timestampSeconds: number,
): string {
  const signedContent = `${timestampSeconds}.${event.id}.${event.type}.${event.payload}`;
  const digest = createHmac("sha256", signingSecret).update(signedContent, "utf8").digest("hex");
  return `t=${timestampSeconds},v1=${digest}`;
}

function failureCodeFor(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "AbortError" || name === "TimeoutError") return "DELIVERY_TIMEOUT";
  return "NETWORK_ERROR";
}

export async function deliverClaimedOutboxEvent(
  event: ClaimedOutboxEvent,
  config: OutboxDispatcherConfig,
  fetcher: typeof fetch = fetch,
  now = new Date(),
): Promise<OutboxDeliveryResult> {
  const timestampSeconds = Math.floor(now.getTime() / 1_000);
  const signature = signOutboxEvent(event, config.signingSecret, timestampSeconds);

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
        "X-FinCore-Event-Id": String(event.id),
        "X-FinCore-Event-Type": event.type,
        "X-FinCore-Timestamp": String(timestampSeconds),
        "X-FinCore-Signature": signature,
        "X-FinCore-Delivery-Attempt": String(event.attemptCount),
      },
      body: event.payload,
    });
  } catch (error) {
    return markOutboxEventFailed(event, {
      errorCode: failureCodeFor(error),
      retryable: true,
      maxAttempts: config.maxAttempts,
      now,
    });
  }

  try {
    if (response.ok) {
      const updated = await markOutboxEventPublished(event, now);
      return updated ? "published" : "lease_lost";
    }

    // Retry transient responses. Permanent 4xx and unexpected redirects go
    // directly to dead letter rather than retrying malformed/unauthorized events.
    const status = response.status;
    const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
    return await markOutboxEventFailed(event, {
      errorCode: `HTTP_${status}`,
      retryable,
      maxAttempts: config.maxAttempts,
      now,
    });
  } finally {
    // Do not retain remote response bodies in memory or hold a connection open.
    try {
      await response.body?.cancel();
    } catch {
      // Delivery state is already decided; body cleanup is best-effort.
    }
  }
}

/**
 * Opt-in worker loop. It is disabled unless FINCORE_OUTBOX_ENABLED=true.
 * Each batch is delivered in bounded waves of up to five concurrent requests;
 * database leases allow multiple app instances to claim separate rows safely.
 */
export function startOutboxDispatcher(env: Environment = process.env): () => void {
  const config = loadOutboxDispatcherConfig(env);
  if (!config) return () => undefined;

  let stopped = false;
  let cycleActive = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const scheduleNext = () => {
    if (stopped) return;
    timer = setTimeout(() => { void runCycle(); }, config.pollIntervalMs);
    timer.unref?.();
  };

  const runCycle = async () => {
    if (stopped || cycleActive) return;
    cycleActive = true;
    try {
      const events = await claimDueOutboxEvents({
        limit: config.batchSize,
        leaseMs: config.leaseMs,
        maxAttempts: config.maxAttempts,
      });
      const concurrency = 5;
      for (let offset = 0; offset < events.length; offset += concurrency) {
        const wave = events.slice(offset, offset + concurrency);
        await Promise.all(wave.map(async (event) => {
          try {
            const result = await deliverClaimedOutboxEvent(event, config);
            if (result === "dead_lettered") {
              console.warn("[Outbox] Event moved to dead letter", { eventId: event.id, errorCode: "DELIVERY_FAILED" });
            }
          } catch {
            // A failed DB state update leaves the lease to expire. Another worker
            // can then safely retry; receiver-side event-ID deduplication is needed.
            console.error("[Outbox] Delivery state update failed", { eventId: event.id });
          }
        }));
      }
    } catch {
      // Never log secrets, payloads, target URLs, or raw remote/database errors.
      console.error("[Outbox] Dispatcher cycle failed");
    } finally {
      cycleActive = false;
      scheduleNext();
    }
  };

  void runCycle();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
