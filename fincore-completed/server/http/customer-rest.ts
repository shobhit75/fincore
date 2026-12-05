import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { LedgerError } from "../ledger";
import { persistentLedger } from "../persistent-ledger";
import { sdk } from "../_core/sdk";
import { getSessionCookieOptions } from "../_core/cookies";
import { COOKIE_NAME } from "../../shared/const";
import { paymentService } from "../payment-service";
import { paymentOperations } from "../payment-operations";
import { getUserAccessRoles } from "../db";
import { isCustomerOnly } from "../access-control";

export const customerRestRouter = Router();

const walletIdSchema = z.string().trim().min(1).max(64);
const sessionIdSchema = z.string().uuid();
const paymentIntentSchema = z.object({
  amount: z.string().trim().min(1).max(32),
}).strict();
const refundSchema = z.object({
  amount: z.string().trim().min(1).max(32),
  reason: z.string().trim().min(1).max(255),
}).strict();
const disputeSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
const beneficiarySchema = z.object({
  walletId: walletIdSchema,
  alias: z.string().trim().min(1).max(80),
});
const transferSchema = z.object({
  sourceWalletId: walletIdSchema,
  destinationWalletId: walletIdSchema,
  // Financial amounts cross the JSON boundary as decimal strings, never IEEE-754 numbers.
  amount: z.string().trim().min(1).max(32),
  reason: z.string().max(255).optional(),
});

type CustomerPrincipal = {
  id: number;
  role: "user";
  name?: string | null;
  email?: string | null;
};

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
    response.status(400).json({
      error: {
        code: "VALIDATION",
        message: "Request validation failed",
        details: error.issues,
      },
    });
    return;
  }
  response.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "The request could not be completed",
    },
  });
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

// Authenticate using the canonical signed FinCore session. The principal ID is
// taken only from the database-backed user returned by sdk.authenticateRequest.
// Scope customer authentication to customer routes only. This router is
// mounted before the administrator router on /api/v1; a global .use() here
// would otherwise intercept and deny every /ledger and /risk request.
customerRestRouter.use("/customer", (request, response, next) => {
  void sdk.authenticateRequest(request)
    .then(async (user) => {
      if (user.isCron || user.role !== "user" || !Number.isSafeInteger(Number(user.id)) || Number(user.id) < 1) {
        response.status(403).json({
          error: { code: "FORBIDDEN", message: "Customer access is required" },
        });
        return;
      }
      const roles = await getUserAccessRoles(Number(user.id));
      if (!isCustomerOnly(roles)) {
        response.status(403).json({
          error: { code: "FORBIDDEN", message: "A customer-only role is required for customer wallet routes" },
        });
        return;
      }
      response.locals.authenticatedUser = user as CustomerPrincipal;
      next();
    })
    .catch(() => {
      response.status(401).json({
        error: { code: "UNAUTHENTICATED", message: "A valid FinCore session and customer role are required" },
      });
    });
});

customerRestRouter.get("/customer/me", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  // Expose only the fields needed by the portal; never expose openId or session claims.
  return {
    id: String(user.id),
    displayName: user.name?.trim() || user.email?.split("@")[0] || "Customer",
    email: user.email ?? null,
    role: "customer" as const,
  };
}));

// Revoke the exact persistent session before clearing the browser cookie.
customerRestRouter.post("/customer/logout", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const revoked = await sdk.revokeRequestSession(request, user.id);
  response.clearCookie(COOKIE_NAME, getSessionCookieOptions(request));
  return { signedOut: true, revoked };
}));

customerRestRouter.get("/customer/sessions", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return sdk.listRequestSessions(request, user.id);
}));

customerRestRouter.post("/customer/sessions/:sessionId/revoke", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const sessionId = sessionIdSchema.parse(request.params.sessionId);
  // The active caller session is protected; use /customer/logout for this session.
  const revoked = await sdk.revokeOtherRequestSession(request, user.id, sessionId);
  return { sessionId, revoked };
}));

customerRestRouter.post("/customer/sessions/revoke-others", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const revokedCount = await sdk.revokeAllOtherRequestSessions(request, user.id);
  return { revokedCount };
}));

customerRestRouter.post("/customer/payment-intents/:reference/refunds", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const body = refundSchema.parse(request.body);
  const idempotencyKey = request.header("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 255) {
    throw new LedgerError("VALIDATION", "A valid Idempotency-Key header is required");
  }
  const refund = await paymentOperations.createRefund(user.id, request.params.reference, body.amount, body.reason, idempotencyKey);
  const { id: _id, paymentIntentId: _paymentIntentId, userId: _userId, ledgerTransactionId: _ledgerTransactionId, ...customerView } = refund;
  return customerView;
}, 201));

customerRestRouter.post("/customer/payment-intents/:reference/disputes", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const body = disputeSchema.parse(request.body);
  const dispute = await paymentOperations.createDispute(user.id, request.params.reference, body.reason);
  const { id: _id, paymentIntentId: _paymentIntentId, userId: _userId, ...customerView } = dispute;
  return customerView;
}, 201));

customerRestRouter.get("/customer/disputes", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const disputes = await paymentOperations.listDisputes(user.id);
  return disputes.map(({ id: _id, paymentIntentId: _paymentIntentId, userId: _userId, ...item }) => item);
}));

customerRestRouter.get("/customer/refunds", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const refunds = await paymentOperations.listRefunds(user.id);
  return refunds.map(({ id: _id, paymentIntentId: _paymentIntentId, userId: _userId, ledgerTransactionId: _ledgerTransactionId, ...item }) => item);
}));

customerRestRouter.get("/customer/notifications", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return paymentOperations.listNotifications(user.id);
}));

