import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { claimMock, deliveredMock, failedMock } = vi.hoisted(() => ({
  claimMock: vi.fn(),
  deliveredMock: vi.fn(),
  failedMock: vi.fn(),
}));

vi.mock("./outbox-webhook-storage", () => ({
  claimDueOutboxWebhookDeliveries: claimMock,
  markOutboxWebhookDelivered: deliveredMock,
  markOutboxWebhookFailed: failedMock,
}));

import {
  deliverClaimedOutboxWebhookEvent,
  loadOutboxWebhookConfig,
  processOutboxWebhookDeliveryBatch,
  signOutboxWebhookEvent,
  type OutboxWebhookConfig,
} from "./outbox-webhook";

const secret = "phase11-test-webhook-signing-secret-at-least-32-bytes";
const event = {
  id: 42,
  outboxEventId: 9001,
  type: "transfer.completed",
  aggregateId: "trf_42",
  payload: '{"reference":"trf_42","status":"COMPLETED"}',
  attemptCount: 2,
  leaseToken: "lease-token-42",
};
const config: OutboxWebhookConfig = {
  targetUrl: "https://receiver.example.test/fincore/events",
  signingSecret: secret,
  pollIntervalMs: 5_000,
  batchSize: 20,
  maxAttempts: 4,
  leaseMs: 60_000,
  requestTimeoutMs: 10_000,
};

beforeEach(() => {
  vi.clearAllMocks();
  deliveredMock.mockResolvedValue(true);
  failedMock.mockResolvedValue("retry_scheduled");
});

describe("signed outbox webhook configuration", () => {
  it("is disabled by default", () => {
    expect(loadOutboxWebhookConfig({ NODE_ENV: "production" })).toBeNull();
  });

  it("requires a long signing secret and HTTPS in production", () => {
    expect(() => loadOutboxWebhookConfig({
      NODE_ENV: "production",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "https://receiver.example.test/events",
      FINCORE_OUTBOX_SIGNING_SECRET: "too-short",
    })).toThrow("at least 32 UTF-8 bytes");

    expect(() => loadOutboxWebhookConfig({
      NODE_ENV: "production",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "http://receiver.example.test/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
    })).toThrow("must use HTTPS");
  });

  it("rejects credentials, query parameters and fragments in the configured target", () => {
    for (const target of [
      "https://user:pass@receiver.example.test/events",
      "https://receiver.example.test/events?tenant=one",
      "https://receiver.example.test/events#fragment",
    ]) {
      expect(() => loadOutboxWebhookConfig({
        NODE_ENV: "production",
        FINCORE_OUTBOX_ENABLED: "true",
        FINCORE_OUTBOX_WEBHOOK_URL: target,
        FINCORE_OUTBOX_SIGNING_SECRET: secret,
      })).toThrow("must not contain credentials, query parameters or fragments");
    }
  });

  it("allows HTTP only for loopback in development and validates bounded settings", () => {
    expect(loadOutboxWebhookConfig({
      NODE_ENV: "test",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "http://127.0.0.1:9123/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
    })).toMatchObject({ targetUrl: "http://127.0.0.1:9123/events" });

    expect(() => loadOutboxWebhookConfig({
      NODE_ENV: "test",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "http://10.0.0.5/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
    })).toThrow("must use HTTPS");

    expect(() => loadOutboxWebhookConfig({
      NODE_ENV: "production",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "https://receiver.example.test/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
      FINCORE_OUTBOX_BATCH_SIZE: "101",
    })).toThrow("must be between 1 and 100");
  });

  it("requires the lease to cover all bounded request waves", () => {
    expect(() => loadOutboxWebhookConfig({
      NODE_ENV: "production",
      FINCORE_OUTBOX_ENABLED: "true",
      FINCORE_OUTBOX_WEBHOOK_URL: "https://receiver.example.test/events",
      FINCORE_OUTBOX_SIGNING_SECRET: secret,
      FINCORE_OUTBOX_BATCH_SIZE: "20",
      FINCORE_OUTBOX_REQUEST_TIMEOUT_MS: "10000",
      FINCORE_OUTBOX_LEASE_MS: "30000",
    })).toThrow("must cover the configured webhook batch processing window");
  });
});

