import { Router } from "express";
import { store } from "../../store.js";
import { authenticate, requireCsrf, requirePermission } from "../../common/middleware/security.js";
import { profilePatchSchema } from "../../common/validation/schemas.js";
import { validationError } from "../../common/errors/http.js";
import type { AuthenticatedRequest } from "../../types.js";

export const customerRouter = Router();
function parse<T>(schema: { safeParse: (value: unknown) => any }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(result.error);
  return result.data as T;
}

customerRouter.get("/me", authenticate, requirePermission("customer:read"), (request: AuthenticatedRequest, response) => {
  const profile = store.profiles.get(request.auth!.user.id)!;
  response.json({ success: true, data: { id: profile.id, userId: profile.userId, fullName: profile.fullName, phone: profile.phone, mfaEnabled: profile.mfaEnabled, email: request.auth!.user.email, roles: request.auth!.user.roles } });
});

customerRouter.patch("/me", authenticate, requireCsrf, requirePermission("customer:write"), (request: AuthenticatedRequest, response) => {
  const input = parse<{ fullName?: string; phone?: string }>(profilePatchSchema, request.body);
  const profile = store.profiles.get(request.auth!.user.id)!;
  Object.assign(profile, input, { updatedAt: store.now() });
  store.audit(request.auth!.user.id, "CUSTOMER_PROFILE_UPDATED", "customer_profile", profile.id, request.requestId, { fields: Object.keys(input) });
  response.json({ success: true, data: { fullName: profile.fullName, phone: profile.phone, updatedAt: profile.updatedAt } });
});
