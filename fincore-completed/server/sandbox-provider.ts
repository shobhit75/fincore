import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const SANDBOX_PROVIDER = "sandbox" as const;
const MAX_WEBHOOK_SKEW_SECONDS = 300;

export type SandboxPaymentIntent = {
  provider: typeof SANDBOX_PROVIDER;
  providerPaymentId: string;
  checkoutReference: string;
};

/**
 * The sandbox adapter deliberately performs no network request and cannot
 * collect real money. Its checkout reference is a simulator handle for local
 * Postman/automated tests, not a browser checkout URL.
 */
export function createSandboxPaymentIntent(): SandboxPaymentIntent {
  const providerPaymentId = `sbx_${randomUUID().replaceAll("-", "")}`;
  return {
    provider: SANDBOX_PROVIDER,
    providerPaymentId,
    checkoutReference: `sandbox://checkout/${providerPaymentId}`,
  };
}

/**
 * Verify the exact raw request bytes using a timestamped HMAC-SHA256 scheme.
 * The timestamp is included in the signed message to constrain replay attacks.
 * Signature header format: v1=<64 lowercase hex characters>.
 */
export function verifySandboxWebhookSignature(input: {
  rawBody: Buffer;
  timestamp: string | undefined;
  signature: string | undefined;
  secret: string | undefined;
  nowMs?: number;
}): boolean {
  const { rawBody, timestamp, signature, secret } = input;
  if (!Buffer.isBuffer(rawBody) || !timestamp || !signature || !secret || secret.length < 32) return false;
  if (!/^\d{10}$/.test(timestamp)) return false;
  const timestampSeconds = Number(timestamp);
  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > MAX_WEBHOOK_SKEW_SECONDS) {
    return false;
  }
  const match = /^v1=([a-f0-9]{64})$/.exec(signature);
  if (!match) return false;
  const expected = createHmac("sha256", secret).update(timestamp).update(".").update(rawBody).digest();
  const supplied = Buffer.from(match[1], "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

/** Test/demo helper; callers must never expose the webhook secret to clients. */
export function signSandboxWebhook(rawBody: Buffer, timestamp: string, secret: string): string {
  return `v1=${createHmac("sha256", secret).update(timestamp).update(".").update(rawBody).digest("hex")}`;
}
