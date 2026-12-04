import { createServer, type Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../_core/sdk", () => ({
  sdk: { authenticateRequest: vi.fn() },
}));
vi.mock("../persistent-ledger", () => ({
  persistentLedger: {
    getWalletBalance: vi.fn(),
    createTransfer: vi.fn(),
    listWalletOwnershipRecoveryRequestsForAdmins: vi.fn(),
    requestWalletOwnershipRecovery: vi.fn(),
    approveWalletOwnershipRecovery: vi.fn(),
    rejectWalletOwnershipRecovery: vi.fn(),
    listWalletOwnershipEventsForAdmins: vi.fn(),
  },
}));

import { sdk } from "../_core/sdk";
import { persistentLedger } from "../persistent-ledger";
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
    vi.mocked(persistentLedger.getWalletBalance).mockResolvedValue({
      walletId: "wlt_anna",
      ledger: "100.00",
      held: "10.00",
      available: "90.00",
      currency: "INR",
    } as never);
    vi.mocked(persistentLedger.createTransfer).mockResolvedValue({
      id: "1",
      reference: "trf_test_1",
      sourceWalletId: "wlt_anna",
      destinationWalletId: "wlt_rohan",
      amount: "1.00",
      status: "COMPLETED",
    } as never);
    vi.mocked(persistentLedger.listWalletOwnershipRecoveryRequestsForAdmins).mockResolvedValue([{
      requestId: "91",
      walletId: "wlt_recovery",
      previousOwnerUserId: 7,
      previousOwnerName: "Previous owner",
      targetUserId: 44,
      targetUserName: "New owner",
      currentOwnerUserId: 7,
      currentOwnerName: "Previous owner",
      requestedByAdminId: 42,
      requestedByAdminName: "Operations admin",
      approvedByAdminId: null,
      approvedByAdminName: null,
      status: "PENDING_APPROVAL",
      reason: "Verified account recovery",
      rejectionReason: null,
      createdAt: "2026-12-04T09:00:00.000Z",
      approvedAt: null,
    }] as never);
    vi.mocked(persistentLedger.requestWalletOwnershipRecovery).mockResolvedValue({
      requestId: "92", walletId: "wlt_recovery", previousOwnerUserId: 7, targetUserId: 44, status: "PENDING_APPROVAL",
    } as never);
    vi.mocked(persistentLedger.approveWalletOwnershipRecovery).mockResolvedValue({
      requestId: "91", walletId: "wlt_recovery", status: "PENDING_RECIPIENT_CONFIRMATION",
    } as never);
    vi.mocked(persistentLedger.rejectWalletOwnershipRecovery).mockResolvedValue({
      requestId: "93", walletId: "wlt_recovery", status: "REJECTED",
    } as never);
    vi.mocked(persistentLedger.listWalletOwnershipEventsForAdmins).mockResolvedValue([{
      eventId: "94", walletId: "wlt_recovery", previousOwnerUserId: 7, previousOwnerName: "Previous owner",
      newOwnerUserId: 44, newOwnerName: "New owner", actorUserId: 42, actorName: "Operations admin",
      eventType: "RECOVERY_REQUESTED", recoveryRequestId: "92", reason: "Verified account recovery",
      createdAt: "2026-12-04T09:00:00.000Z",
    }] as never);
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

  it("derives wallet recovery actors from the signed administrator session", async () => {
    const queue = await fetch(`${baseUrl}/api/v1/ledger/wallet-ownership/recovery-requests`);
    expect(queue.status).toBe(200);
    expect(await queue.json()).toMatchObject({ data: [{ requestId: "91", status: "PENDING_APPROVAL" }] });
    expect(persistentLedger.listWalletOwnershipRecoveryRequestsForAdmins).toHaveBeenCalledWith();

    const requested = await fetch(`${baseUrl}/api/v1/ledger/wallet-ownership/recovery-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        walletId: "wlt_recovery", targetUserId: 44, reason: "Verified account recovery",
        actorUserId: 999, requestedByAdminId: 999,
      }),
    });
    expect(requested.status).toBe(201);
    expect(persistentLedger.requestWalletOwnershipRecovery)
      .toHaveBeenCalledWith(42, "wlt_recovery", 44, "Verified account recovery");

    const approved = await fetch(`${baseUrl}/api/v1/ledger/wallet-ownership/recovery-requests/91/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actorUserId: 999 }),
    });
    expect(approved.status).toBe(200);
    expect(persistentLedger.approveWalletOwnershipRecovery).toHaveBeenCalledWith(42, 91);

    const rejected = await fetch(`${baseUrl}/api/v1/ledger/wallet-ownership/recovery-requests/93/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Insufficient supporting evidence", actorUserId: 999 }),
    });
    expect(rejected.status).toBe(200);
    expect(persistentLedger.rejectWalletOwnershipRecovery)
      .toHaveBeenCalledWith(42, 93, "Insufficient supporting evidence");

    const audit = await fetch(`${baseUrl}/api/v1/ledger/wallet-ownership/events?walletId=wlt_recovery&limit=50`);
    expect(audit.status).toBe(200);
    expect(await audit.json()).toMatchObject({ data: [{ eventId: "94", actorUserId: 42 }] });
    expect(persistentLedger.listWalletOwnershipEventsForAdmins).toHaveBeenCalledWith("wlt_recovery", 50);

    const malformed = await fetch(`${baseUrl}/api/v1/ledger/wallet-ownership/recovery-requests/not-a-number/approve`, { method: "POST" });
    expect(malformed.status).toBe(400);
    expect(persistentLedger.approveWalletOwnershipRecovery).toHaveBeenCalledTimes(1);
  });

  it("rejects non-administrator users before invoking ledger services", async () => {
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 43, role: "user" } as never);
    const response = await fetch(`${baseUrl}/api/v1/ledger/wallets/wlt_anna/balance`);
    expect(response.status).toBe(403);
    expect(persistentLedger.getWalletBalance).not.toHaveBeenCalled();
  });

  it("fails closed when the platform session is invalid", async () => {
    vi.mocked(sdk.authenticateRequest).mockRejectedValue(new Error("invalid session"));
    const response = await fetch(`${baseUrl}/api/v1/ledger/transfers`);
    expect(response.status).toBe(401);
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
