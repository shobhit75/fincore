export const ACCESS_ROLE_NAMES = [
  "customer",
  "support_agent",
  "operations_analyst",
  "finance_admin",
  "platform_admin",
] as const;

export type AccessRole = (typeof ACCESS_ROLE_NAMES)[number];

export const ACCESS_PERMISSIONS = [
  "customer:read",
  "customer:write",
  "wallet:read",
  "beneficiary:read",
  "beneficiary:write",
  "audit:read",
  "operations:read",
  "risk:read",
  "risk:assess",
  "risk:review",
  "finance:read",
  "finance:write",
  "operations:manage",
  "ownership:manage",
  "platform:write",
] as const;

export type AccessPermission = (typeof ACCESS_PERMISSIONS)[number];

/** Canonical permission matrix derived from the Project 2 role design. */
export const ROLE_PERMISSIONS: Record<AccessRole, readonly AccessPermission[]> = {
  customer: [
    "customer:read",
    "customer:write",
    "wallet:read",
    "beneficiary:read",
    "beneficiary:write",
  ],
  support_agent: [
    "customer:read",
    "wallet:read",
    "beneficiary:read",
  ],
  operations_analyst: [
    "customer:read",
    "wallet:read",
    "audit:read",
    "operations:read",
    "risk:read",
    "risk:assess",
  ],
  finance_admin: [
    "customer:read",
    "wallet:read",
    "audit:read",
    "operations:read",
    "risk:read",
    "risk:assess",
    "risk:review",
    "finance:read",
    "finance:write",
    "operations:manage",
  ],
  platform_admin: [...ACCESS_PERMISSIONS],
};

const STAFF_ROLES = new Set<AccessRole>([
  "support_agent",
  "operations_analyst",
  "finance_admin",
  "platform_admin",
]);

export function isAccessRole(value: string): value is AccessRole {
  return (ACCESS_ROLE_NAMES as readonly string[]).includes(value);
}

export function isStaffRole(role: string): role is Exclude<AccessRole, "customer"> {
  return isAccessRole(role) && STAFF_ROLES.has(role as AccessRole);
}

export function permissionsForRoles(roles: readonly string[]): AccessPermission[] {
  const permissions = new Set<AccessPermission>();
  for (const role of roles) {
    if (!isAccessRole(role)) continue;
    for (const permission of ROLE_PERMISSIONS[role]) permissions.add(permission);
  }
  return [...permissions].sort();
}

export function hasAccessPermission(
  roles: readonly string[],
  permission: AccessPermission,
): boolean {
  return permissionsForRoles(roles).includes(permission);
}

export function hasStaffRole(roles: readonly string[]): boolean {
  return roles.some(isStaffRole);
}

export function isCustomerOnly(roles: readonly string[]): boolean {
  return roles.includes("customer") && !hasStaffRole(roles);
}
