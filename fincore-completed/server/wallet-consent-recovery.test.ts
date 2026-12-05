import { afterEach, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { permissionsForRoles, type AccessRole } from "./access-control";
import { persistentLedger } from "./persistent-ledger";

afterEach(() => vi.restoreAllMocks());

const context = (user: unknown) => {
  const principal = user as { role?: string } | null;
  const roles: AccessRole[] = !principal ? []
    : principal.role === "admin" ? ["platform_admin"] : ["customer"];
  return {
    req: {} as never,
    res: {} as never,
    user: user as never,
    roles,
    permissions: permissionsForRoles(roles),
  };
};

it("binds customer consent and recovery actions to the authenticated customer", async () => {
  const listRequests = vi.spyOn(persistentLedger, "listBeneficiaryRequestsForUser").mockResolvedValue([] as never);
  const accept = vi.spyOn(persistentLedger, "acceptBeneficiaryRequestForUser").mockResolvedValue({ status: "ACTIVE" } as never);
  const reject = vi.spyOn(persistentLedger, "rejectBeneficiaryRequestForUser").mockResolvedValue({ status: "REJECTED" } as never);
  const recoveryRequests = vi.spyOn(persistentLedger, "listWalletOwnershipRecoveryRequestsForUser").mockResolvedValue([] as never);
  const history = vi.spyOn(persistentLedger, "listWalletOwnershipEventsForUser").mockResolvedValue([] as never);
  const confirm = vi.spyOn(persistentLedger, "confirmWalletOwnershipRecoveryForUser").mockResolvedValue({ completed: true } as never);
  const decline = vi.spyOn(persistentLedger, "declineWalletOwnershipRecoveryForUser").mockResolvedValue({ status: "REJECTED" } as never);
  const release = vi.spyOn(persistentLedger, "releaseWalletOwnershipForUser").mockResolvedValue({ released: true } as never);

  const caller = appRouter.createCaller(context({ id: 41, role: "user" }));
  await caller.wallet.beneficiaryRequests();
  await caller.wallet.approveBeneficiaryRequest({ requestId: 12 });
  await caller.wallet.rejectBeneficiaryRequest({ requestId: 13 });
  await caller.wallet.ownershipRecoveryRequests();
  await caller.wallet.ownershipHistory();
  await caller.wallet.confirmOwnershipRecovery({ requestId: 14 });
  await caller.wallet.declineOwnershipRecovery({ requestId: 15, reason: "Not my wallet" });
  await caller.wallet.releaseOwnership({ walletId: "wlt_release", reason: "Closing unused wallet" });

  expect(listRequests).toHaveBeenCalledWith(41);
  expect(accept).toHaveBeenCalledWith(41, 12);
  expect(reject).toHaveBeenCalledWith(41, 13);
  expect(recoveryRequests).toHaveBeenCalledWith(41);
  expect(history).toHaveBeenCalledWith(41);
  expect(confirm).toHaveBeenCalledWith(41, 14);
  expect(decline).toHaveBeenCalledWith(41, 15, "Not my wallet");
  expect(release).toHaveBeenCalledWith(41, "wlt_release", "Closing unused wallet");
});

it("uses the authenticated administrator as the maker/checker actor", async () => {
  const assign = vi.spyOn(persistentLedger, "assignWalletOwner").mockResolvedValue({ assigned: true } as never);
  const requests = vi.spyOn(persistentLedger, "listWalletOwnershipRecoveryRequestsForAdmins").mockResolvedValue([] as never);
  const createRecovery = vi.spyOn(persistentLedger, "requestWalletOwnershipRecovery").mockResolvedValue({ status: "PENDING_APPROVAL" } as never);
  const approve = vi.spyOn(persistentLedger, "approveWalletOwnershipRecovery").mockResolvedValue({ status: "PENDING_RECIPIENT_CONFIRMATION" } as never);
  const reject = vi.spyOn(persistentLedger, "rejectWalletOwnershipRecovery").mockResolvedValue({ status: "REJECTED" } as never);
  const events = vi.spyOn(persistentLedger, "listWalletOwnershipEventsForAdmins").mockResolvedValue([] as never);

  const caller = appRouter.createCaller(context({ id: 17, role: "admin" }));
  await caller.administration.walletOwnership.assign({
    userId: 41, walletId: "wlt_new", reason: "Verified initial wallet assignment",
  });
  await caller.administration.walletOwnership.recoveryRequests();
  await caller.administration.walletOwnership.requestRecovery({
    walletId: "wlt_old", targetUserId: 42, reason: "Verified ownership recovery",
  });
  await caller.administration.walletOwnership.approveRecovery({ requestId: 21 });
  await caller.administration.walletOwnership.rejectRecovery({ requestId: 22, reason: "Evidence did not match" });
  await caller.administration.walletOwnership.events({ walletId: "wlt_old", limit: 25 });

  expect(assign).toHaveBeenCalledWith(17, 41, "wlt_new", "Verified initial wallet assignment");
  expect(requests).toHaveBeenCalledWith();
  expect(createRecovery).toHaveBeenCalledWith(17, "wlt_old", 42, "Verified ownership recovery");
  expect(approve).toHaveBeenCalledWith(17, 21);
  expect(reject).toHaveBeenCalledWith(17, 22, "Evidence did not match");
  expect(events).toHaveBeenCalledWith("wlt_old", 25);
});

it("does not expose administrator recovery actions to customers or anonymous callers", async () => {
  const admin = vi.spyOn(persistentLedger, "requestWalletOwnershipRecovery");
  const customer = appRouter.createCaller(context({ id: 41, role: "user" }));
  const anonymous = appRouter.createCaller(context(null));

  await expect(customer.administration.walletOwnership.requestRecovery({
    walletId: "wlt_1", targetUserId: 42, reason: "Unauthorized customer attempt",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(anonymous.administration.walletOwnership.recoveryRequests())
    .rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(admin).not.toHaveBeenCalled();
});
