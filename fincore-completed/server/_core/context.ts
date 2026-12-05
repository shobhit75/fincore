import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import type { AccessPermission, AccessRole } from "../access-control";
import { permissionsForRoles } from "../access-control";
import { getUserAccessRoles } from "../db";
import { sdk } from "./sdk";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  roles: AccessRole[];
  permissions: AccessPermission[];
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;
  let roles: AccessRole[] = [];
  let permissions: AccessPermission[] = [];

  try {
    user = await sdk.authenticateRequest(opts.req);
    if (user.id > 0) {
      // authenticateRequest has already ensured a default role for new OAuth accounts.
      roles = await getUserAccessRoles(user.id);
      permissions = permissionsForRoles(roles);
      if (roles.length === 0) throw new Error("No active access role is assigned");
    }
  } catch {
    // Session or role-store failures fail closed for protected procedures.
    user = null;
    roles = [];
    permissions = [];
  }

  return { req: opts.req, res: opts.res, user, roles, permissions };
}
