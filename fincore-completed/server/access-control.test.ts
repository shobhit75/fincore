import { describe, expect, it } from "vitest";
import {
  ACCESS_ROLE_NAMES,
  ROLE_PERMISSIONS,
  hasAccessPermission,
  hasStaffRole,
  isCustomerOnly,
  permissionsForRoles,
} from "./access-control";

describe("canonical five-role access-control matrix", () => {
  it("retains all five Project 2 roles", () => {
    expect(ACCESS_ROLE_NAMES).toEqual([
      "customer", "support_agent", "operations_analyst", "finance_admin", "platform_admin",
    ]);
  });

  it("preserves the original customer and support permission grants", () => {
    expect(ROLE_PERMISSIONS.customer).toEqual([
      "customer:read", "customer:write", "wallet:read", "beneficiary:read", "beneficiary:write",
    ]);
    expect(ROLE_PERMISSIONS.support_agent).toEqual([
      "customer:read", "wallet:read", "beneficiary:read",
    ]);
  });

  it("keeps support read-only", () => {
    expect(hasAccessPermission(["support_agent"], "customer:read")).toBe(true);
    expect(hasAccessPermission(["support_agent"], "beneficiary:read")).toBe(true);
    expect(hasAccessPermission(["support_agent"], "finance:write")).toBe(false);
    expect(hasAccessPermission(["support_agent"], "platform:write")).toBe(false);
  });

  it("limits operations analysts to operational visibility and advisory assessment", () => {
    expect(hasAccessPermission(["operations_analyst"], "operations:read")).toBe(true);
    expect(hasAccessPermission(["operations_analyst"], "audit:read")).toBe(true);
    expect(hasAccessPermission(["operations_analyst"], "risk:assess")).toBe(true);
    expect(hasAccessPermission(["operations_analyst"], "risk:review")).toBe(false);
    expect(hasAccessPermission(["operations_analyst"], "finance:write")).toBe(false);
  });

  it("allows finance admins to review finance without platform control", () => {
    expect(hasAccessPermission(["finance_admin"], "finance:read")).toBe(true);
    expect(hasAccessPermission(["finance_admin"], "finance:write")).toBe(true);
    expect(hasAccessPermission(["finance_admin"], "risk:assess")).toBe(true);
    expect(hasAccessPermission(["finance_admin"], "risk:review")).toBe(true);
    expect(hasAccessPermission(["finance_admin"], "ownership:manage")).toBe(false);
    expect(hasAccessPermission(["finance_admin"], "platform:write")).toBe(false);
  });

  it("gives platform admins the full permission matrix", () => {
    expect(permissionsForRoles(["platform_admin"])).toEqual([...ROLE_PERMISSIONS.platform_admin].sort());
  });

  it("keeps customer and staff accounts mutually exclusive at the authorization layer", () => {
    expect(isCustomerOnly(["customer"])).toBe(true);
    expect(isCustomerOnly(["support_agent"])).toBe(false);
    expect(isCustomerOnly(["customer", "support_agent"])).toBe(false);
    expect(hasStaffRole(["customer"])).toBe(false);
    expect(hasStaffRole(["finance_admin"])).toBe(true);
  });
});
