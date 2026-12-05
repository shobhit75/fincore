import { UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { AccessPermission } from "../access-control";
import { hasStaffRole, isCustomerOnly } from "../access-control";
import type { TrpcContext } from "./context";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async ({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const protectedProcedure = t.procedure.use(requireUser);

const requireCustomer = t.middleware(async ({ ctx, next }) => {
  if (!ctx.user || ctx.user.role !== "user" || ctx.user.id < 1 || !isCustomerOnly(ctx.roles ?? [])) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Customer access is required" });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export const customerProcedure = t.procedure.use(requireCustomer);

export function permissionProcedure(permission: AccessPermission) {
  return t.procedure.use(t.middleware(async ({ ctx, next }) => {
    if (!ctx.user || !ctx.permissions?.includes(permission)) {
      throw new TRPCError({ code: "FORBIDDEN", message: `Permission required: ${permission}` });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }));
}

export function staffPermissionProcedure(permission: AccessPermission) {
  return t.procedure.use(t.middleware(async ({ ctx, next }) => {
    if (!ctx.user || !hasStaffRole(ctx.roles ?? []) || !ctx.permissions?.includes(permission)) {
      throw new TRPCError({ code: "FORBIDDEN", message: `Staff permission required: ${permission}` });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }));
}

export const platformAdminProcedure = permissionProcedure("platform:write");
// Compatibility name retained for platform-only wallet ownership procedures.
export const adminProcedure = platformAdminProcedure;
