import { Router } from "express";
import { store } from "../../store.js";
import { HttpError, validationError } from "../../common/errors/http.js";
import { authenticate, isOwner, requireConfirmation, requireCsrf, requirePermission } from "../../common/middleware/security.js";
import { beneficiaryCreateSchema, beneficiaryPatchSchema, paginationSchema } from "../../common/validation/schemas.js";
import type { AuthenticatedRequest } from "../../types.js";

export const beneficiaryRouter = Router();
function parse<T>(schema: { safeParse: (value: unknown) => any }, value: unknown): T { const result = schema.safeParse(value); if (!result.success) throw validationError(result.error); return result.data as T; }
function visible(beneficiary: { id: string; name: string; walletId: string; status: string; createdAt: string; updatedAt: string }) { return beneficiary; }

beneficiaryRouter.post("/", authenticate, requireCsrf, requirePermission("beneficiary:write"), (request: AuthenticatedRequest, response) => {
  const input = parse<{ name: string; walletId: string }>(beneficiaryCreateSchema, request.body);
  const wallet = store.wallets.get(input.walletId);
  if (!wallet || !isOwner(wallet.customerId, request)) throw new HttpError(404, "NOT_FOUND", "Wallet not found");
  const beneficiary = store.addBeneficiary(request.auth!.user.id, input.name, input.walletId);
  store.audit(request.auth!.user.id, "BENEFICIARY_CREATED", "beneficiary", beneficiary.id, request.requestId, { walletId: input.walletId });
  response.status(201).json({ success: true, data: visible(beneficiary) });
});

beneficiaryRouter.get("/", authenticate, requirePermission("beneficiary:read"), (request: AuthenticatedRequest, response) => {
  const { page, limit } = parse<{ page: number; limit: number }>(paginationSchema, request.query);
  const items = [...store.beneficiaries.values()].filter((beneficiary) => isOwner(beneficiary.customerId, request));
  const start = (page - 1) * limit;
  response.json({ success: true, data: { items: items.slice(start, start + limit).map(visible), page, limit, total: items.length } });
});

beneficiaryRouter.get("/:id", authenticate, requirePermission("beneficiary:read"), (request: AuthenticatedRequest, response) => {
  const beneficiary = store.beneficiaries.get(String(request.params.id));
  if (!beneficiary || !isOwner(beneficiary.customerId, request)) throw new HttpError(404, "NOT_FOUND", "Beneficiary not found");
  response.json({ success: true, data: visible(beneficiary) });
});

beneficiaryRouter.patch("/:id", authenticate, requireCsrf, requirePermission("beneficiary:write"), (request: AuthenticatedRequest, response) => {
  const beneficiary = store.beneficiaries.get(String(request.params.id));
  if (!beneficiary || !isOwner(beneficiary.customerId, request)) throw new HttpError(404, "NOT_FOUND", "Beneficiary not found");
  const input = parse<{ name?: string; status?: "ACTIVE" | "DISABLED" }>(beneficiaryPatchSchema, request.body);
  Object.assign(beneficiary, input, { updatedAt: store.now() });
  store.audit(request.auth!.user.id, "BENEFICIARY_UPDATED", "beneficiary", beneficiary.id, request.requestId, { fields: Object.keys(input) });
  response.json({ success: true, data: visible(beneficiary) });
});

beneficiaryRouter.delete("/:id", authenticate, requireCsrf, requirePermission("beneficiary:write"), requireConfirmation, (request: AuthenticatedRequest, response) => {
  const beneficiary = store.beneficiaries.get(String(request.params.id));
  if (!beneficiary || !isOwner(beneficiary.customerId, request)) throw new HttpError(404, "NOT_FOUND", "Beneficiary not found");
  beneficiary.status = "DISABLED";
  beneficiary.updatedAt = store.now();
  store.audit(request.auth!.user.id, "BENEFICIARY_DISABLED", "beneficiary", beneficiary.id, request.requestId, {});
  response.json({ success: true, data: { id: beneficiary.id, status: beneficiary.status } });
});
