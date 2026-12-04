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

  it("rolls back an insufficient-funds debit and leaves its idempotency key reusable", async () => {
    const principalId = `ledger-rollback-${randomUUID()}`;
    const idempotencyKey = `idem-rollback-${randomUUID()}`;
    const sourceWalletId = "wlt_anna";
    const destinationWalletId = "wlt_rohan";
    const beforeSource = await persistentLedger.getWalletBalance(sourceWalletId);
    const beforeDestination = await persistentLedger.getWalletBalance(destinationWalletId);
    const rejectedInput = {
      principalId,
      idempotencyKey,
      sourceWalletId,
      destinationWalletId,
      amount: "999999999.00",
      reason: "rollback regression",
    };

    await expect(persistentLedger.createTransfer(rejectedInput))
      .rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });

    expect(await persistentLedger.getWalletBalance(sourceWalletId)).toMatchObject({
      ledger: beforeSource.ledger,
      held: beforeSource.held,
      available: beforeSource.available,
    });
    expect(await persistentLedger.getWalletBalance(destinationWalletId)).toMatchObject({
      ledger: beforeDestination.ledger,
      held: beforeDestination.held,
      available: beforeDestination.available,
    });
    expect((await persistentLedger.listTransfers()).some((transfer) => transfer.idempotencyKey === idempotencyKey))
      .toBe(false);

    // Reuse the same key with a corrected request. This proves the rejected
    // transaction did not commit an IN_PROGRESS idempotency claim.
    const accepted = await persistentLedger.createTransfer({
      ...rejectedInput,
      amount: "0.0100",
      reason: "corrected retry after rollback",
    });
    expect(accepted.status).toBe("COMPLETED");
    expect(accepted.idempotencyKey).toBe(idempotencyKey);

    await persistentLedger.reverseTransfer(accepted.id, "rollback regression compensation");
    expect(await persistentLedger.getWalletBalance(sourceWalletId)).toMatchObject({
      ledger: beforeSource.ledger,
      held: beforeSource.held,
      available: beforeSource.available,
    });
    expect(await persistentLedger.getWalletBalance(destinationWalletId)).toMatchObject({
      ledger: beforeDestination.ledger,
      held: beforeDestination.held,
      available: beforeDestination.available,
    });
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
  it("lists, reserves, and releases persistent wallet holds", async () => {
    const walletId = "wlt_anna";
    const before = await persistentLedger.getWalletBalance(walletId);
    const hold = await persistentLedger.createHold(walletId, "0.0100", "hold integration test");
    expect(hold.status).toBe("ACTIVE");

    const listed = await persistentLedger.listHolds();
    expect(listed).toContainEqual(expect.objectContaining({
      id: hold.id,
      walletId,
      amount: "0.01",
      status: "ACTIVE",
      reason: "hold integration test",
    }));

    const reserved = await persistentLedger.getWalletBalance(walletId);
    expect(Number(reserved.held) - Number(before.held)).toBeCloseTo(0.01, 4);
    expect(Number(before.available) - Number(reserved.available)).toBeCloseTo(0.01, 4);

    await persistentLedger.releaseHold(hold.id);
    const released = await persistentLedger.getWalletBalance(walletId);
    expect(released.held).toBe(before.held);
    expect(released.available).toBe(before.available);
    expect((await persistentLedger.listHolds()).find((item) => item.id === hold.id)?.status).toBe("RELEASED");
  });

  it("derives a read-only risk assessment and payment-operations snapshot from ledger records", async () => {
    const input = {
      principalId: `risk-ops-test-${randomUUID()}`,
      idempotencyKey: `idem-${randomUUID()}`,
      sourceWalletId: "wlt_anna",
      destinationWalletId: "wlt_ishaan",
      amount: "0.0100",
      reason: "risk and operations integration test",
    };
    const transfer = await persistentLedger.createTransfer(input);
    const beforeIntegrity = await persistentLedger.integrity();

    const assessments = await persistentLedger.listRiskAssessments(100);
    const assessment = assessments.find((item) => item.transferId === transfer.id);
    expect(assessment).toBeDefined();
    expect(assessment?.reference).toBe(transfer.reference);
    expect(assessment?.ruleVersion).toBe("RV-2026.12-demo");
    expect(assessment?.score).toBeGreaterThanOrEqual(0);
    expect(assessment?.score).toBeLessThanOrEqual(1);
    expect(["LOW", "MEDIUM", "HIGH"]).toContain(assessment?.band);
    expect(assessment?.limitations.length).toBeGreaterThan(0);

    const previousDispatcherFlag = process.env.FINCORE_OUTBOX_ENABLED;
    try {
      delete process.env.FINCORE_OUTBOX_ENABLED;
      const disabledSnapshot = await persistentLedger.getOperationsSnapshot();
      expect(disabledSnapshot.paymentIntents).toBeGreaterThan(0);
      expect(disabledSnapshot.transfers.some((item) => item.id === transfer.id)).toBe(true);
      expect(disabledSnapshot.recentOutbox.some((event) => event.aggregateId === transfer.id)).toBe(true);
      expect(disabledSnapshot.providerRails).toBe("NOT_CONNECTED");
      expect(disabledSnapshot.webhookDispatcher).toBe("DISABLED");

      process.env.FINCORE_OUTBOX_ENABLED = "true";
      const enabledSnapshot = await persistentLedger.getOperationsSnapshot();
      expect(enabledSnapshot.webhookDispatcher).toBe("ENABLED");
    } finally {
      if (previousDispatcherFlag === undefined) delete process.env.FINCORE_OUTBOX_ENABLED;
      else process.env.FINCORE_OUTBOX_ENABLED = previousDispatcherFlag;
    }
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(beforeIntegrity.balancedTransactions);

    await persistentLedger.reverseTransfer(transfer.id, "risk and operations test compensation");
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
  });

});
