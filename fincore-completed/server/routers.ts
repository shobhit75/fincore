import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, customerProcedure, permissionProcedure, staffPermissionProcedure, publicProcedure, router } from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { LedgerError } from "./ledger";
import { persistentLedger } from "./persistent-ledger";
import { sdk } from "./_core/sdk";
import { paymentOperations } from "./payment-operations";
import { paymentService } from "./payment-service";
import { getReadiness } from "./health";
import { ACCESS_ROLE_NAMES, ROLE_PERMISSIONS } from "./access-control";
import { listAccessControlUsers, listAccessRoleEvents, setUserAccessRole, listSupportCustomers, listSupportWalletsForCustomer, listSupportBeneficiariesForCustomer } from "./db";

const transferInput = z.object({
  idempotencyKey: z.string().min(1).max(255),
  sourceWalletId: z.string().min(1),
  destinationWalletId: z.string().min(1),
  amount: z.string().trim().min(1).max(32),
  reason: z.string().max(255).optional(),
});

function domainError(error: unknown): never {
  if (error instanceof LedgerError) {
    const code = error.code === "FORBIDDEN" ? "FORBIDDEN" : error.code === "CONFLICT" ? "CONFLICT" : error.code === "NOT_FOUND" ? "NOT_FOUND" : error.code === "INSUFFICIENT_FUNDS" ? "BAD_REQUEST" : "BAD_REQUEST";
    throw new TRPCError({ code, message: error.message });
  }
  throw error;
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(({ ctx }) => ctx.user ? ({ ...ctx.user, roles: ctx.roles, permissions: ctx.permissions }) : null),
    logout: publicProcedure.mutation(async ({ ctx }) => {
      if (!ctx.user || !Number.isSafeInteger(ctx.user.id) || ctx.user.id < 1) {
        throw new TRPCError({ code: "UNAUTHORIZED", message: "A valid signed-in session is required" });
      }
      const revoked = await sdk.revokeRequestSession(ctx.req, ctx.user.id);
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true, revoked } as const;
    }),
  }),
  wallet: router({
    beneficiaries: customerProcedure.query(async ({ ctx }) => {
      try {
        return await persistentLedger.listBeneficiariesForUser(ctx.user.id);
      } catch (error) {
        return domainError(error);
      }
    }),
    addBeneficiary: customerProcedure.input(z.object({
      walletId: z.string().min(1).max(64),
      alias: z.string().trim().min(1).max(80),
    })).mutation(async ({ input, ctx }) => {
      try {
        return await persistentLedger.addBeneficiaryForUser(ctx.user.id, input.walletId, input.alias);
      } catch (error) {
        return domainError(error);
      }
    }),
    beneficiaryRequests: customerProcedure.query(async ({ ctx }) => {
      try { return await persistentLedger.listBeneficiaryRequestsForUser(ctx.user.id); }
      catch (error) { return domainError(error); }
    }),
    approveBeneficiaryRequest: customerProcedure.input(z.object({
      requestId: z.number().int().positive().safe(),
    })).mutation(async ({ input, ctx }) => {
      try { return await persistentLedger.acceptBeneficiaryRequestForUser(ctx.user.id, input.requestId); }
      catch (error) { return domainError(error); }
    }),
    rejectBeneficiaryRequest: customerProcedure.input(z.object({
      requestId: z.number().int().positive().safe(),
    })).mutation(async ({ input, ctx }) => {
      try { return await persistentLedger.rejectBeneficiaryRequestForUser(ctx.user.id, input.requestId); }
      catch (error) { return domainError(error); }
    }),
    ownershipRecoveryRequests: customerProcedure.query(async ({ ctx }) => {
      try { return await persistentLedger.listWalletOwnershipRecoveryRequestsForUser(ctx.user.id); }
      catch (error) { return domainError(error); }
    }),
    ownershipHistory: customerProcedure.query(async ({ ctx }) => {
      try { return await persistentLedger.listWalletOwnershipEventsForUser(ctx.user.id); }
      catch (error) { return domainError(error); }
    }),
    confirmOwnershipRecovery: customerProcedure.input(z.object({
      requestId: z.number().int().positive().safe(),
    })).mutation(async ({ input, ctx }) => {
      try { return await persistentLedger.confirmWalletOwnershipRecoveryForUser(ctx.user.id, input.requestId); }
      catch (error) { return domainError(error); }
    }),
    declineOwnershipRecovery: customerProcedure.input(z.object({
      requestId: z.number().int().positive().safe(),
      reason: z.string().trim().min(3).max(255),
    })).mutation(async ({ input, ctx }) => {
      try { return await persistentLedger.declineWalletOwnershipRecoveryForUser(ctx.user.id, input.requestId, input.reason); }
      catch (error) { return domainError(error); }
    }),
    releaseOwnership: customerProcedure.input(z.object({
      walletId: z.string().trim().min(1).max(64),
      reason: z.string().trim().min(3).max(255),
    })).mutation(async ({ input, ctx }) => {
      try { return await persistentLedger.releaseWalletOwnershipForUser(ctx.user.id, input.walletId, input.reason); }
      catch (error) { return domainError(error); }
    }),
    list: customerProcedure.query(async ({ ctx }) => {
      try {
        return await persistentLedger.listWalletsForUser(ctx.user.id);
      } catch (error) {
        return domainError(error);
      }
    }),
    transfers: customerProcedure.query(async ({ ctx }) => {
      try {
        return await persistentLedger.listTransfersForUser(ctx.user.id);
      } catch (error) {
        return domainError(error);
      }
    }),
    balance: customerProcedure.input(z.object({ walletId: z.string().min(1).max(64) })).query(async ({ input, ctx }) => {
      try {
        return await persistentLedger.getWalletBalanceForUser(ctx.user.id, input.walletId);
      } catch (error) {
        return domainError(error);
      }
    }),
    statement: customerProcedure.input(z.object({ walletId: z.string().min(1).max(64) })).query(async ({ input, ctx }) => {
      try {
        return await persistentLedger.getStatementForUser(ctx.user.id, input.walletId);
      } catch (error) {
        return domainError(error);
      }
    }),
    transfer: customerProcedure.input(transferInput).mutation(async ({ input, ctx }) => {
      try {
        return await persistentLedger.createTransfer({
          ...input,
          principalId: String(ctx.user.id),
          ownerUserId: ctx.user.id,
        });
      } catch (error) {
        return domainError(error);
      }
    }),
  }),
  administration: router({
    accessControl: router({
      roles: adminProcedure.query(async () => ACCESS_ROLE_NAMES.map(roleName => ({
        roleName,
        permissions: ROLE_PERMISSIONS[roleName],
      }))),
      users: adminProcedure.query(async () => listAccessControlUsers(200)),
      events: adminProcedure.query(async () => listAccessRoleEvents(200)),
      assignRole: adminProcedure.input(z.object({
        userId: z.number().int().positive(), roleName: z.enum(ACCESS_ROLE_NAMES),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(async ({ input, ctx }) => {
        try {
          return await setUserAccessRole({ actorUserId: ctx.user.id, targetUserId: input.userId, roleName: input.roleName, action: "ASSIGN", reason: input.reason });
        } catch (error) {
          throw new TRPCError({ code: "CONFLICT", message: error instanceof Error ? error.message : "Role assignment failed" });
        }
      }),
      revokeRole: adminProcedure.input(z.object({
        userId: z.number().int().positive(), roleName: z.enum(ACCESS_ROLE_NAMES),
        reason: z.string().trim().min(5).max(500),
      }).strict()).mutation(async ({ input, ctx }) => {
        try {
          return await setUserAccessRole({ actorUserId: ctx.user.id, targetUserId: input.userId, roleName: input.roleName, action: "REVOKE", reason: input.reason });
        } catch (error) {
          throw new TRPCError({ code: "CONFLICT", message: error instanceof Error ? error.message : "Role revocation failed" });
        }
      }),
    }),
    walletOwnership: router({
      assign: adminProcedure.input(z.object({
        userId: z.number().int().positive(),
        walletId: z.string().min(1).max(64),
        reason: z.string().trim().min(3).max(255).default("Initial wallet provisioning"),
      })).mutation(async ({ input, ctx }) => {
        try { return await persistentLedger.assignWalletOwner(ctx.user.id, input.userId, input.walletId, input.reason); }
        catch (error) { return domainError(error); }
      }),
      recoveryRequests: adminProcedure.query(async () => {
        try { return await persistentLedger.listWalletOwnershipRecoveryRequestsForAdmins(); }
        catch (error) { return domainError(error); }
      }),
      requestRecovery: adminProcedure.input(z.object({
        walletId: z.string().trim().min(1).max(64),
        targetUserId: z.number().int().positive(),
        reason: z.string().trim().min(3).max(255),
      })).mutation(async ({ input, ctx }) => {
        try { return await persistentLedger.requestWalletOwnershipRecovery(ctx.user.id, input.walletId, input.targetUserId, input.reason); }
        catch (error) { return domainError(error); }
      }),
      approveRecovery: adminProcedure.input(z.object({
        requestId: z.number().int().positive().safe(),
      })).mutation(async ({ input, ctx }) => {
        try { return await persistentLedger.approveWalletOwnershipRecovery(ctx.user.id, input.requestId); }
        catch (error) { return domainError(error); }
      }),
      rejectRecovery: adminProcedure.input(z.object({
        requestId: z.number().int().positive().safe(),
        reason: z.string().trim().min(3).max(255),
      })).mutation(async ({ input, ctx }) => {
        try { return await persistentLedger.rejectWalletOwnershipRecovery(ctx.user.id, input.requestId, input.reason); }
        catch (error) { return domainError(error); }
      }),
      events: adminProcedure.input(z.object({
        walletId: z.string().trim().min(1).max(64).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })).query(async ({ input }) => {
        try { return await persistentLedger.listWalletOwnershipEventsForAdmins(input.walletId, input.limit); }
        catch (error) { return domainError(error); }
      }),
    }),
  }),
  risk: router({
    candidates: permissionProcedure("risk:assess").query(async () => {
      const transfers = await persistentLedger.listTransfers();
      return transfers.map(item => ({
        id: item.id,
        reference: item.reference,
        status: item.status,
        createdAt: item.createdAt,
      }));
    }),
    assessments: permissionProcedure("risk:read").query(async () => persistentLedger.listRiskAssessments(100)),
    assessTransfer: permissionProcedure("risk:assess").input(z.object({
      transferId: z.string().trim().min(1).max(96),
      idempotencyKey: z.string().trim().min(1).max(255),
    })).mutation(async ({ input }) => {
      try {
        return await persistentLedger.assessTransferRisk(input.transferId, input.idempotencyKey);
      } catch (error) {
        return domainError(error);
      }
    }),
    review: permissionProcedure("risk:review").input(z.object({
      assessmentId: z.string().trim().min(1).max(32),
      decision: z.enum(["APPROVED", "REJECTED"]),
      note: z.string().trim().min(1).max(500),
    })).mutation(async ({ input, ctx }) => {
      try {
        return await persistentLedger.reviewRiskAssessment(
          input.assessmentId, ctx.user.id, input.decision, input.note,
        );
      } catch (error) {
        return domainError(error);
      }
    }),
  }),
  operations: router({
    snapshot: permissionProcedure("operations:read").query(async () => persistentLedger.getOperationsSnapshot()),
    readiness: permissionProcedure("operations:read").query(async () => getReadiness()),
    paymentIntents: permissionProcedure("finance:read").query(async () => paymentService.listPaymentIntentsAdmin(100)),
    refunds: permissionProcedure("finance:read").query(async () => paymentOperations.listRefunds()),
    disputes: permissionProcedure("operations:read").query(async () => paymentOperations.listDisputes()),
    reviewDispute: permissionProcedure("operations:manage").input(z.object({
      disputeId: z.string().trim().min(1).max(96),
      status: z.enum(["UNDER_REVIEW", "RESOLVED", "REJECTED"]),
      note: z.string().trim().min(1).max(1000),
    })).mutation(async ({ input, ctx }) => paymentOperations.reviewDispute(ctx.user.id, input.disputeId, input.status, input.note)),
    reconciliationRuns: permissionProcedure("operations:read").query(async () => paymentOperations.listReconciliationRuns()),
    reconciliationRun: permissionProcedure("operations:read").input(z.object({ id: z.string().trim().min(1).max(96) })).query(async ({ input }) => paymentOperations.getReconciliationRun(input.id)),
    outboxDeliveries: permissionProcedure("operations:read").query(async () => paymentOperations.listOutboxDeliveries(100)),
    outboundWebhookDeliveries: permissionProcedure("operations:read").query(async () => paymentOperations.listOutboundWebhookDeliveries(100)),
    retryOutboundWebhookDeadLetter: permissionProcedure("operations:manage").input(z.object({
      deliveryId: z.string().trim().min(1).max(32),
      note: z.string().trim().min(1).max(1000),
    })).mutation(async ({ input, ctx }) => paymentOperations.retryOutboundWebhookDeadLetter(ctx.user.id, input.deliveryId, input.note)),
    auditEvents: permissionProcedure("audit:read").query(async () => paymentOperations.listAuditEvents(100)),
    retryDeadLetter: permissionProcedure("operations:manage").input(z.object({ deliveryId: z.string().trim().min(1).max(32), note: z.string().trim().min(1).max(1000) })).mutation(async ({ input, ctx }) => paymentOperations.retryDeadLetter(ctx.user.id, input.deliveryId, input.note)),
    reconcileSandbox: permissionProcedure("operations:manage").input(z.object({
      sourceFileName: z.string().trim().max(255).optional(),
      records: z.array(z.object({
        externalReference: z.string().trim().min(1).max(128),
        recordType: z.enum(["PAYMENT", "REFUND"]),
        amount: z.string().trim().min(1).max(32),
        currency: z.string().trim().length(3),
        status: z.enum(["SETTLED", "FAILED"]),
      }).strict()).min(1).max(2000),
    }).strict()).mutation(async ({ input, ctx }) => paymentOperations.reconcileSandboxBatch(ctx.user.id, input)),
    simulateSandboxPaymentEvent: permissionProcedure("operations:manage").input(z.object({
      paymentReference: z.string().trim().min(1).max(96),
      type: z.enum(["payment.succeeded", "payment.failed"]),
    })).mutation(async ({ input, ctx }) => paymentOperations.simulateSandboxPaymentEvent(ctx.user.id, input.paymentReference, input.type)),
  }),
  ledger: router({
    integrity: permissionProcedure("finance:read").query(async () => persistentLedger.integrity()),
    balance: permissionProcedure("finance:read").input(z.object({ walletId: z.string().min(1) })).query(async ({ input }) => {
      try { return await persistentLedger.getWalletBalance(input.walletId); } catch (error) { return domainError(error); }
    }),
    statement: permissionProcedure("finance:read").input(z.object({ walletId: z.string().min(1) })).query(async ({ input }) => {
      try { return await persistentLedger.getStatement(input.walletId); } catch (error) { return domainError(error); }
    }),
    transfers: permissionProcedure("finance:read").query(async () => persistentLedger.listTransfers()),
    transfer: permissionProcedure("finance:write").input(transferInput).mutation(async ({ input, ctx }) => {
      try { return await persistentLedger.createTransfer({ ...input, principalId: String(ctx.user.id) }); } catch (error) { return domainError(error); }
    }),
    getTransfer: permissionProcedure("finance:read").input(z.object({ id: z.string().min(1) })).query(async ({ input }) => {
      try { return await persistentLedger.getTransfer(input.id); } catch (error) { return domainError(error); }
    }),
    cancel: permissionProcedure("finance:write").input(z.object({ id: z.string().min(1) })).mutation(async ({ input }) => {
      try { return await persistentLedger.cancelTransfer(input.id); } catch (error) { return domainError(error); }
    }),
    reverse: permissionProcedure("finance:write").input(z.object({ id: z.string().min(1), reason: z.string().min(1).max(255) })).mutation(async ({ input }) => {
      try { return await persistentLedger.reverseTransfer(input.id, input.reason); } catch (error) { return domainError(error); }
    }),
    hold: permissionProcedure("finance:write").input(z.object({ walletId: z.string().min(1), amount: z.string().trim().min(1).max(32), reason: z.string().max(255).optional() })).mutation(async ({ input }) => {
      try { return await persistentLedger.createHold(input.walletId, input.amount, input.reason); } catch (error) { return domainError(error); }
    }),
    holds: permissionProcedure("finance:read").query(async () => persistentLedger.listHolds()),
    releaseHold: permissionProcedure("finance:write").input(z.object({ id: z.string().min(1) })).mutation(async ({ input }) => {
      try { return await persistentLedger.releaseHold(input.id); } catch (error) { return domainError(error); }
    }),
  }),
  support: router({
    customers: staffPermissionProcedure("customer:read").input(z.object({ search: z.string().trim().max(80).optional() }).optional()).query(async ({ input }) => listSupportCustomers(input?.search ?? "")),
    customerWallets: staffPermissionProcedure("wallet:read").input(z.object({ userId: z.number().int().positive() }).strict()).query(async ({ input }) => listSupportWalletsForCustomer(input.userId)),
    customerBeneficiaries: staffPermissionProcedure("beneficiary:read").input(z.object({ userId: z.number().int().positive() }).strict()).query(async ({ input }) => listSupportBeneficiariesForCustomer(input.userId)),
  }),
});

export type AppRouter = typeof appRouter;
