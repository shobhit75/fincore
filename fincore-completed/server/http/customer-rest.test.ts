import { createServer, type Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../_core/sdk", () => ({
  sdk: {
    authenticateRequest: vi.fn(),
    revokeRequestSession: vi.fn().mockResolvedValue(undefined),
    listRequestSessions: vi.fn(),
    revokeOtherRequestSession: vi.fn(),
    revokeAllOtherRequestSessions: vi.fn(),
  },
}));
vi.mock("../persistent-ledger", () => ({
  persistentLedger: {
    listWalletsForUser: vi.fn(),
    listTransfersForUser: vi.fn(),
    getWalletBalanceForUser: vi.fn(),
    getStatementForUser: vi.fn(),
    listBeneficiariesForUser: vi.fn(),
    listBeneficiaryRequestsForUser: vi.fn(),
    addBeneficiaryForUser: vi.fn(),
    acceptBeneficiaryRequestForUser: vi.fn(),
    rejectBeneficiaryRequestForUser: vi.fn(),
    listWalletOwnershipRecoveryRequestsForUser: vi.fn(),
    listWalletOwnershipEventsForUser: vi.fn(),
    confirmWalletOwnershipRecoveryForUser: vi.fn(),
    declineWalletOwnershipRecoveryForUser: vi.fn(),
    releaseWalletOwnershipForUser: vi.fn(),
    createTransfer: vi.fn(),
  },
}));

import { sdk } from "../_core/sdk";
import { persistentLedger } from "../persistent-ledger";
import { customerRestRouter } from "./customer-rest";

