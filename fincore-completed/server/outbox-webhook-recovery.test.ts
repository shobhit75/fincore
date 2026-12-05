import { afterEach, expect, it, vi } from "vitest";
import { appRouter } from "./routers";
import { permissionsForRoles, type AccessRole } from "./access-control";

const { retryMock, listMock } = vi.hoisted(() => ({
  retryMock: vi.fn(),
  listMock: vi.fn(),
}));
vi.mock("./payment-operations", () => ({
  paymentOperations: {
    retryOutboundWebhookDeadLetter: retryMock,
    listOutboundWebhookDeliveries: listMock,
  },
}));

afterEach(() => vi.clearAllMocks());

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

it("lists signed webhook delivery metadata only for an administrator", async () => {
  listMock.mockResolvedValue([{ id: "12", eventType: "transfer.completed", status: "DEAD_LETTER", attemptCount: 8 }]);
  const caller = appRouter.createCaller(context({ id: 17, role: "admin" }));
  await expect(caller.operations.outboundWebhookDeliveries()).resolves.toHaveLength(1);
  expect(listMock).toHaveBeenCalledWith(100);
});

it("requeues a webhook dead letter using the authenticated administrator as actor", async () => {
  retryMock.mockResolvedValue({ id: "12", status: "PENDING" });
  const caller = appRouter.createCaller(context({ id: 17, role: "admin" }));
  await expect(caller.operations.retryOutboundWebhookDeadLetter({
    deliveryId: "12",
    note: "Receiver recovered and retry endpoint verified",
  })).resolves.toEqual({ id: "12", status: "PENDING" });
  expect(retryMock).toHaveBeenCalledWith(17, "12", "Receiver recovered and retry endpoint verified");
});

it("rejects customer and anonymous callers before reading or retrying webhook deliveries", async () => {
  const customer = appRouter.createCaller(context({ id: 18, role: "user" }));
  await expect(customer.operations.outboundWebhookDeliveries()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(customer.operations.retryOutboundWebhookDeadLetter({
    deliveryId: "12",
    note: "Should not execute",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });

  const anonymous = appRouter.createCaller(context(null));
  await expect(anonymous.operations.outboundWebhookDeliveries()).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(listMock).not.toHaveBeenCalled();
  expect(retryMock).not.toHaveBeenCalled();
});

it("validates delivery ID and reason before calling recovery", async () => {
  const caller = appRouter.createCaller(context({ id: 17, role: "admin" }));
  await expect(caller.operations.retryOutboundWebhookDeadLetter({
    deliveryId: "",
    note: "Valid-looking reason",
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(caller.operations.retryOutboundWebhookDeadLetter({
    deliveryId: "12",
    note: "  ",
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(retryMock).not.toHaveBeenCalled();
});
