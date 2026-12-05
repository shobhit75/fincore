import { Router, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { LedgerError } from "../ledger";
import { persistentLedger } from "../persistent-ledger";
import { sdk } from "../_core/sdk";
import { paymentOperations } from "../payment-operations";
import { paymentService } from "../payment-service";
import { ACCESS_ROLE_NAMES, ROLE_PERMISSIONS, permissionsForRoles, hasStaffRole, type AccessPermission } from "../access-control";
import { getUserAccessRoles, listAccessControlUsers, listAccessRoleEvents, setUserAccessRole, listSupportCustomers, listSupportWalletsForCustomer, listSupportBeneficiariesForCustomer } from "../db";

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

// Resolve the signed-in session and its active persisted role grants for every route.
ledgerRestRouter.use((request, response, next) => {
  void sdk.authenticateRequest(request)
    .then(async (user) => {
      if (user.isCron || !Number.isSafeInteger(Number(user.id)) || Number(user.id) < 1) {
        response.status(403).json({ error: { code: "FORBIDDEN", message: "Staff access is required" } });
        return;
      }
      const roles = await getUserAccessRoles(Number(user.id));
      const permissions = permissionsForRoles(roles);
      if (!hasStaffRole(roles)) {
        response.status(403).json({ error: { code: "FORBIDDEN", message: "Staff access is required" } });
        return;
      }
      response.locals.authenticatedUser = user;
      response.locals.accessRoles = roles;
      response.locals.accessPermissions = permissions;
      next();
    })
    .catch(() => {
      response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "A valid FinCore session and access-role record are required" } });
    });
});

function requirePermission(permission: AccessPermission): RequestHandler {
  return (_request, response, next) => {
    const permissions = response.locals.accessPermissions as AccessPermission[] | undefined;
    if (!permissions?.includes(permission)) {
      response.status(403).json({ error: { code: "FORBIDDEN", message: `Permission required: ${permission}` } });
      return;
    }
    next();
  };
}


const roleAssignmentSchema = z.object({
  roleName: z.enum(["customer", "support_agent", "operations_analyst", "finance_admin", "platform_admin"]),
  reason: z.string().trim().min(5).max(500),
}).strict();

ledgerRestRouter.get("/access-control/roles", requirePermission("platform:write"), endpoint(async () =>
  ACCESS_ROLE_NAMES.map(roleName => ({ roleName, permissions: ROLE_PERMISSIONS[roleName] })),
));
ledgerRestRouter.get("/access-control/users", requirePermission("platform:write"), endpoint(async () =>
  listAccessControlUsers(200),
));
ledgerRestRouter.get("/access-control/events", requirePermission("platform:write"), endpoint(async () =>
  listAccessRoleEvents(200),
));
ledgerRestRouter.post("/access-control/users/:userId/roles", requirePermission("platform:write"), endpoint(async (request, response) => {
  const userId = Number(request.params.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) throw new LedgerError("VALIDATION", "A valid target user ID is required");
  const body = roleAssignmentSchema.parse(request.body);
  const actor = response.locals.authenticatedUser as { id: number | string };
  try {
    return await setUserAccessRole({ actorUserId: Number(actor.id), targetUserId: userId, roleName: body.roleName, action: "ASSIGN", reason: body.reason });
  } catch (error) {
    throw new LedgerError("CONFLICT", error instanceof Error ? error.message : "Role assignment failed");
  }
}, 201));
ledgerRestRouter.delete("/access-control/users/:userId/roles/:roleName", requirePermission("platform:write"), endpoint(async (request, response) => {
  const userId = Number(request.params.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) throw new LedgerError("VALIDATION", "A valid target user ID is required");
  const roleName = z.enum(["customer", "support_agent", "operations_analyst", "finance_admin", "platform_admin"]).parse(request.params.roleName);
  const body = z.object({ reason: z.string().trim().min(5).max(500) }).strict().parse(request.body);
  const actor = response.locals.authenticatedUser as { id: number | string };
  try {
    return await setUserAccessRole({ actorUserId: Number(actor.id), targetUserId: userId, roleName, action: "REVOKE", reason: body.reason });
  } catch (error) {
    throw new LedgerError("CONFLICT", error instanceof Error ? error.message : "Role revocation failed");
  }
}));

ledgerRestRouter.get("/support/customers", requirePermission("customer:read"), endpoint(async (request) =>
  listSupportCustomers(String(request.query.search ?? "")),
));
ledgerRestRouter.get("/support/customers/:userId/wallets", requirePermission("wallet:read"), endpoint(async (request) => {
  const userId = Number(request.params.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) throw new LedgerError("VALIDATION", "A valid customer user ID is required");
  return listSupportWalletsForCustomer(userId);
}));
ledgerRestRouter.get("/support/customers/:userId/beneficiaries", requirePermission("beneficiary:read"), endpoint(async (request) => {
  const userId = Number(request.params.userId);
  if (!Number.isSafeInteger(userId) || userId < 1) throw new LedgerError("VALIDATION", "A valid customer user ID is required");
  return listSupportBeneficiariesForCustomer(userId);
}));

ledgerRestRouter.get("/ledger/wallets/:walletId/balance", requirePermission("finance:read"), endpoint(async (request) =>
  persistentLedger.getWalletBalance(request.params.walletId),
));

ledgerRestRouter.get("/ledger/wallets/:walletId/statement", requirePermission("finance:read"), endpoint(async (request) =>
  persistentLedger.getStatement(request.params.walletId),
));

