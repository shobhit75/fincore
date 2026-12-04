import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { LedgerError } from "../ledger";
import { persistentLedger } from "../persistent-ledger";
import { sdk } from "../_core/sdk";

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

function respondWithError(response: Response, error: unknown): void {
  if (error instanceof LedgerError) {
    const status = error.code === "FORBIDDEN" ? 403
      : error.code === "NOT_FOUND" ? 404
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

ledgerRestRouter.get("/operations/snapshot", endpoint(async () =>
  persistentLedger.getOperationsSnapshot(),
));

const ownershipRecoveryIdSchema = z.string().regex(/^[1-9][0-9]*$/).transform(Number)
  .refine(Number.isSafeInteger, "Ownership recovery request ID must be a safe integer");

ledgerRestRouter.get("/ledger/wallet-ownership/recovery-requests", endpoint(async () =>
  persistentLedger.listWalletOwnershipRecoveryRequestsForAdmins(),
));

ledgerRestRouter.post("/ledger/wallet-ownership/recovery-requests", endpoint(async (request, response) => {
  const body = z.object({
    walletId: z.string().trim().min(1).max(64),
    targetUserId: z.number().int().positive(),
    reason: z.string().trim().min(3).max(255),
  }).parse(request.body);
  const admin = response.locals.authenticatedUser as { id: number };
  return persistentLedger.requestWalletOwnershipRecovery(admin.id, body.walletId, body.targetUserId, body.reason);
}, 201));

ledgerRestRouter.post("/ledger/wallet-ownership/recovery-requests/:requestId/approve", endpoint(async (request, response) => {
  const requestId = ownershipRecoveryIdSchema.parse(request.params.requestId);
  const admin = response.locals.authenticatedUser as { id: number };
  return persistentLedger.approveWalletOwnershipRecovery(admin.id, requestId);
}));

ledgerRestRouter.post("/ledger/wallet-ownership/recovery-requests/:requestId/reject", endpoint(async (request, response) => {
  const requestId = ownershipRecoveryIdSchema.parse(request.params.requestId);
  const body = z.object({ reason: z.string().trim().min(3).max(255) }).parse(request.body);
  const admin = response.locals.authenticatedUser as { id: number };
  return persistentLedger.rejectWalletOwnershipRecovery(admin.id, requestId, body.reason);
}));

ledgerRestRouter.get("/ledger/wallet-ownership/events", endpoint(async (request) => {
  const walletId = request.query.walletId === undefined
    ? undefined
    : z.string().trim().min(1).max(64).parse(request.query.walletId);
  const limit = request.query.limit === undefined
    ? undefined
    : z.coerce.number().int().min(1).max(200).parse(request.query.limit);
  return persistentLedger.listWalletOwnershipEventsForAdmins(walletId, limit);
}));

