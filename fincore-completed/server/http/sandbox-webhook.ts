import { Router, type Request, type Response } from "express";
import express from "express";
import { z } from "zod";
import { LedgerError } from "../ledger";
import { paymentService, type SandboxWebhookEvent } from "../payment-service";
import { verifySandboxWebhookSignature } from "../sandbox-provider";

export const sandboxWebhookRouter = Router();

const webhookSchema = z.object({
  id: z.string().trim().min(1).max(128),
  type: z.enum(["payment.succeeded", "payment.failed"]),
  data: z.object({
    payment_id: z.string().trim().min(1).max(128),
    payment_reference: z.string().trim().min(1).max(96),
    amount: z.string().trim().regex(/^\d+(?:\.\d{1,4})?$/).max(32),
    currency: z.literal("INR"),
  }).strict(),
}).strict();

function sendError(response: Response, status: number, code: string, message: string) {
  response.status(status).json({ error: { code, message } });
}

// This router must be mounted before express.json() so signature verification
// operates on the exact bytes received over HTTP.
sandboxWebhookRouter.post(
  "/",
  express.raw({ type: "application/json", limit: "32kb" }),
  (request: Request, response: Response) => {
    if (!Buffer.isBuffer(request.body)) {
      sendError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "A JSON request body is required");
      return;
    }
    const secret = process.env.SANDBOX_WEBHOOK_SECRET;
    if (!secret || secret.length < 32) {
      sendError(response, 503, "WEBHOOK_NOT_CONFIGURED", "The sandbox webhook endpoint is not configured");
      return;
    }
    const validSignature = verifySandboxWebhookSignature({
      rawBody: request.body,
      timestamp: request.header("X-Sandbox-Timestamp"),
      signature: request.header("X-Sandbox-Signature"),
      secret,
    });
    if (!validSignature) {
      sendError(response, 401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature is invalid or expired");
      return;
    }

    let event: SandboxWebhookEvent;
    try {
      event = webhookSchema.parse(JSON.parse(request.body.toString("utf8"))) as SandboxWebhookEvent;
    } catch {
      sendError(response, 400, "INVALID_WEBHOOK_EVENT", "Webhook event payload is invalid");
      return;
    }

    void paymentService.processSandboxWebhook(event, request.body)
      .then((result) => response.status(202).json({ data: result }))
      .catch((error: unknown) => {
        if (error instanceof LedgerError && error.code === "CONFLICT") {
          sendError(response, 409, error.code, error.message);
          return;
        }
        sendError(response, 500, "WEBHOOK_PROCESSING_FAILED", "Webhook event could not be processed");
      });
  },
);
