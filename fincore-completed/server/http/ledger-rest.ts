import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { LedgerError } from "../ledger";
import { persistentLedger } from "../persistent-ledger";
import { sdk } from "../_core/sdk";
import { paymentOperations } from "../payment-operations";
import { paymentService } from "../payment-service";

export const ledgerRestRouter = Router();

const transferSchema = z.object({
  sourceWalletId: z.string().min(1).max(64),
  destinationWalletId: z.string().min(1).max(64),
  // Preserve exact decimal semantics across JSON; do not accept IEEE-754 numbers.
  amount: z.string().trim().min(1).max(32),
  reason: z.string().max(255).optional(),
});
const holdSchema = z.object({
  // Preserve exact decimal semantics across JSON; do not accept IEEE-754 numbers.
  amount: z.string().trim().min(1).max(32),
  reason: z.string().max(255).optional(),
});
const reversalSchema = z.object({
  reason: z.string().trim().min(1).max(255),
});
const disputeReviewSchema = z.object({
  status: z.enum(["UNDER_REVIEW", "RESOLVED", "REJECTED"]),
  note: z.string().trim().min(1).max(1000),
}).strict();
const settlementBatchSchema = z.object({
  sourceFileName: z.string().trim().max(255).optional(),
  records: z.array(z.object({
    externalReference: z.string().trim().min(1).max(128),
    recordType: z.enum(["PAYMENT", "REFUND"]),
    amount: z.string().trim().min(1).max(32),
    currency: z.string().trim().length(3),
    status: z.enum(["SETTLED", "FAILED"]),
  }).strict()).min(1).max(2000),
}).strict();
const sandboxEventSchema = z.object({
  type: z.enum(["payment.succeeded", "payment.failed"]),
}).strict();
const riskReviewSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  note: z.string().trim().min(1).max(500),
}).strict();

function respondWithError(response: Response, error: unknown): void {
  if (error instanceof LedgerError) {
    const status = error.code === "NOT_FOUND" ? 404
      : error.code === "VALIDATION" ? 400
        : error.code === "INSUFFICIENT_FUNDS" || error.code === "CONFLICT" || error.code === "INVALID_STATE" ? 409
          : 400;
    response.status(status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if (error instanceof z.ZodError) {
    response.status(400).json({ error: { code: "VALIDATION", message: "Request validation failed", details: error.issues } });
    return;
  }
  response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "The request could not be completed" } });
}

function endpoint(
  handler: (request: Request, response: Response) => Promise<unknown>,
  status = 200,
): RequestHandler {
  return (request, response) => {
    void handler(request, response)
      .then((data) => response.status(status).json({ data }))
      .catch((error: unknown) => respondWithError(response, error));
  };
}

// Reuse the canonical signed session validation and administrator role stored in the users table.
ledgerRestRouter.use((request, response, next) => {
  void sdk.authenticateRequest(request)
    .then((user) => {
      if (user.role !== "admin") {
        response.status(403).json({ error: { code: "FORBIDDEN", message: "Administrator access is required" } });
        return;
      }
      response.locals.authenticatedUser = user;
      next();
    })
    .catch(() => {
      response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "A valid FinCore session is required" } });
    });
});

ledgerRestRouter.get("/ledger/wallets/:walletId/balance", endpoint(async (request) =>
  persistentLedger.getWalletBalance(request.params.walletId),
));

ledgerRestRouter.get("/ledger/wallets/:walletId/statement", endpoint(async (request) =>
  persistentLedger.getStatement(request.params.walletId),
));

ledgerRestRouter.get("/ledger/transfers", endpoint(async () =>
  persistentLedger.listTransfers(),
));

ledgerRestRouter.get("/ledger/transfers/:id", endpoint(async (request) =>
  persistentLedger.getTransfer(request.params.id),
));

ledgerRestRouter.post("/ledger/transfers", endpoint(async (request, response) => {
  const body = transferSchema.parse(request.body);
  const idempotencyKey = request.header("Idempotency-Key");
  if (!idempotencyKey) throw new LedgerError("VALIDATION", "Idempotency-Key header is required");
  const user = response.locals.authenticatedUser as { id: number | string };
  return persistentLedger.createTransfer({
    ...body,
    principalId: String(user.id),
    idempotencyKey,
  });
}, 201));