describe("customer REST API", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/v1", customerRestRouter);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind to a TCP port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sdk.authenticateRequest).mockResolvedValue({
      id: 41, role: "user", name: "Aarav Mehta", email: "aarav@example.test",
      openId: "private-oauth-subject",
    } as never);
    vi.mocked(sdk.listRequestSessions).mockResolvedValue([
      { sessionId: "11111111-1111-4111-8111-111111111111", issuedAt: new Date("2026-12-04T09:00:00.000Z"), expiresAt: new Date("2027-12-04T09:00:00.000Z"), isCurrent: true },
      { sessionId: "22222222-2222-4222-8222-222222222222", issuedAt: new Date("2026-12-03T09:00:00.000Z"), expiresAt: new Date("2027-12-03T09:00:00.000Z"), isCurrent: false },
    ] as never);
    vi.mocked(sdk.revokeOtherRequestSession).mockResolvedValue(true);
    vi.mocked(sdk.revokeAllOtherRequestSessions).mockResolvedValue(2);
    vi.mocked(persistentLedger.listTransfersForUser).mockResolvedValue([{
      id: "1",
      reference: "trf_customer_1",
      direction: "OUTGOING",
      walletId: "wlt_customer_1",
      amount: "5.00",
      status: "COMPLETED",
      createdAt: "2026-12-04T09:00:00.000Z",
    }] as never);
    vi.mocked(persistentLedger.listWalletsForUser).mockResolvedValue([{
      walletId: "wlt_customer_1",
      ledger: "100.00",
      held: "0.00",
      available: "100.00",
      currency: "INR",
    }] as never);
    vi.mocked(persistentLedger.getWalletBalanceForUser).mockResolvedValue({
      walletId: "wlt_customer_1",
      ledger: "100.00",
      held: "0.00",
      available: "100.00",
      currency: "INR",
    } as never);
    vi.mocked(persistentLedger.getStatementForUser).mockResolvedValue({
      walletId: "wlt_customer_1",
      lines: [],
    } as never);
    vi.mocked(persistentLedger.listBeneficiariesForUser).mockResolvedValue([] as never);
    vi.mocked(persistentLedger.listBeneficiaryRequestsForUser).mockResolvedValue([{
      requestId: "17",
      walletId: "wlt_customer_1",
      alias: "Rent",
      currency: "INR",
      requesterName: "Nisha",
      createdAt: "2026-12-04T09:00:00.000Z",
    }] as never);
    vi.mocked(persistentLedger.addBeneficiaryForUser).mockResolvedValue({
      userId: 41,
      walletId: "wlt_recipient_1",
      alias: "Rent",
      status: "PENDING",
      alreadyAdded: false,
      alreadyPending: false,
    } as never);
    vi.mocked(persistentLedger.acceptBeneficiaryRequestForUser).mockResolvedValue({
      requestId: "17", walletId: "wlt_customer_1", status: "ACTIVE", alreadyProcessed: false,
    } as never);
    vi.mocked(persistentLedger.rejectBeneficiaryRequestForUser).mockResolvedValue({
      requestId: "18", walletId: "wlt_customer_2", status: "REJECTED", alreadyProcessed: false,
    } as never);
    vi.mocked(persistentLedger.listWalletOwnershipRecoveryRequestsForUser).mockResolvedValue([{
      requestId: "31", walletId: "wlt_recovery_1", previousOwnerUserId: null,
      previousOwnerName: "Unassigned wallet", requestedByAdminName: "Operations",
      reason: "Customer wallet recovery", createdAt: "2026-12-04T09:00:00.000Z", approvedAt: "2026-12-04T09:05:00.000Z",
    }] as never);
    vi.mocked(persistentLedger.listWalletOwnershipEventsForUser).mockResolvedValue([{
      eventId: "32", walletId: "wlt_customer_1", previousOwnerUserId: null, newOwnerUserId: 41,
      eventType: "RECOVERED", reason: "Confirmed ownership", createdAt: "2026-12-04T09:10:00.000Z",
    }] as never);
    vi.mocked(persistentLedger.confirmWalletOwnershipRecoveryForUser).mockResolvedValue({
      requestId: "31", walletId: "wlt_recovery_1", userId: 41, completed: true,
    } as never);
    vi.mocked(persistentLedger.declineWalletOwnershipRecoveryForUser).mockResolvedValue({
      requestId: "33", walletId: "wlt_recovery_2", status: "REJECTED",
    } as never);
    vi.mocked(persistentLedger.releaseWalletOwnershipForUser).mockResolvedValue({
      walletId: "wlt_customer_1", released: true, previousOwnerUserId: 41,
    } as never);
    vi.mocked(persistentLedger.createTransfer).mockResolvedValue({
      id: "1",
      reference: "trf_customer_1",
      sourceWalletId: "wlt_customer_1",
      destinationWalletId: "wlt_recipient_1",
      amount: "5.00",
      status: "COMPLETED",
    } as never);
  });

  afterAll(async () => {
    if (!server) return;
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  it("clears the browser session cookie on customer logout", async () => {
    const response = await fetch(`${baseUrl}/api/v1/customer/logout`, { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { signedOut: true } });
    expect(response.headers.get("set-cookie")).toContain("webdev_app_session=");
    expect(response.headers.get("set-cookie")).toContain("Expires=");
    expect(sdk.revokeRequestSession).toHaveBeenCalledWith(expect.any(Object), 41);
  });

  it("lists only the authenticated customer's active sessions and marks the current session", async () => {
    const response = await fetch(`${baseUrl}/api/v1/customer/sessions`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toHaveLength(2);
    expect(body.data[0].isCurrent).toBe(true);
    expect(body.data[1].isCurrent).toBe(false);
    expect(JSON.stringify(body)).not.toContain("tokenHash");
    expect(sdk.listRequestSessions).toHaveBeenCalledWith(expect.any(Object), 41);
  });

  it("revokes one other session through a user-scoped endpoint", async () => {
    const sessionId = "22222222-2222-4222-8222-222222222222";
    const response = await fetch(`${baseUrl}/api/v1/customer/sessions/${sessionId}/revoke`, { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { revoked: true } });
    expect(sdk.revokeOtherRequestSession).toHaveBeenCalledWith(expect.any(Object), 41, sessionId);
  });

  it("rejects malformed session IDs before attempting revocation", async () => {
    const response = await fetch(`${baseUrl}/api/v1/customer/sessions/not-a-uuid/revoke`, { method: "POST" });
    expect(response.status).toBe(400);
    expect(sdk.revokeOtherRequestSession).not.toHaveBeenCalled();
  });

  it("revokes all other sessions while preserving the current session", async () => {
    const response = await fetch(`${baseUrl}/api/v1/customer/sessions/revoke-others`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: 999, currentSessionId: "attacker-controlled" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { revokedCount: 2 } });
    expect(sdk.revokeAllOtherRequestSessions).toHaveBeenCalledWith(expect.any(Object), 41);
  });

  it("returns a minimal customer session profile from the verified principal", async () => {
    const response = await fetch(`${baseUrl}/api/v1/customer/me`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      data: {
        id: "41",
        displayName: "Aarav Mehta",
        email: "aarav@example.test",
        role: "customer",
      },
    });
    expect(JSON.stringify(body)).not.toContain("private-oauth-subject");
  });

  it("uses the authenticated customer for wallet list, balance and statement reads", async () => {
    const list = await fetch(`${baseUrl}/api/v1/customer/wallets`);
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({ data: [{ walletId: "wlt_customer_1" }] });
    expect(persistentLedger.listWalletsForUser).toHaveBeenCalledWith(41);

    const balance = await fetch(`${baseUrl}/api/v1/customer/wallets/wlt_customer_1/balance`);
    expect(balance.status).toBe(200);
    expect(persistentLedger.getWalletBalanceForUser).toHaveBeenCalledWith(41, "wlt_customer_1");

    const statement = await fetch(`${baseUrl}/api/v1/customer/wallets/wlt_customer_1/statement`);
    expect(statement.status).toBe(200);
    expect(persistentLedger.getStatementForUser).toHaveBeenCalledWith(41, "wlt_customer_1");
  });

  it("lists only transfers associated with the authenticated customer's owned wallets", async () => {
    const response = await fetch(`${baseUrl}/api/v1/customer/transfers`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [{ reference: "trf_customer_1", direction: "OUTGOING", walletId: "wlt_customer_1" }],
    });
    expect(persistentLedger.listTransfersForUser).toHaveBeenCalledWith(41);
  });

  it("scopes beneficiary requests and recipient decisions to the authenticated wallet owner", async () => {
    const list = await fetch(`${baseUrl}/api/v1/customer/beneficiaries`);
    expect(list.status).toBe(200);
    expect(persistentLedger.listBeneficiariesForUser).toHaveBeenCalledWith(41);

    const created = await fetch(`${baseUrl}/api/v1/customer/beneficiaries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ walletId: "wlt_recipient_1", alias: "Rent", userId: 999 }),
    });
    expect(created.status).toBe(201);
    expect(persistentLedger.addBeneficiaryForUser).toHaveBeenCalledWith(41, "wlt_recipient_1", "Rent");

    const requests = await fetch(`${baseUrl}/api/v1/customer/beneficiary-requests`);
    expect(requests.status).toBe(200);
    expect(await requests.json()).toMatchObject({
      data: [{ requestId: "17", walletId: "wlt_customer_1", requesterName: "Nisha" }],
    });
    expect(persistentLedger.listBeneficiaryRequestsForUser).toHaveBeenCalledWith(41);

    const approved = await fetch(`${baseUrl}/api/v1/customer/beneficiary-requests/17/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipientUserId: 999 }),
    });
    expect(approved.status).toBe(200);
    expect(persistentLedger.acceptBeneficiaryRequestForUser).toHaveBeenCalledWith(41, 17);

    const rejected = await fetch(`${baseUrl}/api/v1/customer/beneficiary-requests/18/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipientUserId: 999 }),
    });
    expect(rejected.status).toBe(200);
    expect(persistentLedger.rejectBeneficiaryRequestForUser).toHaveBeenCalledWith(41, 18);

    const malformed = await fetch(`${baseUrl}/api/v1/customer/beneficiary-requests/0/approve`, { method: "POST" });
    expect(malformed.status).toBe(400);
    expect(persistentLedger.acceptBeneficiaryRequestForUser).toHaveBeenCalledTimes(1);
  });

  it("scopes wallet recovery confirmation, release and audit history to the signed-in customer", async () => {
    const requests = await fetch(`${baseUrl}/api/v1/customer/wallet-ownership/recovery-requests`);
    expect(requests.status).toBe(200);
    expect(await requests.json()).toMatchObject({
      data: [{ requestId: "31", walletId: "wlt_recovery_1", previousOwnerName: "Unassigned wallet" }],
    });
    expect(persistentLedger.listWalletOwnershipRecoveryRequestsForUser).toHaveBeenCalledWith(41);

    const history = await fetch(`${baseUrl}/api/v1/customer/wallet-ownership/history`);
    expect(history.status).toBe(200);
    expect(persistentLedger.listWalletOwnershipEventsForUser).toHaveBeenCalledWith(41);

    const confirmed = await fetch(`${baseUrl}/api/v1/customer/wallet-ownership/recovery-requests/31/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: 999 }),
    });
    expect(confirmed.status).toBe(200);
    expect(persistentLedger.confirmWalletOwnershipRecoveryForUser).toHaveBeenCalledWith(41, 31);

    const declined = await fetch(`${baseUrl}/api/v1/customer/wallet-ownership/recovery-requests/33/decline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "I did not request this wallet", userId: 999 }),
    });
    expect(declined.status).toBe(200);
    expect(persistentLedger.declineWalletOwnershipRecoveryForUser)
      .toHaveBeenCalledWith(41, 33, "I did not request this wallet");

    const released = await fetch(`${baseUrl}/api/v1/customer/wallets/wlt_customer_1/release`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Closing an empty wallet", userId: 999 }),
    });
    expect(released.status).toBe(200);
    expect(persistentLedger.releaseWalletOwnershipForUser)
      .toHaveBeenCalledWith(41, "wlt_customer_1", "Closing an empty wallet");

    const malformed = await fetch(`${baseUrl}/api/v1/customer/wallet-ownership/recovery-requests/0/confirm`, { method: "POST" });
    expect(malformed.status).toBe(400);
    expect(persistentLedger.confirmWalletOwnershipRecoveryForUser).toHaveBeenCalledTimes(1);
  });

  it("requires Idempotency-Key and overrides client-supplied principal/owner IDs", async () => {
    const body = {
      sourceWalletId: "wlt_customer_1",
      destinationWalletId: "wlt_recipient_1",
      amount: "5.00",
      principalId: "999",
      ownerUserId: 999,
    };
    const missing = await fetch(`${baseUrl}/api/v1/customer/transfers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(missing.status).toBe(400);
    expect(persistentLedger.createTransfer).not.toHaveBeenCalled();

    const numericAmount = await fetch(`${baseUrl}/api/v1/customer/transfers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "customer-rest-numeric-amount" },
      body: JSON.stringify({ ...body, amount: 5.25 }),
    });
    expect(numericAmount.status).toBe(400);
    expect(persistentLedger.createTransfer).not.toHaveBeenCalled();

    const response = await fetch(`${baseUrl}/api/v1/customer/transfers`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "customer-rest-1" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      data: { id: "1", reference: "trf_customer_1", amount: "5.00", status: "COMPLETED" },
    });
    expect(persistentLedger.createTransfer).toHaveBeenCalledWith({
      sourceWalletId: "wlt_customer_1",
      destinationWalletId: "wlt_recipient_1",
      amount: "5.00",
      principalId: "41",
      ownerUserId: 41,
      idempotencyKey: "customer-rest-1",
    });
  });

  it("rejects anonymous, administrator and cron principals before data access", async () => {
    vi.mocked(sdk.authenticateRequest).mockRejectedValue(new Error("invalid session"));
    const anonymous = await fetch(`${baseUrl}/api/v1/customer/wallets`);
    expect(anonymous.status).toBe(401);

    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: 1, role: "admin" } as never);
    const administrator = await fetch(`${baseUrl}/api/v1/customer/wallets`);
    expect(administrator.status).toBe(403);

    vi.mocked(sdk.authenticateRequest).mockResolvedValue({ id: -1, role: "user", isCron: true } as never);
    const cron = await fetch(`${baseUrl}/api/v1/customer/wallets`);
    expect(cron.status).toBe(403);

    expect(persistentLedger.listWalletsForUser).not.toHaveBeenCalled();
  });
});