ledgerRestRouter.get("/ledger/transfers", requirePermission("finance:read"), endpoint(async () =>
  persistentLedger.listTransfers(),
));

ledgerRestRouter.get("/ledger/transfers/:id", requirePermission("finance:read"), endpoint(async (request) =>
  persistentLedger.getTransfer(request.params.id),
));

ledgerRestRouter.post("/ledger/transfers", requirePermission("finance:write"), endpoint(async (request, response) => {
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

ledgerRestRouter.post("/ledger/transfers/:id/reversals", requirePermission("finance:write"), endpoint(async (request) => {
  const body = reversalSchema.parse(request.body);
  return persistentLedger.reverseTransfer(request.params.id, body.reason);
}, 201));

ledgerRestRouter.get("/ledger/holds", requirePermission("finance:read"), endpoint(async () =>
  persistentLedger.listHolds(),
));

ledgerRestRouter.post("/ledger/wallets/:walletId/holds", requirePermission("finance:write"), endpoint(async (request) => {
  const body = holdSchema.parse(request.body);
  return persistentLedger.createHold(request.params.walletId, body.amount, body.reason);
}, 201));

ledgerRestRouter.delete("/ledger/holds/:id", requirePermission("finance:write"), endpoint(async (request) =>
  persistentLedger.releaseHold(request.params.id),
));

ledgerRestRouter.get("/risk/assessments", requirePermission("risk:read"), endpoint(async () =>
  persistentLedger.listRiskAssessments(100),
));

ledgerRestRouter.post("/ledger/transfers/:id/risk-assessments", requirePermission("risk:assess"), endpoint(async (request) => {
  const idempotencyKey = request.header("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length > 255) {
    throw new LedgerError("VALIDATION", "A valid Idempotency-Key header is required");
  }
  return persistentLedger.assessTransferRisk(request.params.id, idempotencyKey);
}));

ledgerRestRouter.post("/risk/assessments/:id/review", requirePermission("risk:review"), endpoint(async (request, response) => {
  const body = riskReviewSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return persistentLedger.reviewRiskAssessment(
    request.params.id,
    Number(user.id),
    body.decision,
    body.note,
  );
}));

ledgerRestRouter.get("/operations/payment-intents", requirePermission("finance:read"), endpoint(async () =>
  paymentService.listPaymentIntentsAdmin(100),
));

ledgerRestRouter.get("/operations/refunds", requirePermission("finance:read"), endpoint(async () =>
  paymentOperations.listRefunds(),
));

ledgerRestRouter.get("/operations/disputes", requirePermission("operations:read"), endpoint(async () =>
  paymentOperations.listDisputes(),
));

ledgerRestRouter.get("/operations/disputes/:id/events", requirePermission("operations:read"), endpoint(async (request) =>
  paymentOperations.listDisputeEvents(request.params.id),
));

ledgerRestRouter.post("/operations/disputes/:id/review", requirePermission("operations:manage"), endpoint(async (request, response) => {
  const body = disputeReviewSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.reviewDispute(Number(user.id), request.params.id, body.status, body.note);
}));

ledgerRestRouter.post("/operations/reconciliation", requirePermission("operations:manage"), endpoint(async (request, response) => {
  const body = settlementBatchSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.reconcileSandboxBatch(Number(user.id), body);
}, 201));

ledgerRestRouter.get("/operations/reconciliation", requirePermission("operations:read"), endpoint(async () =>
  paymentOperations.listReconciliationRuns(),
));

ledgerRestRouter.get("/operations/reconciliation/:id", requirePermission("operations:read"), endpoint(async (request) =>
  paymentOperations.getReconciliationRun(request.params.id),
));

ledgerRestRouter.post("/operations/sandbox/payments/:reference/events", requirePermission("operations:manage"), endpoint(async (request, response) => {
  const body = sandboxEventSchema.parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.simulateSandboxPaymentEvent(Number(user.id), request.params.reference, body.type);
}, 202));

ledgerRestRouter.get("/operations/outbox/deliveries", requirePermission("operations:read"), endpoint(async () =>
  paymentOperations.listOutboxDeliveries(100),
));

ledgerRestRouter.get("/operations/outbox/webhook-deliveries", requirePermission("operations:read"), endpoint(async () =>
  paymentOperations.listOutboundWebhookDeliveries(100),
));

ledgerRestRouter.post("/operations/outbox/webhook-deliveries/:id/retry", requirePermission("operations:manage"), endpoint(async (request, response) => {
  const body = z.object({ note: z.string().trim().min(1).max(1000) }).strict().parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.retryOutboundWebhookDeadLetter(Number(user.id), request.params.id, body.note);
}));

ledgerRestRouter.get("/operations/audit", requirePermission("audit:read"), endpoint(async () =>
  paymentOperations.listAuditEvents(100),
));

ledgerRestRouter.post("/operations/outbox/deliveries/:id/retry", requirePermission("operations:manage"), endpoint(async (request, response) => {
  const body = z.object({ note: z.string().trim().min(1).max(1000) }).strict().parse(request.body);
  const user = response.locals.authenticatedUser as { id: number | string };
  return paymentOperations.retryDeadLetter(Number(user.id), request.params.id, body.note);
}));

ledgerRestRouter.get("/operations/snapshot", requirePermission("operations:read"), endpoint(async () =>
  persistentLedger.getOperationsSnapshot(),
));
