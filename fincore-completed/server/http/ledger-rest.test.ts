import { createServer, type Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../_core/sdk", () => ({
  sdk: { authenticateRequest: vi.fn() },
}));

vi.mock("../db", () => ({
  getUserAccessRoles: vi.fn(),
  listAccessControlUsers: vi.fn(),
  listAccessRoleEvents: vi.fn(),
  setUserAccessRole: vi.fn(),
  listSupportCustomers: vi.fn(),
  listSupportWalletsForCustomer: vi.fn(),
  listSupportBeneficiariesForCustomer: vi.fn(),
}));

vi.mock("../persistent-ledger", () => ({
  persistentLedger: {
    getWalletBalance: vi.fn(),
    createTransfer: vi.fn(),
    listRiskAssessments: vi.fn(),
    assessTransferRisk: vi.fn(),
    reviewRiskAssessment: vi.fn(),
  },
}));
vi.mock("../payment-service", () => ({
  paymentService: { listPaymentIntentsAdmin: vi.fn() },
}));
vi.mock("../payment-operations", () => ({
  paymentOperations: {
    listRefunds: vi.fn(),
    listDisputes: vi.fn(),
    listDisputeEvents: vi.fn(),
    reviewDispute: vi.fn(),
    reconcileSandboxBatch: vi.fn(),
    listReconciliationRuns: vi.fn(),
    getReconciliationRun: vi.fn(),
    simulateSandboxPaymentEvent: vi.fn(),
    listOutboxDeliveries: vi.fn(),
    listOutboundWebhookDeliveries: vi.fn(),
    listAuditEvents: vi.fn(),
    retryDeadLetter: vi.fn(),
    retryOutboundWebhookDeadLetter: vi.fn(),
  },
}));

import { sdk } from "../_core/sdk";
import { getUserAccessRoles, listAccessControlUsers, listSupportCustomers, setUserAccessRole } from "../db";
import { persistentLedger } from "../persistent-ledger";
import { paymentService } from "../payment-service";
import { paymentOperations } from "../payment-operations";
import { ledgerRestRouter } from "./ledger-rest";

