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