customerRestRouter.post("/customer/notifications/:id/read", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return paymentOperations.markNotificationRead(user.id, request.params.id);
}));

customerRestRouter.get("/customer/wallets", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return persistentLedger.listWalletsForUser(user.id);
}));

customerRestRouter.get("/customer/wallets/:walletId/balance", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const walletId = walletIdSchema.parse(request.params.walletId);
  return persistentLedger.getWalletBalanceForUser(user.id, walletId);
}));

customerRestRouter.get("/customer/wallets/:walletId/statement", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const walletId = walletIdSchema.parse(request.params.walletId);
  return persistentLedger.getStatementForUser(user.id, walletId);
}));

customerRestRouter.get("/customer/wallets/:walletId/payment-intents", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const walletId = walletIdSchema.parse(request.params.walletId);
  const items = await paymentService.listPaymentIntents(user.id, walletId);
  // A customer may see their provider reference, but never the internal SQL ledger transaction ID.
  return items.map(({ id: _id, ledgerTransactionId: _ledgerTransactionId, ...item }) => item);
}));

customerRestRouter.post("/customer/wallets/:walletId/payment-intents", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const walletId = walletIdSchema.parse(request.params.walletId);
  const body = paymentIntentSchema.parse(request.body);
  const idempotencyKey = request.header("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 255) {
    throw new LedgerError("VALIDATION", "A valid Idempotency-Key header is required");
  }
  const created = await paymentService.createPaymentIntent(user.id, walletId, body.amount, idempotencyKey);
  const { id: _id, ledgerTransactionId: _ledgerTransactionId, ...customerView } = created;
  return customerView;
}, 201));

customerRestRouter.get("/customer/transfers", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return persistentLedger.listTransfersForUser(user.id);
}));

customerRestRouter.get("/customer/wallet-ownership/recovery-requests", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return persistentLedger.listWalletOwnershipRecoveryRequestsForUser(user.id);
}));

customerRestRouter.get("/customer/wallet-ownership/history", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return persistentLedger.listWalletOwnershipEventsForUser(user.id);
}));

const ownershipRecoveryRequestIdSchema = z.string().regex(/^[1-9][0-9]*$/).transform(Number)
  .refine(Number.isSafeInteger, "Ownership recovery request ID must be a safe integer");

customerRestRouter.post("/customer/wallet-ownership/recovery-requests/:requestId/confirm", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const requestId = ownershipRecoveryRequestIdSchema.parse(request.params.requestId);
  return persistentLedger.confirmWalletOwnershipRecoveryForUser(user.id, requestId);
}));

customerRestRouter.post("/customer/wallet-ownership/recovery-requests/:requestId/decline", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const requestId = ownershipRecoveryRequestIdSchema.parse(request.params.requestId);
  const body = z.object({ reason: z.string().trim().min(3).max(255) }).parse(request.body);
  return persistentLedger.declineWalletOwnershipRecoveryForUser(user.id, requestId, body.reason);
}));

customerRestRouter.post("/customer/wallets/:walletId/release", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const walletId = walletIdSchema.parse(request.params.walletId);
  const body = z.object({ reason: z.string().trim().min(3).max(255) }).parse(request.body);
  return persistentLedger.releaseWalletOwnershipForUser(user.id, walletId, body.reason);
}));

customerRestRouter.get("/customer/beneficiaries", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return persistentLedger.listBeneficiariesForUser(user.id);
}));

customerRestRouter.post("/customer/beneficiaries", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const body = beneficiarySchema.parse(request.body);
  return persistentLedger.addBeneficiaryForUser(user.id, body.walletId, body.alias);
}, 201));

customerRestRouter.get("/customer/beneficiary-requests", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return persistentLedger.listBeneficiaryRequestsForUser(user.id);
}));

const beneficiaryRequestIdSchema = z.string().regex(/^[1-9][0-9]*$/).transform(Number)
  .refine(Number.isSafeInteger, "Beneficiary request ID must be a safe integer");

customerRestRouter.post("/customer/beneficiary-requests/:requestId/approve", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const requestId = beneficiaryRequestIdSchema.parse(request.params.requestId);
  return persistentLedger.acceptBeneficiaryRequestForUser(user.id, requestId);
}));

customerRestRouter.post("/customer/beneficiary-requests/:requestId/reject", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const requestId = beneficiaryRequestIdSchema.parse(request.params.requestId);
  return persistentLedger.rejectBeneficiaryRequestForUser(user.id, requestId);
}));


customerRestRouter.get("/customer/beneficiaries", endpoint(async (_request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  return persistentLedger.listBeneficiariesForUser(user.id);
}));

customerRestRouter.post("/customer/beneficiaries", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const body = beneficiarySchema.parse(request.body);
  return persistentLedger.addBeneficiaryForUser(user.id, body.walletId, body.alias);
}, 201));

customerRestRouter.post("/customer/transfers", endpoint(async (request, response) => {
  const user = response.locals.authenticatedUser as CustomerPrincipal;
  const body = transferSchema.parse(request.body);
  const idempotencyKey = request.header("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 255) {
    throw new LedgerError("VALIDATION", "A valid Idempotency-Key header is required");
  }
  const created = await persistentLedger.createTransfer({
    ...body,
    principalId: String(user.id),
    ownerUserId: user.id,
    idempotencyKey,
  });
  // Do not expose internal wallet relationships, journal IDs, free-form metadata,
  // or the server's idempotency record in the customer-facing POST response.
  return {
    id: String(created.id),
    reference: created.reference,
    amount: String(created.amount),
    status: created.status,
  };
}, 201));