describe("canonical REST facade", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/v1", ledgerRestRouter);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a TCP port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 42, role: "admin" } as never);
    vi.mocked(getUserAccessRoles).mockResolvedValue(["platform_admin"]);
    vi.mocked(listAccessControlUsers).mockResolvedValue([{ id: 43, name: "Support Reviewer", email: "support@example.test", legacyRole: "user", roles: ["support_agent"] }] as never);
    vi.mocked(listSupportCustomers).mockResolvedValue([{ id: 43, name: "Customer", email: "customer@example.test", lastSignedIn: new Date() }] as never);
    vi.mocked(setUserAccessRole).mockResolvedValue(["support_agent"]);
    vi.mocked(persistentLedger.getWalletBalance).mockResolvedValue({
      walletId: "wlt_anna",
      ledger: "100.00",
      held: "10.00",
      available: "90.00",
      currency: "INR",
    } as never);
    vi.mocked(persistentLedger.listRiskAssessments).mockResolvedValue([] as never);
    vi.mocked(persistentLedger.assessTransferRisk).mockResolvedValue({
      id: "7", transferId: "1", transferReference: "trf_test_1",
      assessmentStatus: "SUCCEEDED", decision: "REVIEW", score: 40,
      reviewStatus: "PENDING_REVIEW", isAdvisory: true,
    } as never);
    vi.mocked(persistentLedger.reviewRiskAssessment).mockResolvedValue({
      id: "7", reviewStatus: "APPROVED", reviewedBy: "42", isAdvisory: true,
    } as never);
    vi.mocked(persistentLedger.createTransfer).mockResolvedValue({
      id: "1",
      reference: "trf_test_1",
      sourceWalletId: "wlt_anna",
      destinationWalletId: "wlt_rohan",
      amount: "1.00",
      status: "COMPLETED",
    } as never);
    vi.mocked(paymentService.listPaymentIntentsAdmin).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.listRefunds).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.listDisputes).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.listDisputeEvents).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.reviewDispute).mockResolvedValue({ id: "dsp_1", status: "UNDER_REVIEW" } as never);
    vi.mocked(paymentOperations.reconcileSandboxBatch).mockResolvedValue({ id: "1", reference: "rec_1", status: "MATCHED", totalItems: 1, matchedItems: 1, exceptionItems: 0, items: [] } as never);
    vi.mocked(paymentOperations.listReconciliationRuns).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.getReconciliationRun).mockResolvedValue({ id: "1", items: [] } as never);
    vi.mocked(paymentOperations.simulateSandboxPaymentEvent).mockResolvedValue({ processingStatus: "PROCESSED", paymentStatus: "SUCCEEDED", sandboxOnly: true } as never);
    vi.mocked(paymentOperations.listOutboxDeliveries).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.listAuditEvents).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.retryDeadLetter).mockResolvedValue({ id: "9", status: "PENDING" } as never);
    vi.mocked(paymentOperations.listOutboundWebhookDeliveries).mockResolvedValue([] as never);
    vi.mocked(paymentOperations.retryOutboundWebhookDeadLetter).mockResolvedValue({ id: "12", status: "PENDING" } as never);
  });

  afterAll(async () => {
    if (!server) return;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  it("uses canonical administrator authentication for wallet reads", async () => {
    const response = await fetch(`${baseUrl}/api/v1/ledger/wallets/wlt_anna/balance`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { walletId: "wlt_anna", available: "90.00" } });
    expect(sdk.authenticateRequest).toHaveBeenCalledTimes(1);
    expect(persistentLedger.getWalletBalance).toHaveBeenCalledWith("wlt_anna");
  });

  it("lists persisted risk assessments using administrator authentication", async () => {
    vi.mocked(persistentLedger.listRiskAssessments).mockResolvedValue([{ id: "7", score: 40 }] as never);
    const response = await fetch(`${baseUrl}/api/v1/risk/assessments`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [{ id: "7", score: 40 }] });
    expect(persistentLedger.listRiskAssessments).toHaveBeenCalledWith(100);
  });

  it("requires an idempotency key to assess a persisted transfer", async () => {
    const missing = await fetch(`${baseUrl}/api/v1/ledger/transfers/1/risk-assessments`, { method: "POST" });
    expect(missing.status).toBe(400);
    expect(persistentLedger.assessTransferRisk).not.toHaveBeenCalled();

    const response = await fetch(`${baseUrl}/api/v1/ledger/transfers/1/risk-assessments`, {
      method: "POST",
      headers: { "Idempotency-Key": "assessment-request-1" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { score: 40, decision: "REVIEW", reviewStatus: "PENDING_REVIEW" } });
    expect(persistentLedger.assessTransferRisk).toHaveBeenCalledWith("1", "assessment-request-1");
  });

  it("allows an administrator to record an explicit review decision", async () => {
    const response = await fetch(`${baseUrl}/api/v1/risk/assessments/7/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "APPROVED", note: "Reviewed synthetic activity signals" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: "7", reviewStatus: "APPROVED" } });
    expect(persistentLedger.reviewRiskAssessment).toHaveBeenCalledWith(
      "7", 42, "APPROVED", "Reviewed synthetic activity signals",
    );
  });

  it("rejects non-administrator users before invoking ledger services", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 43, role: "user" } as never);
    vi.mocked(getUserAccessRoles).mockResolvedValue(["customer"]);
    const response = await fetch(`${baseUrl}/api/v1/ledger/wallets/wlt_anna/balance`);
    expect(response.status).toBe(403);
    expect(persistentLedger.getWalletBalance).not.toHaveBeenCalled();
  });


  it("allows operations analysts operational and advisory-risk reads but denies ledger and review writes", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 44, role: "user" } as never);
    vi.mocked(getUserAccessRoles).mockResolvedValue(["operations_analyst"]);

    const riskRead = await fetch(`${baseUrl}/api/v1/risk/assessments`);
    expect(riskRead.status).toBe(200);

    const operationsAudit = await fetch(`${baseUrl}/api/v1/operations/audit`);
    expect(operationsAudit.status).toBe(200);

    const financeRead = await fetch(`${baseUrl}/api/v1/ledger/wallets/wlt_anna/balance`);
    expect(financeRead.status).toBe(403);
    expect(persistentLedger.getWalletBalance).not.toHaveBeenCalled();

    const riskReview = await fetch(`${baseUrl}/api/v1/risk/assessments/7/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "APPROVED", note: "Analyst cannot approve reviews" }),
    });
    expect(riskReview.status).toBe(403);
    expect(persistentLedger.reviewRiskAssessment).not.toHaveBeenCalled();
  });

  it("gives support agents read-only support access without ledger or risk privileges", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 45, role: "user" } as never);
    vi.mocked(getUserAccessRoles).mockResolvedValue(["support_agent"]);

    const customers = await fetch(`${baseUrl}/api/v1/support/customers`);
    expect(customers.status).toBe(200);
    expect(listSupportCustomers).toHaveBeenCalledWith("");

    const ledger = await fetch(`${baseUrl}/api/v1/ledger/transfers`);
    expect(ledger.status).toBe(403);

    const risk = await fetch(`${baseUrl}/api/v1/risk/assessments`);
    expect(risk.status).toBe(403);
  });

  it("exposes persistent role management only to platform administrators", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 42, role: "admin" } as never);
    vi.mocked(getUserAccessRoles).mockResolvedValue(["platform_admin"]);

    const roles = await fetch(`${baseUrl}/api/v1/access-control/roles`);
    expect(roles.status).toBe(200);
    const body = await roles.json();
    expect(body.data.map((role: { roleName: string }) => role.roleName)).toEqual([
      "customer", "support_agent", "operations_analyst", "finance_admin", "platform_admin",
    ]);

    const users = await fetch(`${baseUrl}/api/v1/access-control/users`);
    expect(users.status).toBe(200);
    expect(listAccessControlUsers).toHaveBeenCalledWith(200);

    const assigned = await fetch(`${baseUrl}/api/v1/access-control/users/43/roles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roleName: "support_agent", reason: "Assign support review duties" }),
    });
    expect(assigned.status).toBe(201);
    expect(setUserAccessRole).toHaveBeenCalledWith({
      actorUserId: 42, targetUserId: 43, roleName: "support_agent",
      action: "ASSIGN", reason: "Assign support review duties",
    });
  });


  it("fails closed when the platform session is invalid", async () => {
    vi.mocked(sdk.authenticateRequest).mockRejectedValue(new Error("invalid session"));
    const response = await fetch(`${baseUrl}/api/v1/ledger/transfers`);
    expect(response.status).toBe(401);
  });

  it("exposes payment operations only through the administrator router and derives the actor from session", async () => {
    const paymentIntents = await fetch(`${baseUrl}/api/v1/operations/payment-intents`);
    expect(paymentIntents.status).toBe(200);
    expect(paymentService.listPaymentIntentsAdmin).toHaveBeenCalledWith(100);

    const review = await fetch(`${baseUrl}/api/v1/operations/disputes/dsp_1/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "UNDER_REVIEW", note: "Reviewed customer evidence" }),
    });
    expect(review.status).toBe(200);
    expect(paymentOperations.reviewDispute).toHaveBeenCalledWith(
      42, "dsp_1", "UNDER_REVIEW", "Reviewed customer evidence",
    );

    const reconcile = await fetch(`${baseUrl}/api/v1/operations/reconciliation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceFileName: "settlement.json",
        records: [{
          externalReference: "sandbox_payment_1",
          recordType: "PAYMENT",
          amount: "10.00",
          currency: "INR",
          status: "SETTLED",
        }],
      }),
    });
    expect(reconcile.status).toBe(201);
    expect(paymentOperations.reconcileSandboxBatch).toHaveBeenCalledWith(42, expect.objectContaining({
      sourceFileName: "settlement.json",
      records: [{ externalReference: "sandbox_payment_1", recordType: "PAYMENT", amount: "10.00", currency: "INR", status: "SETTLED" }],
    }));

    const invalidReconcile = await fetch(`${baseUrl}/api/v1/operations/reconciliation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        records: [{ externalReference: "sandbox_payment_1", recordType: "PAYMENT", amount: 10, currency: "INR", status: "SETTLED" }],
      }),
    });
    expect(invalidReconcile.status).toBe(400);
    expect(paymentOperations.reconcileSandboxBatch).toHaveBeenCalledTimes(1);

    const retry = await fetch(`${baseUrl}/api/v1/operations/outbox/deliveries/9/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Downstream service recovered; retrying delivery" }),
    });
    expect(retry.status).toBe(200);
    expect(paymentOperations.retryDeadLetter).toHaveBeenCalledWith(
      42, "9", "Downstream service recovered; retrying delivery",
    );

    const webhookDeliveries = await fetch(`${baseUrl}/api/v1/operations/outbox/webhook-deliveries`);
    expect(webhookDeliveries.status).toBe(200);
    expect(paymentOperations.listOutboundWebhookDeliveries).toHaveBeenCalledWith(100);

    const retryWebhook = await fetch(`${baseUrl}/api/v1/operations/outbox/webhook-deliveries/12/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Receiver recovered; signed endpoint verified" }),
    });
    expect(retryWebhook.status).toBe(200);
    expect(paymentOperations.retryOutboundWebhookDeadLetter).toHaveBeenCalledWith(
      42, "12", "Receiver recovered; signed endpoint verified",
    );

    const invalidWebhookRetry = await fetch(`${baseUrl}/api/v1/operations/outbox/webhook-deliveries/12/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: " " }),
    });
    expect(invalidWebhookRetry.status).toBe(400);
    expect(paymentOperations.retryOutboundWebhookDeadLetter).toHaveBeenCalledTimes(1);
  });

  it("blocks all payment operations for non-administrators", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 43, role: "user" } as never);
    vi.mocked(getUserAccessRoles).mockResolvedValue(["customer"]);
    const response = await fetch(`${baseUrl}/api/v1/operations/reconciliation`, {
      method: "GET",
    });
    expect(response.status).toBe(403);
    expect(paymentOperations.listReconciliationRuns).not.toHaveBeenCalled();

    const webhookList = await fetch(`${baseUrl}/api/v1/operations/outbox/webhook-deliveries`);
    expect(webhookList.status).toBe(403);
    const webhookRetry = await fetch(`${baseUrl}/api/v1/operations/outbox/webhook-deliveries/12/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Should not be able to requeue" }),
    });
    expect(webhookRetry.status).toBe(403);
    expect(paymentOperations.listOutboundWebhookDeliveries).not.toHaveBeenCalled();
    expect(paymentOperations.retryOutboundWebhookDeadLetter).not.toHaveBeenCalled();
  });

  it("requires an idempotency header and derives its principal from the authenticated user", async () => {
    const missingKey = await fetch(`${baseUrl}/api/v1/ledger/transfers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceWalletId: "wlt_anna", destinationWalletId: "wlt_rohan", amount: "1.00" }),
    });
    expect(missingKey.status).toBe(400);
    expect(persistentLedger.createTransfer).not.toHaveBeenCalled();

    const numericAmount = await fetch(`${baseUrl}/api/v1/ledger/transfers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "numeric-admin-amount" },
      body: JSON.stringify({ sourceWalletId: "wlt_anna", destinationWalletId: "wlt_rohan", amount: 2.5 }),
    });
    expect(numericAmount.status).toBe(400);
    expect(persistentLedger.createTransfer).not.toHaveBeenCalled();

    const response = await fetch(`${baseUrl}/api/v1/ledger/transfers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "postman-test-key" },
      body: JSON.stringify({ sourceWalletId: "wlt_anna", destinationWalletId: "wlt_rohan", amount: "1.00" }),
    });
    expect(response.status).toBe(201);
    expect(persistentLedger.createTransfer).toHaveBeenCalledWith(expect.objectContaining({
      principalId: "42",
      idempotencyKey: "postman-test-key",
      sourceWalletId: "wlt_anna",
      destinationWalletId: "wlt_rohan",
    }));
  });
});
