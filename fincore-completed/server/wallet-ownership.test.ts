import { afterEach, expect, it, vi } from "vitest";
import type { PoolConnection } from "mysql2/promise";
import { appRouter } from "./routers";
import { assertWalletOwnership, persistentLedger } from "./persistent-ledger";

afterEach(() => {
  vi.restoreAllMocks();
});

const context = (user: unknown) => ({
  req: {} as never,
  res: {} as never,
  user: user as never,
});

it("binds customer wallet operations to the authenticated user, never a client-supplied owner id", async () => {
  const wallet = {
    walletId: "wlt_customer_1",
    status: "ACTIVE",
    ledger: "120.00",
    held: "5.00",
    available: "115.00",
    currency: "INR",
  };
  const statement = {
    walletId: "wlt_customer_1",
    currency: "INR",
    openingBalance: "0",
    closingBalance: "120",
    availableBalance: "115",
    lines: [],
  };
  const transfer = {
    id: "1",
    reference: "trf_test",
    sourceWalletId: "wlt_customer_1",
    destinationWalletId: "wlt_recipient",
    amount: "1.00",
    reason: "test",
    status: "COMPLETED",
    ledgerTransactionId: "99",
    createdAt: new Date().toISOString(),
    idempotencyKey: "idem-test",
  };

  const beneficiary = {
    walletId: "wlt_recipient",
    alias: "Recipient",
    currency: "INR",
    status: "ACTIVE",
    createdAt: new Date().toISOString(),
  };
  const beneficiariesSpy = vi.spyOn(persistentLedger, "listBeneficiariesForUser").mockResolvedValue([beneficiary] as never);
  const addBeneficiarySpy = vi.spyOn(persistentLedger, "addBeneficiaryForUser").mockResolvedValue({
    userId: 41, walletId: "wlt_recipient", alias: "Recipient", alreadyAdded: false,
  } as never);
  const beneficiaryRequestsSpy = vi.spyOn(persistentLedger, "listBeneficiaryRequestsForUser").mockResolvedValue([{
    requestId: "7", walletId: "wlt_customer_1", alias: "Requested wallet", currency: "INR",
    requesterName: "Customer", createdAt: new Date().toISOString(),
  }] as never);
  const acceptBeneficiarySpy = vi.spyOn(persistentLedger, "acceptBeneficiaryRequestForUser").mockResolvedValue({
    requestId: "7", walletId: "wlt_customer_1", status: "ACTIVE", alreadyProcessed: false,
  } as never);
  const rejectBeneficiarySpy = vi.spyOn(persistentLedger, "rejectBeneficiaryRequestForUser").mockResolvedValue({
    requestId: "8", walletId: "wlt_customer_2", status: "REJECTED", alreadyProcessed: false,
  } as never);
  const recoveryRequestsSpy = vi.spyOn(persistentLedger, "listWalletOwnershipRecoveryRequestsForUser").mockResolvedValue([{
    requestId: "21", walletId: "wlt_customer_1", previousOwnerUserId: null,
    previousOwnerName: "Unassigned wallet", requestedByAdminName: "Operations admin",
    reason: "Approved identity recovery", createdAt: new Date().toISOString(), approvedAt: new Date().toISOString(),
  }] as never);
  const ownershipHistorySpy = vi.spyOn(persistentLedger, "listWalletOwnershipEventsForUser").mockResolvedValue([] as never);
  const confirmOwnershipSpy = vi.spyOn(persistentLedger, "confirmWalletOwnershipRecoveryForUser").mockResolvedValue({
    requestId: "21", walletId: "wlt_customer_1", userId: 41, completed: true,
  } as never);
  const declineOwnershipSpy = vi.spyOn(persistentLedger, "declineWalletOwnershipRecoveryForUser").mockResolvedValue({
    requestId: "22", walletId: "wlt_customer_2", status: "REJECTED",
  } as never);
  const releaseOwnershipSpy = vi.spyOn(persistentLedger, "releaseWalletOwnershipForUser").mockResolvedValue({
    walletId: "wlt_customer_1", released: true, previousOwnerUserId: 41,
  } as never);
  const transfersSpy = vi.spyOn(persistentLedger, "listTransfersForUser").mockResolvedValue([transfer] as never);
  const listSpy = vi.spyOn(persistentLedger, "listWalletsForUser").mockResolvedValue([wallet] as never);
  const balanceSpy = vi.spyOn(persistentLedger, "getWalletBalanceForUser").mockResolvedValue(wallet as never);
  const statementSpy = vi.spyOn(persistentLedger, "getStatementForUser").mockResolvedValue(statement as never);
  const transferSpy = vi.spyOn(persistentLedger, "createTransfer").mockResolvedValue(transfer as never);

  const caller = appRouter.createCaller(context({ id: 41, role: "user" }));

  expect(await caller.wallet.beneficiaries()).toEqual([beneficiary]);
  await caller.wallet.addBeneficiary({ walletId: "wlt_recipient", alias: "Recipient" });
  expect(await caller.wallet.beneficiaryRequests()).toHaveLength(1);
  await caller.wallet.approveBeneficiaryRequest({ requestId: 7 });
  await caller.wallet.rejectBeneficiaryRequest({ requestId: 8 });
  expect(await caller.wallet.ownershipRecoveryRequests()).toHaveLength(1);
  expect(await caller.wallet.ownershipHistory()).toEqual([]);
  await caller.wallet.confirmOwnershipRecovery({ requestId: 21 });
  await caller.wallet.declineOwnershipRecovery({ requestId: 22, reason: "Not my wallet" });
  await caller.wallet.releaseOwnership({ walletId: "wlt_customer_1", reason: "Closing empty wallet" });
  expect(await caller.wallet.list()).toEqual([wallet]);
  expect(await caller.wallet.transfers()).toEqual([transfer]);
  expect(await caller.wallet.balance({ walletId: "wlt_customer_1" })).toEqual(wallet);
  expect(await caller.wallet.statement({ walletId: "wlt_customer_1" })).toEqual(statement);
  await caller.wallet.transfer({
    idempotencyKey: "idem-test",
    sourceWalletId: "wlt_customer_1",
    destinationWalletId: "wlt_recipient",
    amount: "1.00",
    reason: "test",
  });
  await expect(caller.wallet.transfer({
    idempotencyKey: "idem-numeric",
    sourceWalletId: "wlt_customer_1",
    destinationWalletId: "wlt_recipient",
    amount: 1.25,
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });

  expect(transferSpy).toHaveBeenCalledTimes(1);
  expect(beneficiariesSpy).toHaveBeenCalledWith(41);
  expect(addBeneficiarySpy).toHaveBeenCalledWith(41, "wlt_recipient", "Recipient");
  expect(beneficiaryRequestsSpy).toHaveBeenCalledWith(41);
  expect(acceptBeneficiarySpy).toHaveBeenCalledWith(41, 7);
  expect(rejectBeneficiarySpy).toHaveBeenCalledWith(41, 8);
  expect(recoveryRequestsSpy).toHaveBeenCalledWith(41);
  expect(ownershipHistorySpy).toHaveBeenCalledWith(41);
  expect(confirmOwnershipSpy).toHaveBeenCalledWith(41, 21);
  expect(declineOwnershipSpy).toHaveBeenCalledWith(41, 22, "Not my wallet");
  expect(releaseOwnershipSpy).toHaveBeenCalledWith(41, "wlt_customer_1", "Closing empty wallet");
  expect(listSpy).toHaveBeenCalledWith(41);
  expect(transfersSpy).toHaveBeenCalledWith(41);
  expect(balanceSpy).toHaveBeenCalledWith(41, "wlt_customer_1");
  expect(statementSpy).toHaveBeenCalledWith(41, "wlt_customer_1");
  expect(transferSpy).toHaveBeenCalledWith({
    idempotencyKey: "idem-test",
    sourceWalletId: "wlt_customer_1",
    destinationWalletId: "wlt_recipient",
    amount: "1.00",
    reason: "test",
    principalId: "41",
    ownerUserId: 41,
  });
});

it("rejects anonymous customer wallet access and keeps provisioning admin-only", async () => {
  const anonymous = appRouter.createCaller(context(null));
  await expect(anonymous.wallet.list()).rejects.toMatchObject({ code: "FORBIDDEN" });

  const customer = appRouter.createCaller(context({ id: 41, role: "user" }));
  const administrator = appRouter.createCaller(context({ id: 1, role: "admin" }));
  const cron = appRouter.createCaller(context({ id: -1, role: "user" }));
  await expect(administrator.wallet.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(cron.wallet.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(customer.administration.walletOwnership.requestRecovery({
    walletId: "wlt_someone_else", targetUserId: 42, reason: "Recovery request",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });

  await expect(customer.administration.walletOwnership.assign({
    userId: 42,
    walletId: "wlt_someone_else",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("keeps wallet recovery controls administrator-only and derives the audit actor from context", async () => {
  const assignSpy = vi.spyOn(persistentLedger, "assignWalletOwner").mockResolvedValue({
    userId: 44, walletId: "wlt_recovery", assigned: true, alreadyAssigned: false,
  } as never);
  const queueSpy = vi.spyOn(persistentLedger, "listWalletOwnershipRecoveryRequestsForAdmins").mockResolvedValue([] as never);
  const requestSpy = vi.spyOn(persistentLedger, "requestWalletOwnershipRecovery").mockResolvedValue({
    requestId: "91", walletId: "wlt_recovery", previousOwnerUserId: 7, targetUserId: 44, status: "PENDING_APPROVAL",
  } as never);
  const approveSpy = vi.spyOn(persistentLedger, "approveWalletOwnershipRecovery").mockResolvedValue({
    requestId: "91", walletId: "wlt_recovery", status: "PENDING_RECIPIENT_CONFIRMATION",
  } as never);
  const rejectSpy = vi.spyOn(persistentLedger, "rejectWalletOwnershipRecovery").mockResolvedValue({
    requestId: "92", walletId: "wlt_recovery", status: "REJECTED",
  } as never);
  const eventsSpy = vi.spyOn(persistentLedger, "listWalletOwnershipEventsForAdmins").mockResolvedValue([] as never);

  const administrator = appRouter.createCaller(context({ id: 9, role: "admin" }));
  await administrator.administration.walletOwnership.assign({
    userId: 44,
    walletId: "wlt_recovery",
    reason: "Initial customer provisioning",
  });
  expect(await administrator.administration.walletOwnership.recoveryRequests()).toEqual([]);
  await administrator.administration.walletOwnership.requestRecovery({
    walletId: "wlt_recovery",
    targetUserId: 44,
    reason: "Verified identity recovery",
  });
  await administrator.administration.walletOwnership.approveRecovery({ requestId: 91 });
  await administrator.administration.walletOwnership.rejectRecovery({
    requestId: 92,
    reason: "Supporting evidence is incomplete",
  });
  await administrator.administration.walletOwnership.events({ walletId: "wlt_recovery", limit: 25 });

  expect(assignSpy).toHaveBeenCalledWith(9, 44, "wlt_recovery", "Initial customer provisioning");
  expect(queueSpy).toHaveBeenCalledWith();
  expect(requestSpy).toHaveBeenCalledWith(9, "wlt_recovery", 44, "Verified identity recovery");
  expect(approveSpy).toHaveBeenCalledWith(9, 91);
  expect(rejectSpy).toHaveBeenCalledWith(9, 92, "Supporting evidence is incomplete");
  expect(eventsSpy).toHaveBeenCalledWith("wlt_recovery", 25);

  const customer = appRouter.createCaller(context({ id: 44, role: "user" }));
  await expect(customer.administration.walletOwnership.recoveryRequests())
    .rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(customer.administration.walletOwnership.events({ walletId: "wlt_recovery" }))
    .rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("uses a parameterized ownership query and fails closed for unowned or non-owned wallets", async () => {
  const query = vi.fn().mockResolvedValue([[{ id: 7 }], []]);
  const connection = { query } as unknown as PoolConnection;

  await expect(assertWalletOwnership(connection, 41, "wlt_customer_1")).resolves.toBeUndefined();
  expect(query).toHaveBeenCalledWith(
    "SELECT id FROM wallet_owners WHERE user_id = ? AND wallet_id = ? LIMIT 1",
    [41, "wlt_customer_1"],
  );

  query.mockResolvedValueOnce([[], []]);
  await expect(assertWalletOwnership(connection, 42, "wlt_customer_1"))
    .rejects.toMatchObject({ code: "NOT_FOUND", message: "Wallet not found" });
});
