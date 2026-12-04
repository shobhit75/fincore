import { randomUUID } from "node:crypto";
import type { ResultSetHeader } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import { getSqlPool } from "./db";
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

  it("persists advisory risk assessments idempotently without changing ledger balances and records a human review", async () => {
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
    const beforeSource = await persistentLedger.getWalletBalance(input.sourceWalletId);
    const beforeDestination = await persistentLedger.getWalletBalance(input.destinationWalletId);

    const originalUrl = process.env.RISK_SERVICE_URL;
    const originalKey = process.env.RISK_SERVICE_API_KEY;
    process.env.RISK_SERVICE_URL = "http://risk.test";
    process.env.RISK_SERVICE_API_KEY = "risk-integration-test-key";
    const fetchMock = vi.fn(async (_url: URL | RequestInfo, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        customer_reference: request.customer_reference,
        transfer_reference: request.transfer_reference,
        amount: request.amount,
        currency: "INR",
        score: 40,
        decision: "REVIEW",
        reasons: [{ code: "HIGH_TRANSACTION_VELOCITY", description: "Integration test signal", points: 40 }],
        ruleset_version: "integration-test-v1",
        is_advisory: true,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const riskRequestKey = `risk-request-${randomUUID()}`;
      const assessment = await persistentLedger.assessTransferRisk(transfer.id, riskRequestKey);
      const idempotentRetry = await persistentLedger.assessTransferRisk(transfer.id, riskRequestKey);
      expect(idempotentRetry.id).toBe(assessment.id);
      expect(idempotentRetry.score).toBe(assessment.score);
      expect(assessment).toMatchObject({
        transferId: transfer.id,
        transferReference: transfer.reference,
        amount: "0.0100",
        score: 40,
        decision: "REVIEW",
        assessmentStatus: "SUCCEEDED",
        reviewStatus: "PENDING_REVIEW",
        rulesetVersion: "integration-test-v1",
        isAdvisory: true,
      });
      expect(assessment.customerReference).toMatch(/^cust_[a-f0-9]{32}$/);
      expect(assessment.customerReference).not.toContain("wlt_anna");
      expect(assessment.reasons).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const assessments = await persistentLedger.listRiskAssessments(100);
      expect(assessments.find((item) => item.id === assessment.id)).toMatchObject({
        transferId: transfer.id,
        assessmentStatus: "SUCCEEDED",
        reviewStatus: "PENDING_REVIEW",
      });

      const pool = await getSqlPool();
      if (!pool) throw new Error("MySQL pool is required for the risk review integration test");
      const reviewerOpenId = `risk-reviewer-${randomUUID()}`;
      const [reviewerInsert] = await pool.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Risk reviewer', 'admin', NOW(), NOW(), NOW())",
        [reviewerOpenId],
      );
      const reviewerId = Number(reviewerInsert.insertId);
      const reviewed = await persistentLedger.reviewRiskAssessment(
        assessment.id, reviewerId, "APPROVED", "Reviewed synthetic risk indicators",
      );
      expect(reviewed.reviewStatus).toBe("APPROVED");
      expect(reviewed.reviewedBy).toBe(String(reviewerId));
      expect(reviewed.reviewNote).toBe("Reviewed synthetic risk indicators");

      const snapshot = await persistentLedger.getOperationsSnapshot();
      expect(snapshot.paymentIntents).toBeGreaterThan(0);
      expect(snapshot.transfers.some((item) => item.id === transfer.id)).toBe(true);
      expect(snapshot.recentOutbox.some((event) => event.aggregateId === transfer.id)).toBe(true);
      expect(snapshot.providerRails).toBe("NOT_CONNECTED");
      expect(snapshot.webhookDispatcher).toBe("NOT_IMPLEMENTED");
      expect((await persistentLedger.integrity()).balancedTransactions).toBe(beforeIntegrity.balancedTransactions);
      expect((await persistentLedger.getWalletBalance(input.sourceWalletId)).ledger).toBe(beforeSource.ledger);
      expect((await persistentLedger.getWalletBalance(input.destinationWalletId)).ledger).toBe(beforeDestination.ledger);
    } finally {
      vi.unstubAllGlobals();
      if (originalUrl === undefined) delete process.env.RISK_SERVICE_URL;
      else process.env.RISK_SERVICE_URL = originalUrl;
      if (originalKey === undefined) delete process.env.RISK_SERVICE_API_KEY;
      else process.env.RISK_SERVICE_API_KEY = originalKey;
    }

    await persistentLedger.reverseTransfer(transfer.id, "risk and operations test compensation");
    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
  });

  it("persists a visible failure record when FastAPI is unavailable instead of affecting the transfer", async () => {
    const transfer = await persistentLedger.createTransfer({
      principalId: `risk-failure-test-${randomUUID()}`,
      idempotencyKey: `idem-${randomUUID()}`,
      sourceWalletId: "wlt_anna",
      destinationWalletId: "wlt_rohan",
      amount: "0.0100",
    });
    const originalUrl = process.env.RISK_SERVICE_URL;
    const originalKey = process.env.RISK_SERVICE_API_KEY;
    process.env.RISK_SERVICE_URL = "http://risk.test";
    process.env.RISK_SERVICE_API_KEY = "risk-integration-test-key";
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error("network unavailable"))
      .mockImplementationOnce(async (_url: URL | RequestInfo, init?: RequestInit) => {
        const request = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({
          customer_reference: request.customer_reference,
          transfer_reference: request.transfer_reference,
          amount: request.amount,
          currency: "INR",
          score: 5,
          decision: "APPROVE",
          reasons: [],
          ruleset_version: "integration-retry-v1",
          is_advisory: true,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const before = await persistentLedger.integrity();
      const riskRequestKey = `risk-failure-${randomUUID()}`;
      const failed = await persistentLedger.assessTransferRisk(transfer.id, riskRequestKey);
      expect(failed).toMatchObject({
        transferId: transfer.id,
        assessmentStatus: "FAILED",
        score: null,
        decision: null,
        reviewStatus: "REQUIRES_RETRY",
        errorCode: "RISK_SERVICE_UNAVAILABLE",
      });
      expect((await persistentLedger.getTransfer(transfer.id)).status).toBe("COMPLETED");
      expect((await persistentLedger.integrity()).balancedTransactions).toBe(before.balancedTransactions);

      const recovered = await persistentLedger.assessTransferRisk(transfer.id, riskRequestKey);
      expect(recovered).toMatchObject({
        id: failed.id,
        assessmentStatus: "SUCCEEDED",
        score: 5,
        decision: "APPROVE",
        reviewStatus: "NOT_REQUIRED",
        rulesetVersion: "integration-retry-v1",
        errorCode: null,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect((await persistentLedger.getTransfer(transfer.id)).status).toBe("COMPLETED");
      expect((await persistentLedger.integrity()).balancedTransactions).toBe(before.balancedTransactions);
    } finally {
      vi.unstubAllGlobals();
      if (originalUrl === undefined) delete process.env.RISK_SERVICE_URL;
      else process.env.RISK_SERVICE_URL = originalUrl;
      if (originalKey === undefined) delete process.env.RISK_SERVICE_API_KEY;
      else process.env.RISK_SERVICE_API_KEY = originalKey;
    }
    await persistentLedger.reverseTransfer(transfer.id, "risk failure integration compensation");
  });

});
