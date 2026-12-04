import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../outbox-storage", () => ({
  claimDueOutboxEvents: vi.fn(),
  markOutboxEventFailed: vi.fn(),
  markOutboxEventPublished: vi.fn(),
}));

import {
  markOutboxEventFailed,
  markOutboxEventPublished,
} from "../outbox-storage";
import {
  deliverClaimedOutboxEvent,
  loadOutboxDispatcherConfig,
  signOutboxEvent,
  type OutboxDispatcherConfig,
} from "./outbox-dispatcher";

const secret = "phase8-test-signing-secret-at-least-32-bytes";
const event = {
  id: 42,
  type: "transfer.completed",
  aggregateId: "trf_42",
  payload: '{"reference":"trf_42","status":"COMPLETED"}',
  attemptCount: 2,
  leaseToken: "lease-token-42",
};
const config: OutboxDispatcherConfig = {
  targetUrl: "https://webhook.example.test/events",
  signingSecret: secret,
  pollIntervalMs: 5_000,
  batchSize: 20,
  maxAttempts: 4,
  leaseMs: 30_000,
  requestTimeoutMs: 10_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(markOutboxEventPublished).mockResolvedValue(true);
  vi.mocked(markOutboxEventFailed).mockResolvedValue("retry_scheduled");
});

describe("outbox dispatcher configuration", () => {
  it("stays disabled unless explicitly enabled", () => {
    expect(loadOutboxDispatcherConfig({ NODE_ENV: "production" })).toBeNull();
  });

  it("requires a strong signing secret and HTTPS target in production", () => {
    expect(() => loadOutboxDispatcherConfig({
      NODE_ENV: "production",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "https://webhook.example.test/events",
      FINCORE_OUTBOX_SIGNING_SECRET: "too-short",
    })).toThrow("at least 32 UTF-8 bytes");

    expect(() => loadOutboxDispatcherConfig({
      NODE_ENV: "production",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "http://webhook.example.test/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
    })).toThrow("must use HTTPS");
  });

  it("requires the lease to cover every bounded delivery wave", () => {
    expect(() => loadOutboxDispatcherConfig({
      NODE_ENV: "production",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "https://webhook.example.test/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
      FINCORE_OUTBOX_BATCH_SIZE: "20",
      FINCORE_OUTBOX_REQUEST_TIMEOUT_MS: "10000",
      FINCORE_OUTBOX_LEASE_MS: "30000",
    })).toThrow("must cover the configured batch processing window");
  });

  it("allows loopback HTTP only outside production", () => {
    expect(loadOutboxDispatcherConfig({
      NODE_ENV: "test",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "http://127.0.0.1:9123/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
    })).toMatchObject({ targetUrl: "http://127.0.0.1:9123/events" });

    expect(() => loadOutboxDispatcherConfig({
      NODE_ENV: "test",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "http://10.0.0.5/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
    })).toThrow("must use HTTPS");
  });
});

describe("outbox webhook signature and delivery", () => {
  it("signs the timestamp, event ID, event type and exact payload", () => {
    const timestamp = 1_796_400_000;
    const expected = createHmac("sha256", secret)
      .update(`${timestamp}.${event.id}.${event.type}.${event.payload}`)
      .digest("hex");

    expect(signOutboxEvent(event, secret, timestamp)).toBe(`t=${timestamp},v1=${expected}`);
  });

  it("marks an HTTP 2xx response as published and sends stable event identity headers", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 202 })) as unknown as typeof fetch;
    const now = new Date("2026-12-04T10:00:00.000Z");

    await expect(deliverClaimedOutboxEvent(event, config, fetcher, now)).resolves.toBe("published");
    expect(markOutboxEventPublished).toHaveBeenCalledWith(event, now);
    const [url, init] = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(config.targetUrl);
    expect(init).toMatchObject({
      method: "POST",
      redirect: "manual",
      body: event.payload,
      headers: {
        "X-FinCore-Event-Id": "42",
        "X-FinCore-Event-Type": "transfer.completed",
        "X-FinCore-Delivery-Attempt": "2",
      },
    });
    expect(init.headers["X-FinCore-Signature"]).toContain("v1=");
  });

  it("retries transient HTTP responses without persisting remote response bodies", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("secret response text", { status: 503 })) as unknown as typeof fetch;

    await expect(deliverClaimedOutboxEvent(event, config, fetcher)).resolves.toBe("retry_scheduled");
    expect(markOutboxEventFailed).toHaveBeenCalledWith(event, {
      errorCode: "HTTP_503",
      retryable: true,
      maxAttempts: config.maxAttempts,
      now: expect.any(Date),
    });
  });

  it("moves permanent HTTP failures toward dead letter immediately", async () => {
    vi.mocked(markOutboxEventFailed).mockResolvedValue("dead_lettered");
    const fetcher = vi.fn().mockResolvedValue(new Response("do not persist me", { status: 400 })) as unknown as typeof fetch;

    await expect(deliverClaimedOutboxEvent(event, config, fetcher)).resolves.toBe("dead_lettered");
    expect(markOutboxEventFailed).toHaveBeenCalledWith(event, expect.objectContaining({
      errorCode: "HTTP_400",
      retryable: false,
    }));
  });

  it("records network failures as retryable without logging the thrown message", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("sensitive network details")) as unknown as typeof fetch;

    await expect(deliverClaimedOutboxEvent(event, config, fetcher)).resolves.toBe("retry_scheduled");
    expect(markOutboxEventFailed).toHaveBeenCalledWith(event, expect.objectContaining({
      errorCode: "NETWORK_ERROR",
      retryable: true,
    }));
  });

  it("does not claim publication when the lease was replaced before completion", async () => {
    vi.mocked(markOutboxEventPublished).mockResolvedValue(false);
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 })) as unknown as typeof fetch;

    await expect(deliverClaimedOutboxEvent(event, config, fetcher)).resolves.toBe("lease_lost");
  });
});
