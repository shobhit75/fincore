import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { persistentLedger } from "./persistent-ledger";

const databaseAvailable = Boolean(process.env.DATABASE_URL);

describe.skipIf(!databaseAvailable)("MySQL persistent ledger integration", () => {
  it("persists a transfer once, returns its idempotent result, and reverses with a balanced compensating posting", async () => {
    const principalId = `ledger-integration-${randomUUID()}`;
    const idempotencyKey = `idem-${randomUUID()}`;
    const beforeSource = await persistentLedger.getWalletBalance("wlt_anna");
    const beforeDestination = await persistentLedger.getWalletBalance("wlt_rohan");
    const input = {
      principalId,
      idempotencyKey,
      sourceWalletId: "wlt_anna",
      destinationWalletId: "wlt_rohan",
      amount: "0.0100",
      reason: "MySQL integration test",
    };

    const first = await persistentLedger.createTransfer(input);
    const retry = await persistentLedger.createTransfer(input);
    expect(retry.id).toBe(first.id);
    expect(retry.reference).toBe(first.reference);

    const afterSource = await persistentLedger.getWalletBalance("wlt_anna");
    const afterDestination = await persistentLedger.getWalletBalance("wlt_rohan");
    expect(Number(beforeSource.ledger) - Number(afterSource.ledger)).toBeCloseTo(0.01, 4);
    expect(Number(afterDestination.ledger) - Number(beforeDestination.ledger)).toBeCloseTo(0.01, 4);

    await expect(persistentLedger.createTransfer({ ...input, amount: "0.0200" }))
      .rejects.toMatchObject({ code: "CONFLICT" });

    const reversed = await persistentLedger.reverseTransfer(first.id, "integration test compensation");
    expect(reversed.status).toBe("REVERSED");
    const finalSource = await persistentLedger.getWalletBalance("wlt_anna");
    const finalDestination = await persistentLedger.getWalletBalance("wlt_rohan");
    expect(finalSource.ledger).toBe(beforeSource.ledger);
    expect(finalDestination.ledger).toBe(beforeDestination.ledger);
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
  });

  it("serializes concurrent retries with the same idempotency key", async () => {
    const principalId = `ledger-concurrency-${randomUUID()}`;
    const input = {
      principalId,
      idempotencyKey: `idem-${randomUUID()}`,
      sourceWalletId: "wlt_anna",
      destinationWalletId: "wlt_nisha",
      amount: "0.0100",
      reason: "concurrent idempotency test",
    };
    const [first, second] = await Promise.all([
      persistentLedger.createTransfer(input),
      persistentLedger.createTransfer(input),
    ]);
    expect(first.id).toBe(second.id);
    expect(first.reference).toBe(second.reference);
    await persistentLedger.reverseTransfer(first.id, "concurrency test compensation");
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
  });
});
