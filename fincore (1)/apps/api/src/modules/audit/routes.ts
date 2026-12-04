import { Router } from "express";
import { store } from "../../store.js";
import { authenticate, requirePermission } from "../../common/middleware/security.js";
import { auditFilterSchema } from "../../common/validation/schemas.js";
import { validationError } from "../../common/errors/http.js";
import type { AuthenticatedRequest } from "../../types.js";

export const auditRouter = Router();

auditRouter.get("/audit-logs", authenticate, requirePermission("audit:read"), (request: AuthenticatedRequest, response) => {
  const result = auditFilterSchema.safeParse(request.query);
  if (!result.success) throw validationError(result.error);
  const { page, limit, action, actorId } = result.data;
  const filtered = store.auditLogs.filter((log) => (!action || log.action.includes(action)) && (!actorId || log.actorId === actorId));
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit).map((log) => ({ ...log, actor: log.actorId ? store.users.get(log.actorId)?.email ?? "unknown" : "system" }));
  response.json({ success: true, data: { items, page, limit, total: filtered.length } });
});

auditRouter.get("/investigations/ping", authenticate, requirePermission("operations:read"), (_request, response) => response.json({ success: true, data: { ok: true, capability: "operations:read" } }));
