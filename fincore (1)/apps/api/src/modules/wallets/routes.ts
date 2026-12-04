import { Router } from "express";
import { store } from "../../store.js";
import { authenticate, isOwner, requirePermission } from "../../common/middleware/security.js";
import { HttpError } from "../../common/errors/http.js";
import type { AuthenticatedRequest } from "../../types.js";

export const walletRouter = Router();

function present(walletId: string) {
  const wallet = store.wallets.get(walletId);
  if (!wallet) throw new HttpError(404, "NOT_FOUND", "Wallet not found");
  const limit = store.walletLimits.get(wallet.id)!;
  return { id: wallet.id, currency: wallet.currency, status: wallet.status, createdAt: wallet.createdAt, limits: { perTransferLimit: limit.perTransferLimit, dailyLimit: limit.dailyLimit } };
}

walletRouter.get("/", authenticate, requirePermission("wallet:read"), (request: AuthenticatedRequest, response) => {
  const wallets = [...store.wallets.values()].filter((wallet) => isOwner(wallet.customerId, request)).map((wallet) => present(wallet.id));
  response.json({ success: true, data: { items: wallets, page: 1, limit: wallets.length, total: wallets.length } });
});

walletRouter.get("/:id", authenticate, requirePermission("wallet:read"), (request: AuthenticatedRequest, response) => {
  const wallet = store.wallets.get(String(request.params.id));
  if (!wallet || !isOwner(wallet.customerId, request)) throw new HttpError(404, "NOT_FOUND", "Wallet not found");
  response.json({ success: true, data: present(wallet.id) });
});

walletRouter.get("/:id/balance", authenticate, requirePermission("wallet:read"), (request: AuthenticatedRequest, response) => {
  const wallet = store.wallets.get(String(request.params.id));
  if (!wallet || !isOwner(wallet.customerId, request)) throw new HttpError(404, "NOT_FOUND", "Wallet not found");
  response.json({ success: true, data: { walletId: wallet.id, currency: wallet.currency, available: null, held: null, source: "ledger-project-3", message: "Balance is read-only until the Project 3 ledger is connected" } });
});
