import { randomUUID } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import { paymentService, type SandboxWebhookEvent } from "./payment-service";
import { persistentLedger } from "./persistent-ledger";

const databaseAvailable = Boolean(process.env.DATABASE_URL);

describe.skipIf(!databaseAvailable)("MySQL sandbox payment integration", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const walletId = `test_pay_${suffix}`;
  const openId = `sandbox-payment-${suffix}`;
  const adminOpenId = `sandbox-payment-admin-${suffix}`;
  let userId: number | undefined;
  let adminId: number | undefined;
  const paymentReferences: string[] = [];
  const eventIds: string[] = [];

  afterAll(async () => {
    if (!process.env.DATABASE_URL) return;
    const pool = await getSqlPool();
    if (!pool) return;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      if (paymentReferences.length > 0) {
        const placeholders = paymentReferences.map(() => "?").join(", ");
        await connection.execute(
          `DELETE FROM outbox_events WHERE aggregate_id IN (${placeholders})`,
          paymentReferences,
        );
        await connection.execute(
          `DELETE FROM provider_webhook_events WHERE payment_reference IN (${placeholders})`,
          paymentReferences,
        );
        await connection.execute(
          `DELETE FROM payment_intents WHERE reference IN (${placeholders})`,
          paymentReferences,
        );
        const ledgerReferences = paymentReferences.map((reference) => `deposit:${reference}`);
        const ledgerPlaceholders = ledgerReferences.map(() => "?").join(", ");
        await connection.execute(
          `DELETE FROM ledger_entries WHERE transaction_id IN (SELECT id FROM ledger_transactions WHERE reference IN (${ledgerPlaceholders}))`,
          ledgerReferences,
        );
        await connection.execute(
          `DELETE FROM ledger_transactions WHERE reference IN (${ledgerPlaceholders})`,
          ledgerReferences,
        );
      }
      if (eventIds.length > 0) {
        const placeholders = eventIds.map(() => "?").join(", ");
        await connection.execute(
          `DELETE FROM provider_webhook_events WHERE provider = 'sandbox' AND provider_event_id IN (${placeholders})`,
          eventIds,
        );
      }
      // Immutable ownership history references this isolated wallet and its
      // actors, so keep the UUID fixture rows as audit evidence.

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  });

  it("credits once for a signed success event, deduplicates retries, and leaves failures unposted", async () => {
    // Run the normal startup initializer before adding an isolated test wallet.
    await persistentLedger.integrity();
    const pool = await getSqlPool();
    if (!pool) throw new Error("DATABASE_URL is set but the MySQL pool is unavailable");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [userInsert] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Sandbox payment test', 'user', NOW(), NOW(), NOW())",
        [openId],
      );
      userId = Number(userInsert.insertId);
      const [adminInsert] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Sandbox payment admin', 'admin', NOW(), NOW(), NOW())",
        [adminOpenId],
      );
      adminId = Number(adminInsert.insertId);
      await connection.execute(
        "INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status) VALUES (?, ?, 'LIABILITY', 'INR', 'ACTIVE')",
        [walletId, `wallet:${walletId}`],
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    if (!userId || !adminId) throw new Error("Test customer/admin fixture was not created");
    await persistentLedger.assignWalletOwner(adminId, userId, walletId, "Initial sandbox payment wallet assignment");
    const before = await persistentLedger.getWalletBalanceForUser(userId, walletId);
    expect(before.ledger).toBe("0");

    const idempotencyKey = `topup-${suffix}`;
    const first = await paymentService.createPaymentIntent(userId, walletId, "12.3400", idempotencyKey);
    paymentReferences.push(first.reference);
    const retry = await paymentService.createPaymentIntent(userId, walletId, "12.34", idempotencyKey);
    expect(retry.reference).toBe(first.reference);
    expect(retry.providerPaymentId).toBe(first.providerPaymentId);
    await expect(paymentService.createPaymentIntent(userId, walletId, "13.00", idempotencyKey))
      .rejects.toMatchObject({ code: "CONFLICT" });

    const successEvent: SandboxWebhookEvent = {
      id: `evt_success_${suffix}`,
      type: "payment.succeeded",
      data: {
        payment_id: first.providerPaymentId,
        payment_reference: first.reference,
        amount: "12.34",
        currency: "INR",
      },
    };
    eventIds.push(successEvent.id);
    const successBody = Buffer.from(JSON.stringify(successEvent));
    const applied = await paymentService.processSandboxWebhook(successEvent, successBody);
    expect(applied).toMatchObject({
      duplicate: false,
      processingStatus: "PROCESSED",
      paymentReference: first.reference,
      paymentStatus: "SUCCEEDED",
    });

    const duplicate = await paymentService.processSandboxWebhook(successEvent, successBody);
    expect(duplicate).toMatchObject({
      eventId: successEvent.id,
      duplicate: true,
      processingStatus: "PROCESSED",
    });

    const after = await persistentLedger.getWalletBalanceForUser(userId, walletId);
    expect(after.ledger).toBe("12.34");
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);

    const changedEvent = { ...successEvent, data: { ...successEvent.data, amount: "99.00" } };
    await expect(paymentService.processSandboxWebhook(
      changedEvent,
      Buffer.from(JSON.stringify(changedEvent)),
    )).rejects.toMatchObject({ code: "CONFLICT" });

    const failed = await paymentService.createPaymentIntent(userId, walletId, "3.00", `failed-${suffix}`);
    paymentReferences.push(failed.reference);
    const failedEvent: SandboxWebhookEvent = {
      id: `evt_failed_${suffix}`,
      type: "payment.failed",
      data: {
        payment_id: failed.providerPaymentId,
        payment_reference: failed.reference,
        amount: "3.00",
        currency: "INR",
      },
    };
    eventIds.push(failedEvent.id);
    const failureResult = await paymentService.processSandboxWebhook(failedEvent, Buffer.from(JSON.stringify(failedEvent)));
    expect(failureResult).toMatchObject({ processingStatus: "PROCESSED", paymentStatus: "FAILED" });
    expect((await paymentService.listPaymentIntents(userId, walletId)).find((item) => item.reference === failed.reference)?.status)
      .toBe("FAILED");
    expect((await persistentLedger.getWalletBalanceForUser(userId, walletId)).ledger).toBe("12.34");
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
  });
});