ledgerRestRouter.post("/ledger/transfers/:id/reversals", endpoint(async (request) => {
  const body = reversalSchema.parse(request.body);
  return persistentLedger.reverseTransfer(request.params.id, body.reason);
}, 201));

ledgerRestRouter.get("/ledger/holds", endpoint(async () =>
  persistentLedger.listHolds(),
));

ledgerRestRouter.post("/ledger/wallets/:walletId/holds", endpoint(async (request) => {
  const body = holdSchema.parse(request.body);
  return persistentLedger.createHold(request.params.walletId, body.amount, body.reason);
}, 201));

ledgerRestRouter.delete("/ledger/holds/:id", endpoint(async (request) =>
  persistentLedger.releaseHold(request.params.id),
));

ledgerRestRouter.get("/risk/assessments", endpoint(async () =>
  persistentLedger.listRiskAssessments(100),
));

ledgerRestRouter.post("/ledger/transfers/:id/risk-assessments", endpoint(async (request) => {
  const idempotencyKey = request.header("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 255) {
    throw new LedgerError("VALIDATION", "A valid Idempotency-Key header is required");
  }
  return persistentLedger.assessTransferRisk(request.params.id, idempotencyKey);
}));

ledgerRestRouter.post("/risk/assessments/:id/review", endpoint(async (request, response) => {
  const body = riskReviewSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return persistentLedger.reviewRiskAssessment(
    request.params.id,
    Number(user.id),
    body.decision,
    body.note,
  );
}));

ledgerRestRouter.get("/operations/payment-intents", endpoint(async () =>
  paymentService.listPaymentIntentsAdmin(100),
));

ledgerRestRouter.get("/operations/refunds", endpoint(async () =>
  paymentOperations.listRefunds(),
));

ledgerRestRouter.get("/operations/disputes", endpoint(async () =>
  paymentOperations.listDisputes(),
));

ledgerRestRouter.get("/operations/disputes/:id/events", endpoint(async (request) =>
  paymentOperations.listDisputeEvents(request.params.id),
));

ledgerRestRouter.post("/operations/disputes/:id/review", endpoint(async (request, response) => {
  const body = disputeReviewSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.reviewDispute(Number(user.id), request.params.id, body.status, body.note);
}));

ledgerRestRouter.post("/operations/reconciliation", endpoint(async (request, response) => {
  const body = settlementBatchSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.reconcileSandboxBatch(Number(user.id), body);
}, 201));

ledgerRestRouter.get("/operations/reconciliation", endpoint(async () =>
  paymentOperations.listReconciliationRuns(),
));

ledgerRestRouter.get("/operations/reconciliation/:id", endpoint(async (request) =>
  paymentOperations.getReconciliationRun(request.params.id),
));

ledgerRestRouter.post("/operations/sandbox/payments/:reference/events", endpoint(async (request, response) => {
  const body = sandboxEventSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.simulateSandboxPaymentEvent(Number(user.id), request.params.reference, body.type);
}, 202));

ledgerRestRouter.get("/operations/outbox/deliveries", endpoint(async () =>
  paymentOperations.listOutboxDeliveries(100),
));

ledgerRestRouter.get("/operations/outbox/webhook-deliveries", endpoint(async () =>
  paymentOperations.listOutboundWebhookDeliveries(100),
));

ledgerRestRouter.post("/operations/outbox/webhook-deliveries/:id/retry", endpoint(async (request, response) => {
  const body = z.object({ note: z.string().trim().min(1).max(1000) }).strict().parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.retryOutboundWebhookDeadLetter(Number(user.id), request.params.id, body.note);
}));

ledgerRestRouter.get("/operations/audit", endpoint(async () =>
  paymentOperations.listAuditEvents(100),
));

ledgerRestRouter.post("/operations/outbox/deliveries/:id/retry", endpoint(async (request, response) => {
  const body = z.object({ note: z.string().trim().min(1).max(1000) }).strict().parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.retryDeadLetter(Number(user.id), request.params.id, body.note);
}));

ledgerRestRouter.get("/operations/snapshot", endpoint(async () =>
  persistentLedger.getOperationsSnapshot(),
));
