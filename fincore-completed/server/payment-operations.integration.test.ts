import { randomUUID } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { afterAll, describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import { paymentOperations } from "./payment-operations";
import { paymentService, type SandboxWebhookEvent } from "./payment-service";
import { dispatchOutboxBatch, processOutboxDeliveryBatch } from "./outbox-worker";
import { persistentLedger } from "./persistent-ledger";

const databaseAvailable = Boolean(process.env.DATABASE_URL);

describe.skipIf(!databaseAvailable)("MySQL payment operations integration", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const walletId = `test_ops_${suffix}`;
  const customerOpenId = `payment-ops-customer-${suffix}`;
  const adminOpenId = `payment-ops-admin-${suffix}`;
  let customerId: number | undefined;
  let adminId: number | undefined;
  let paymentReference: string | undefined;
  let failedPaymentReference: string | undefined;
  let failedWebhookEventId: string | undefined;
  let refundReference: string | undefined;
  let disputeReference: string | undefined;
  let reconciliationReferences: string[] = [];
  let webhookEventId: string | undefined;

  afterAll(async () => {
    const pool = await getSqlPool();
    if (!pool) return;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      if (reconciliationReferences.length) {
        const runMarks = reconciliationReferences.map(() => "?").join(", ");
        const [runRows] = await connection.query<(RowDataPacket & { id: number; batch_id: number })[]>(
          `SELECT id, batch_id FROM reconciliation_runs WHERE reference IN (${runMarks})`,
          reconciliationReferences,
        );
        if (runRows.length) {
          const ids = runRows.map((row) => row.id);
          const marks = ids.map(() => "?").join(", ");
          await connection.execute(`DELETE FROM reconciliation_items WHERE run_id IN (${marks})`, ids);
          await connection.execute(`DELETE FROM reconciliation_runs WHERE id IN (${marks})`, ids);
          const batches = [...new Set(runRows.map((row) => row.batch_id))];
          const batchMarks = batches.map(() => "?").join(", ");
          await connection.execute(`DELETE FROM provider_settlement_records WHERE batch_id IN (${batchMarks})`, batches);
          await connection.execute(`DELETE FROM provider_settlement_batches WHERE id IN (${batchMarks})`, batches);
        }
      }
      if (disputeReference) {
        const [disputes] = await connection.query<(RowDataPacket & { id: number })[]>(
          "SELECT id FROM disputes WHERE reference = ?", [disputeReference],
        );
        if (disputes[0]) {
          await connection.execute("DELETE FROM dispute_events WHERE dispute_id = ?", [disputes[0].id]);
          await connection.execute("DELETE FROM disputes WHERE id = ?", [disputes[0].id]);
        }
      }
      if (refundReference) await connection.execute("DELETE FROM refunds WHERE reference = ?", [refundReference]);
      if (paymentReference || failedPaymentReference) {
        const paymentReferences = [paymentReference, failedPaymentReference].filter((value): value is string => Boolean(value));
        const aggregateRefs = [...paymentReferences, ...(refundReference ? [refundReference] : []), ...(disputeReference ? [disputeReference] : []), ...reconciliationReferences];
        const marks = aggregateRefs.map(() => "?").join(", ");
        const [eventRows] = await connection.query<(RowDataPacket & { id: number })[]>(
          `SELECT id FROM outbox_events WHERE aggregate_id IN (${marks})`, aggregateRefs,
        );
        const deliveryIds = eventRows.map((row) => row.id);
        if (deliveryIds.length) {
          const dmarks = deliveryIds.map(() => "?").join(", ");
          const [deliveryRows] = await connection.query<(RowDataPacket & { id: number })[]>(
            `SELECT id FROM outbox_deliveries WHERE outbox_event_id IN (${dmarks})`, deliveryIds,
          );
          const notificationIds = deliveryRows.map((row) => row.id);
          if (notificationIds.length) {
            const nmarks = notificationIds.map(() => "?").join(", ");
            await connection.execute(`DELETE FROM notifications WHERE delivery_id IN (${nmarks})`, notificationIds);
            await connection.execute(`DELETE FROM outbox_deliveries WHERE id IN (${nmarks})`, notificationIds);
          }
          await connection.execute(`DELETE FROM outbox_events WHERE id IN (${dmarks})`, deliveryIds);
        }
        const webhookIds = [webhookEventId, failedWebhookEventId].filter((value): value is string => Boolean(value));
        if (webhookIds.length) {
          const webhookMarks = webhookIds.map(() => "?").join(", ");
          await connection.execute(`DELETE FROM provider_webhook_events WHERE provider = 'sandbox' AND provider_event_id IN (${webhookMarks})`, webhookIds);
        }
        const paymentMarks = paymentReferences.map(() => "?").join(", ");
        await connection.execute(`DELETE FROM payment_intents WHERE reference IN (${paymentMarks})`, paymentReferences);
        const ledgerRefs = [`deposit:${paymentReference}`, ...(refundReference ? [`refund:${refundReference}`] : [])];
        const ledgerMarks = ledgerRefs.map(() => "?").join(", ");
        const [txRows] = await connection.query<(RowDataPacket & { id: number })[]>(
          `SELECT id FROM ledger_transactions WHERE reference IN (${ledgerMarks})`, ledgerRefs,
        );
        const txIds = txRows.map((row) => row.id);
        if (txIds.length) {
          const tmarks = txIds.map(() => "?").join(", ");
          await connection.execute(`DELETE FROM ledger_entries WHERE transaction_id IN (${tmarks})`, txIds);
          await connection.execute(`DELETE FROM ledger_transactions WHERE id IN (${tmarks})`, txIds);
        }
      }
      if (customerId && adminId) {
        await connection.execute(
          "DELETE FROM operations_audit_events WHERE actor_user_id IN (?, ?)",
          [customerId, adminId],
        );
      }
      await connection.execute("DELETE FROM wallet_owners WHERE wallet_id = ?", [walletId]);
      await connection.execute("DELETE FROM ledger_accounts WHERE wallet_id = ?", [walletId]);
      if (customerId) await connection.execute("DELETE FROM users WHERE id = ?", [customerId]);
      if (adminId) await connection.execute("DELETE FROM users WHERE id = ?", [adminId]);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  });

  it("posts idempotent partial refunds, audits dispute decisions, and reconciles sandbox settlement rows", async () => {
    await persistentLedger.integrity();
    const pool = await getSqlPool();
    if (!pool) throw new Error("DATABASE_URL is set but MySQL pool is unavailable");
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [customer] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Payment ops customer', 'user', NOW(), NOW(), NOW())",
        [customerOpenId],
      );
      customerId = Number(customer.insertId);
      const [admin] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Payment ops admin', 'admin', NOW(), NOW(), NOW())",
        [adminOpenId],
      );
      adminId = Number(admin.insertId);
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

    if (!customerId || !adminId) throw new Error("Test users not created");
    await persistentLedger.assignWalletOwner(customerId, walletId);
    const intent = await paymentService.createPaymentIntent(customerId, walletId, "20.00", `payment-ops-${suffix}`);
    paymentReference = intent.reference;
    const webhook: SandboxWebhookEvent = {
      id: `evt_payment_ops_${suffix}`,
      type: "payment.succeeded",
      data: { payment_id: intent.providerPaymentId, payment_reference: intent.reference, amount: "20.00", currency: "INR" },
    };
    webhookEventId = webhook.id;
    await paymentService.processSandboxWebhook(webhook, Buffer.from(JSON.stringify(webhook)));

    const failedIntent = await paymentService.createPaymentIntent(customerId, walletId, "5.00", `payment-ops-failed-${suffix}`);
    failedPaymentReference = failedIntent.reference;
    const failedEvent: SandboxWebhookEvent = {
      id: `evt_payment_ops_failed_${suffix}`,
      type: "payment.failed",
      data: { payment_id: failedIntent.providerPaymentId, payment_reference: failedIntent.reference, amount: "5.00", currency: "INR" },
    };
    failedWebhookEventId = failedEvent.id;
    const failedResult = await paymentService.processSandboxWebhook(failedEvent, Buffer.from(JSON.stringify(failedEvent)));
    expect(failedResult).toMatchObject({ processingStatus: "PROCESSED", paymentStatus: "FAILED" });
    const beforeRefund = await persistentLedger.getWalletBalanceForUser(customerId, walletId);
    expect(beforeRefund.ledger).toBe("20");

    const refundKey = `refund-key-${suffix}`;
    const refund = await paymentOperations.createRefund(customerId, intent.reference, "7.00", "Customer requested partial wallet refund", refundKey);
    refundReference = refund.reference;
    expect(refund).toMatchObject({ status: "SUCCEEDED", amount: "7", errorCode: null });
    const retry = await paymentOperations.createRefund(customerId, intent.reference, "7.0000", "Customer requested partial wallet refund", refundKey);
    expect(retry.reference).toBe(refund.reference);
    expect(await persistentLedger.getWalletBalanceForUser(customerId, walletId).then((value) => value.ledger)).toBe("13");
    await expect(paymentOperations.createRefund(customerId, intent.reference, "7.00", "Different refund reason", refundKey))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(paymentOperations.createRefund(customerId, intent.reference, "13.01", "Over-refund", `over-${suffix}`))
      .rejects.toMatchObject({ code: "VALIDATION" });

    const dispute = await paymentOperations.createDispute(customerId, intent.reference, "I do not recognize this wallet funding");
    disputeReference = dispute.reference;
    expect(dispute.status).toBe("OPEN");
    await expect(paymentOperations.createDispute(customerId, intent.reference, "Duplicate dispute"))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect((await paymentOperations.reviewDispute(adminId, dispute.id, "UNDER_REVIEW", "Evidence review started")).status)
      .toBe("UNDER_REVIEW");
    expect((await paymentOperations.reviewDispute(adminId, dispute.id, "RESOLVED", "Provider sandbox evidence confirms the payment")).status)
      .toBe("RESOLVED");
    expect(await paymentOperations.listDisputeEvents(dispute.id)).toHaveLength(3);
    await expect(paymentOperations.reviewDispute(adminId, dispute.id, "REJECTED", "Must not rewrite a closed dispute"))
      .rejects.toMatchObject({ code: "INVALID_STATE" });

    const matched = await paymentOperations.reconcileSandboxBatch(adminId, {
      sourceFileName: `settlement-${suffix}.json`,
      records: [
        { externalReference: intent.providerPaymentId, recordType: "PAYMENT", amount: "20.00", currency: "INR", status: "SETTLED" },
        { externalReference: refund.reference, recordType: "REFUND", amount: "7.00", currency: "INR", status: "SETTLED" },
      ],
    });
    reconciliationReferences.push(matched.reference);
    expect(matched).toMatchObject({ status: "MATCHED", totalItems: 2, matchedItems: 2, exceptionItems: 0 });

    const exceptions = await paymentOperations.reconcileSandboxBatch(adminId, {
      records: [
        { externalReference: intent.providerPaymentId, recordType: "PAYMENT", amount: "19.99", currency: "INR", status: "SETTLED" },
      ],
    });
    reconciliationReferences.push(exceptions.reference);
    expect(exceptions.status).toBe("EXCEPTIONS");
    expect(exceptions.items.map((item) => item.exceptionCode)).toContain("AMOUNT_MISMATCH");
    expect(exceptions.items.map((item) => item.exceptionCode)).toContain("MISSING_PROVIDER_RECORD");
    expect((await paymentOperations.getReconciliationRun(exceptions.id)).items).toHaveLength(2);

    const afterRefund = await persistentLedger.getWalletBalanceForUser(customerId, walletId);
    expect(afterRefund.ledger).toBe("13");
    expect(afterRefund.ledger).not.toBe(beforeRefund.ledger);
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
    expect(await paymentOperations.listRefunds(customerId)).toHaveLength(1);

    const dispatched = await dispatchOutboxBatch(200);
    expect(dispatched).toBeGreaterThanOrEqual(3);
    const worker = await processOutboxDeliveryBatch(`payment-ops-worker-${suffix}`, 200);
    expect(worker.claimed).toBeGreaterThanOrEqual(3);
    expect(worker.deadLettered).toBe(0);
    const notifications = await paymentOperations.listNotifications(customerId);
    expect(notifications.some((item) => item.title === "Wallet funded")).toBe(true);
    expect(notifications.some((item) => item.title === "Refund completed")).toBe(true);
    expect(notifications.some((item) => item.title === "Dispute received")).toBe(true);
    expect(notifications.some((item) => item.title === "Top-up not completed")).toBe(true);
  });
});