describe("signed outbox webhook delivery", () => {
  it("signs timestamp, event ID, event type and exact raw payload", () => {
    const timestamp = 1_796_400_000;
    const digest = createHmac("sha256", secret)
      .update(`${timestamp}.${event.outboxEventId}.${event.type}.${event.payload}`, "utf8")
      .digest("hex");
    expect(signOutboxWebhookEvent(event, secret, timestamp)).toBe(`t=${timestamp},v1=${digest}`);
  });

  it("sends stable identity headers and marks a 2xx response delivered", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 202 })) as unknown as typeof fetch;
    const now = new Date("2026-12-04T10:00:00.000Z");

    await expect(deliverClaimedOutboxWebhookEvent(event, config, fetcher, now)).resolves.toBe("delivered");
    expect(deliveredMock).toHaveBeenCalledWith(event, now);
    const [url, init] = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(config.targetUrl);
    expect(init).toMatchObject({
      method: "POST",
      redirect: "manual",
      cache: "no-store",
      body: event.payload,
      headers: {
        "X-FinCore-Event-Id": "9001",
        "X-FinCore-Event-Type": "transfer.completed",
        "X-FinCore-Timestamp": String(Math.floor(now.getTime() / 1_000)),
        "X-FinCore-Delivery-Attempt": "2",
      },
    });
    expect(init.headers["X-FinCore-Signature"]).toContain("v1=");
  });

  it("retries transient HTTP status codes without retaining the response body", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("private receiver details", { status: 503 })) as unknown as typeof fetch;
    await expect(deliverClaimedOutboxWebhookEvent(event, config, fetcher)).resolves.toBe("retry_scheduled");
    expect(failedMock).toHaveBeenCalledWith(event, expect.objectContaining({
      errorCode: "HTTP_503",
      retryable: true,
      maxAttempts: config.maxAttempts,
      now: expect.any(Date),
    }));
  });

  it("dead-letters permanent failures and redirects rather than following them", async () => {
    failedMock.mockResolvedValue("dead_lettered");
    const fetcher = vi.fn().mockResolvedValue(new Response("do not persist", {
      status: 302,
      headers: { Location: "https://other.example.test/redirect" },
    })) as unknown as typeof fetch;

    await expect(deliverClaimedOutboxWebhookEvent(event, config, fetcher)).resolves.toBe("dead_lettered");
    expect(failedMock).toHaveBeenCalledWith(event, expect.objectContaining({
      errorCode: "HTTP_302",
      retryable: false,
    }));
    expect((fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("records network errors as retryable without persisting the thrown message", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("sensitive internal network details")) as unknown as typeof fetch;
    await expect(deliverClaimedOutboxWebhookEvent(event, config, fetcher)).resolves.toBe("retry_scheduled");
    expect(failedMock).toHaveBeenCalledWith(event, expect.objectContaining({
      errorCode: "NETWORK_ERROR",
      retryable: true,
    }));
    expect(JSON.stringify(failedMock.mock.calls)).not.toContain("sensitive internal network details");
  });

  it("does not claim delivery when a newer worker replaced the lease", async () => {
    deliveredMock.mockResolvedValue(false);
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 })) as unknown as typeof fetch;
    await expect(deliverClaimedOutboxWebhookEvent(event, config, fetcher)).resolves.toBe("lease_lost");
  });

  it("processes claims in bounded batches and reports durable outcomes", async () => {
    const events = [event, { ...event, id: 43 }, { ...event, id: 44 }];
    claimMock.mockResolvedValue(events);
    deliveredMock.mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 })) as unknown as typeof fetch;
    try {
      const result = await processOutboxWebhookDeliveryBatch("fincore-worker-test", config);
      expect(result).toMatchObject({
        claimed: 3,
        delivered: 2,
        leaseLost: 1,
        workerId: "fincore-worker-test",
      });
      expect(claimMock).toHaveBeenCalledWith({
        limit: config.batchSize,
        leaseMs: config.leaseMs,
        maxAttempts: config.maxAttempts,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
