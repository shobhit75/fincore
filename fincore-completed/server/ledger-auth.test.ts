import { expect, it } from "vitest";
import { appRouter } from "./routers";
import { permissionsForRoles } from "./access-control";

it("rejects unauthenticated and customer access to finance-only ledger procedures", async () => {
  const anonymous = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: null,
    roles: [],
    permissions: [],
  });
  await expect(anonymous.ledger.transfers()).rejects.toMatchObject({ code: "FORBIDDEN" });

  const customerRoles = ["customer"] as const;
  const customer = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: 123, role: "user" } as never,
    roles: [...customerRoles],
    permissions: permissionsForRoles(customerRoles),
  });
  await expect(customer.ledger.transfers()).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("allows operations analysts their read-only support and operational permissions but not finance administration", async () => {
  const roles = ["operations_analyst"] as const;
  const analyst = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: 124, role: "user" } as never,
    roles: [...roles],
    permissions: permissionsForRoles(roles),
  });
  await expect(analyst.accessControl.roles()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(analyst.accessControl.users()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(analyst.operations.reviewDispute({
    disputeId: "dsp_test", status: "UNDER_REVIEW", note: "Analyst cannot action this",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(analyst.risk.review({
    assessmentId: "risk_test", decision: "APPROVED", note: "Analyst cannot approve risk",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("allows finance administrators financial permissions but not platform administration", async () => {
  const roles = ["finance_admin"] as const;
  const finance = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: 125, role: "user" } as never,
    roles: [...roles],
    permissions: permissionsForRoles(roles),
  });
  await expect(finance.accessControl.roles()).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(finance.accessControl.assignRole({
    userId: 126, roleName: "support_agent", reason: "Should not grant access",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });
});

it("exposes the five-role permission catalogue only to platform administrators", async () => {
  const roles = ["platform_admin"] as const;
  const platformAdmin = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: 127, role: "admin" } as never,
    roles: [...roles],
    permissions: permissionsForRoles(roles),
  });
  const catalogue = await platformAdmin.accessControl.roles();
  expect(catalogue.map(role => role.roleName)).toEqual([
    "customer", "support_agent", "operations_analyst", "finance_admin", "platform_admin",
  ]);
});
