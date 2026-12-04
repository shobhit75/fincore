import { describe, expect, it } from "vitest";
import { LedgerEngine, LedgerError } from "./ledger";

describe("ledger and transfer engine", () => {
  it("rejects an unbalanced posting", () => {
    const engine = new LedgerEngine([{ walletId: "a", openingBalance: "1000" }]);
    expect(() => engine.post("BROKEN", "broken-1", [
      { accountId: 1, type: "DEBIT", amount: 100n },
      { accountId: 5, type: "CREDIT", amount: 99n },
    ])).toThrow("Unbalanced posting");
  });

  it("allows at most one of two concurrent transfers to spend the same balance", async () => {
    const engine = new LedgerEngine([{ walletId: "a", openingBalance: "1000" }, { walletId: "b" }, { walletId: "c" }]);
    const results = await Promise.allSettled([
      engine.createTransfer({ principalId: "test", idempotencyKey: "one", sourceWalletId: "a", destinationWalletId: "b", amount: "800" }),
      engine.createTransfer({ principalId: "test", idempotencyKey: "two", sourceWalletId: "a", destinationWalletId: "c", amount: "800" }),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(engine.getWalletBalance("a").available).toBe("200");
    expect(engine.integrity().balancedTransactions).toBe(true);
  });

  it("returns the original result for the same idempotency key and conflicts on changed payload", async () => {
    const engine = new LedgerEngine([{ walletId: "a", openingBalance: "1000" }, { walletId: "b" }]);
    const input = { principalId: "test", idempotencyKey: "same", sourceWalletId: "a", destinationWalletId: "b", amount: "100", reason: "invoice" };
    const first = await engine.createTransfer(input);
    const second = await engine.createTransfer(input);
    expect(second.id).toBe(first.id);
    expect(engine.listTransfers()).toHaveLength(1);
    await expect(engine.createTransfer({ ...input, amount: "101" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("keeps opposite-direction transfers safe and deadlock-free", async () => {
    const engine = new LedgerEngine([{ walletId: "a", openingBalance: "1000" }, { walletId: "b", openingBalance: "1000" }]);
    const results = await Promise.all([
      engine.createTransfer({ principalId: "test", idempotencyKey: "ab", sourceWalletId: "a", destinationWalletId: "b", amount: "800" }),
      engine.createTransfer({ principalId: "test", idempotencyKey: "ba", sourceWalletId: "b", destinationWalletId: "a", amount: "800" }),
    ]);
    expect(results).toHaveLength(2);
    expect(engine.integrity().balancedTransactions).toBe(true);
  });

  it("subtracts active holds from available balance without posting entries", () => {
    const engine = new LedgerEngine([{ walletId: "a", openingBalance: "1000" }]);
    engine.createHold("a", "250", "review");
    expect(engine.getWalletBalance("a")).toMatchObject({ ledger: "1000", held: "250", available: "750" });
  });

  it("creates a compensating reversal and does not duplicate financial history", async () => {
    const engine = new LedgerEngine([{ walletId: "a", openingBalance: "1000" }, { walletId: "b" }]);
    const transfer = await engine.createTransfer({ principalId: "test", idempotencyKey: "rev", sourceWalletId: "a", destinationWalletId: "b", amount: "100" });
    expect(engine.reverseTransfer(transfer.id, "duplicate").status).toBe("REVERSED");
    expect(() => engine.reverseTransfer(transfer.id, "again")).toThrow(LedgerError);
    expect(engine.getWalletBalance("a").available).toBe("1000");
    expect(engine.getWalletBalance("b").available).toBe("0");
  });
});
