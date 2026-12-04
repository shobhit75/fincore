import { createServer, type Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signSandboxWebhook } from "../sandbox-provider";

vi.mock("../payment-service", () => ({
  paymentService: { processSandboxWebhook: vi.fn() },
}));
import { paymentService } from "../payment-service";
import { sandboxWebhookRouter } from "./sandbox-webhook";

describe("sandbox webhook HTTP endpoint", () => {
  let server: Server;
  let baseUrl: string;
  const secret = "test-sandbox-webhook-secret-that-is-long-enough-32";
  const originalSecret = process.env.SANDBOX_WEBHOOK_SECRET;

  beforeAll(async () => {
    process.env.SANDBOX_WEBHOOK_SECRET = secret;
    const app = express();
    app.use("/api/v1/webhooks/sandbox", sandboxWebhookRouter);
    app.use(express.json());
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a TCP port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(paymentService.processSandboxWebhook).mockResolvedValue({
      eventId: "evt_1", duplicate: false, processingStatus: "PROCESSED", paymentStatus: "SUCCEEDED",
    } as never);
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (originalSecret === undefined) delete process.env.SANDBOX_WEBHOOK_SECRET;
    else process.env.SANDBOX_WEBHOOK_SECRET = originalSecret;
  });

  it("verifies the raw body and forwards a parsed event only after signature validation", async () => {
    const body = Buffer.from(JSON.stringify({
      id: "evt_1",
      type: "payment.succeeded",
      data: { payment_id: "sbx_pay_1", payment_reference: "pay_test_1", amount: "10.00", currency: "INR" },
    }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await fetch(`${baseUrl}/api/v1/webhooks/sandbox`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sandbox-Timestamp": timestamp,
        "X-Sandbox-Signature": signSandboxWebhook(body, timestamp, secret),
      },
      body,
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ data: { eventId: "evt_1", processingStatus: "PROCESSED" } });
    expect(paymentService.processSandboxWebhook).toHaveBeenCalledWith(expect.objectContaining({
      id: "evt_1", type: "payment.succeeded",
    }), expect.any(Buffer));
  });

  it("rejects missing or invalid signatures before calling the payment service", async () => {
    const body = Buffer.from(JSON.stringify({
      id: "evt_2",
      type: "payment.succeeded",
      data: { payment_id: "sbx_pay_2", payment_reference: "pay_test_2", amount: "10.00", currency: "INR" },
    }));
    const response = await fetch(`${baseUrl}/api/v1/webhooks/sandbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Sandbox-Timestamp": String(Math.floor(Date.now() / 1000)) },
      body,
    });
    expect(response.status).toBe(401);
    expect(paymentService.processSandboxWebhook).not.toHaveBeenCalled();
  });

  it("rejects numeric money payloads even with a valid signature", async () => {
    const body = Buffer.from(JSON.stringify({
      id: "evt_3",
      type: "payment.succeeded",
      data: { payment_id: "sbx_pay_3", payment_reference: "pay_test_3", amount: 10, currency: "INR" },
    }));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const response = await fetch(`${baseUrl}/api/v1/webhooks/sandbox`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sandbox-Timestamp": timestamp,
        "X-Sandbox-Signature": signSandboxWebhook(body, timestamp, secret),
      },
      body,
    });
    expect(response.status).toBe(400);
    expect(paymentService.processSandboxWebhook).not.toHaveBeenCalled();
  });
});
