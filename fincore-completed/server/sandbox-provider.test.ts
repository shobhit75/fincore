import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSandboxPaymentIntent, signSandboxWebhook, verifySandboxWebhookSignature } from "./sandbox-provider";

describe("sandbox payment provider", () => {
  const secret = "test-sandbox-webhook-secret-that-is-long-enough-32";
  const nowMs = Date.UTC(2026, 11, 4, 10, 0, 0);
  const timestamp = String(Math.floor(nowMs / 1000));
  const rawBody = Buffer.from(JSON.stringify({ id: "evt_test", type: "payment.succeeded" }));

  it("creates opaque simulator references without contacting a real provider", () => {
    const intent = createSandboxPaymentIntent();
    expect(intent.provider).toBe("sandbox");
    expect(intent.providerPaymentId).toMatch(/^sbx_[a-f0-9]{32}$/);
    expect(intent.checkoutReference).toBe(`sandbox://checkout/${intent.providerPaymentId}`);
  });

  it("accepts the valid timestamped HMAC over the exact raw bytes", () => {
    const signature = signSandboxWebhook(rawBody, timestamp, secret);
    expect(verifySandboxWebhookSignature({ rawBody, timestamp, signature, secret, nowMs })).toBe(true);
  });

  it("rejects a modified body, malformed signature, and a secret that is too short", () => {
    const signature = signSandboxWebhook(rawBody, timestamp, secret);
    expect(verifySandboxWebhookSignature({
      rawBody: Buffer.from(rawBody.toString("utf8") + " "),
      timestamp,
      signature,
      secret,
      nowMs,
    })).toBe(false);
    expect(verifySandboxWebhookSignature({ rawBody, timestamp, signature: "v1=not-a-signature", secret, nowMs })).toBe(false);
    expect(verifySandboxWebhookSignature({ rawBody, timestamp, signature, secret: "short", nowMs })).toBe(false);
  });

  it("rejects stale timestamps and signatures without a version prefix", () => {
    const staleTimestamp = String(Number(timestamp) - 301);
    const staleSignature = signSandboxWebhook(rawBody, staleTimestamp, secret);
    expect(verifySandboxWebhookSignature({
      rawBody, timestamp: staleTimestamp, signature: staleSignature, secret, nowMs,
    })).toBe(false);
    const direct = createHmac("sha256", secret).update(timestamp).update(".").update(rawBody).digest("hex");
    expect(verifySandboxWebhookSignature({ rawBody, timestamp, signature: direct, secret, nowMs })).toBe(false);
  });
});
