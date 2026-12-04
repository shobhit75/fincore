import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, publicProcedure, router } from "./_core/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { LedgerError, ledger } from "./ledger";

const transferInput = z.object({
  idempotencyKey: z.string().min(1).max(255),
  sourceWalletId: z.string().min(1),
  destinationWalletId: z.string().min(1),
  amount: z.union([z.string(), z.number()]),
  reason: z.string().max(255).optional(),
});

function domainError(error: unknown): never {
  if (error instanceof LedgerError) {
    const code = error.code === "CONFLICT" ? "CONFLICT" : error.code === "NOT_FOUND" ? "NOT_FOUND" : error.code === "INSUFFICIENT_FUNDS" ? "BAD_REQUEST" : "BAD_REQUEST";
    throw new TRPCError({ code, message: error.message });
  }
  throw error;
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  ledger: router({
    integrity: adminProcedure.query(() => ledger.integrity()),
    balance: adminProcedure.input(z.object({ walletId: z.string().min(1) })).query(({ input }) => {
      try { return ledger.getWalletBalance(input.walletId); } catch (error) { return domainError(error); }
    }),
    statement: adminProcedure.input(z.object({ walletId: z.string().min(1) })).query(({ input }) => {
      try { return ledger.getStatement(input.walletId); } catch (error) { return domainError(error); }
    }),
    transfers: adminProcedure.query(() => ledger.listTransfers()),
    transfer: adminProcedure.input(transferInput).mutation(async ({ input, ctx }) => {
      try { return await ledger.createTransfer({ ...input, principalId: ctx.user.id }); } catch (error) { return domainError(error); }
    }),
    getTransfer: adminProcedure.input(z.object({ id: z.string().min(1) })).query(({ input }) => {
      try { return ledger.getTransfer(input.id); } catch (error) { return domainError(error); }
    }),
    cancel: adminProcedure.input(z.object({ id: z.string().min(1) })).mutation(({ input }) => {
      try { return ledger.cancelTransfer(input.id); } catch (error) { return domainError(error); }
    }),
    reverse: adminProcedure.input(z.object({ id: z.string().min(1), reason: z.string().min(1).max(255) })).mutation(({ input }) => {
      try { return ledger.reverseTransfer(input.id, input.reason); } catch (error) { return domainError(error); }
    }),
    hold: adminProcedure.input(z.object({ walletId: z.string().min(1), amount: z.union([z.string(), z.number()]), reason: z.string().max(255).optional() })).mutation(({ input }) => {
      try { return ledger.createHold(input.walletId, input.amount, input.reason); } catch (error) { return domainError(error); }
    }),
    releaseHold: adminProcedure.input(z.object({ id: z.string().min(1) })).mutation(({ input }) => {
      try { return ledger.releaseHold(input.id); } catch (error) { return domainError(error); }
    }),
  }),
});

export type AppRouter = typeof appRouter;
