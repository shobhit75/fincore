import { randomUUID } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import { persistentLedger } from "./persistent-ledger";

const databaseAvailable = Boolean(process.env.DATABASE_URL);

describe.skipIf(!databaseAvailable)("MySQL wallet ownership recovery and immutable audit", () => {
  it("requires maker-checker approval and recipient confirmation, invalidates old beneficiary consent, and retains append-only evidence", async () => {
    await persistentLedger.integrity();
    const pool = await getSqlPool();
    if (!pool) throw new Error("DATABASE_URL is set but the MySQL pool is unavailable");

    const suffix = randomUUID().replaceAll("-", "");
    const sourceWalletId = `test_recovery_src_${suffix}`;
    const releasableWalletId = `test_recovery_release_${suffix}`;
    const forcedWalletId = `test_recovery_forced_${suffix}`;
    const staleWalletId = `test_recovery_stale_${suffix}`;
    const openIds = {
      oldOwner: `recovery-old-${suffix}`,
      sender: `recovery-sender-${suffix}`,
      newOwner: `recovery-new-${suffix}`,
      forcedNewOwner: `recovery-forced-new-${suffix}`,
      unrelated: `recovery-unrelated-${suffix}`,
      adminMaker: `recovery-admin-maker-${suffix}`,
      adminChecker: `recovery-admin-checker-${suffix}`,
    };
    const connection = await pool.getConnection();
    let oldOwnerId = 0;
    let senderId = 0;
    let newOwnerId = 0;
    let forcedNewOwnerId = 0;
    let unrelatedId = 0;
    let adminMakerId = 0;
    let adminCheckerId = 0;

    try {
      await connection.beginTransaction();
      const insertUser = async (openId: string, name: string, role: "user" | "admin") => {
        const [result] = await connection.execute<ResultSetHeader>(
          "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, ?, ?, NOW(), NOW(), NOW())",
          [openId, name, role],
        );
        return Number(result.insertId);
      };
      oldOwnerId = await insertUser(openIds.oldOwner, "Recovery old owner", "user");
      senderId = await insertUser(openIds.sender, "Recovery sender", "user");
      newOwnerId = await insertUser(openIds.newOwner, "Recovery new owner", "user");
      forcedNewOwnerId = await insertUser(openIds.forcedNewOwner, "Forced recovery target", "user");
      unrelatedId = await insertUser(openIds.unrelated, "Unrelated customer", "user");
      adminMakerId = await insertUser(openIds.adminMaker, "Recovery maker", "admin");
      adminCheckerId = await insertUser(openIds.adminChecker, "Recovery checker", "admin");

      await connection.execute(
        "INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status) VALUES (?, ?, 'LIABILITY', 'INR', 'ACTIVE'), (?, ?, 'LIABILITY', 'INR', 'ACTIVE'), (?, ?, 'LIABILITY', 'INR', 'ACTIVE'), (?, ?, 'LIABILITY', 'INR', 'ACTIVE')",
        [
          sourceWalletId, `wallet:${sourceWalletId}`,
          releasableWalletId, `wallet:${releasableWalletId}`,
          forcedWalletId, `wallet:${forcedWalletId}`,
          staleWalletId, `wallet:${staleWalletId}`,
        ],
      );
      const [cashRows] = await connection.query<(RowDataPacket & { id: number })[]>(
        "SELECT id FROM ledger_accounts WHERE account_code = 'system:platform-cash' LIMIT 1",
      );
      const [sourceRows] = await connection.query<(RowDataPacket & { id: number })[]>(
        "SELECT id FROM ledger_accounts WHERE wallet_id = ? LIMIT 1",
        [sourceWalletId],
      );
      const [forcedRows] = await connection.query<(RowDataPacket & { id: number })[]>(
        "SELECT id FROM ledger_accounts WHERE wallet_id = ? LIMIT 1",
        [forcedWalletId],
      );
      if (!cashRows[0] || !sourceRows[0] || !forcedRows[0]) throw new Error("Test recovery ledger accounts were not created");
      const seedReference = `recovery_seed_${suffix}`;
      const [seed] = await connection.execute<ResultSetHeader>(
        "INSERT INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, 'SEED', 'POSTED', 'INR', NOW(), NOW())",
        [seedReference],
      );
      await connection.execute(
        "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, 'DEBIT', '20.0000', NOW()), (?, ?, 'CREDIT', '20.0000', NOW())",
        [seed.insertId, cashRows[0].id, seed.insertId, sourceRows[0].id],
      );
      const forcedSeedReference = `recovery_forced_seed_${suffix}`;
      const [forcedSeed] = await connection.execute<ResultSetHeader>(
        "INSERT INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, 'SEED', 'POSTED', 'INR', NOW(), NOW())",
        [forcedSeedReference],
      );
      await connection.execute(
        "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, 'DEBIT', '5.0000', NOW()), (?, ?, 'CREDIT', '5.0000', NOW())",
        [forcedSeed.insertId, cashRows[0].id, forcedSeed.insertId, forcedRows[0].id],
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      connection.release();
      throw error;
    }
    connection.release();

    // Provisioning and every later ownership transition write immutable audit events.
    await persistentLedger.assignWalletOwner(adminMakerId, oldOwnerId, releasableWalletId, "Initial wallet setup");
    await persistentLedger.assignWalletOwner(adminMakerId, oldOwnerId, forcedWalletId, "Initial wallet setup");
    await persistentLedger.assignWalletOwner(adminMakerId, senderId, sourceWalletId, "Initial wallet setup");
    await persistentLedger.assignWalletOwner(adminMakerId, oldOwnerId, staleWalletId, "Initial wallet setup");

    // An existing active beneficiary is deliberately established before the
    // wallet is released/recovered, so the test can prove that old consent dies.
    await persistentLedger.addBeneficiaryForUser(senderId, releasableWalletId, "Recovery destination");
    const senderRequests = await persistentLedger.listBeneficiaryRequestsForUser(oldOwnerId);
    expect(senderRequests).toHaveLength(1);
    await persistentLedger.acceptBeneficiaryRequestForUser(oldOwnerId, Number(senderRequests[0].requestId));
    expect((await persistentLedger.listBeneficiariesForUser(senderId))[0]).toMatchObject({ status: "ACTIVE" });

    // A customer may voluntarily release only a zero-balance wallet with no
    // active holds or in-flight transfers. A funded wallet is not releasable.
    await expect(persistentLedger.releaseWalletOwnershipForUser(
      senderId, sourceWalletId, "Release funded source wallet",
    )).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(persistentLedger.releaseWalletOwnershipForUser(
      oldOwnerId, releasableWalletId, "Close an unused wallet",
    )).resolves.toMatchObject({ walletId: releasableWalletId, released: true });
    expect((await persistentLedger.listBeneficiariesForUser(senderId))[0]).toMatchObject({ status: "REJECTED" });
    await expect(persistentLedger.getWalletBalanceForUser(oldOwnerId, releasableWalletId))
      .rejects.toMatchObject({ code: "NOT_FOUND" });

    // Recovery is a two-person administrator action followed by confirmation
    // from the new customer session. The requester cannot approve their own case.
    const releasedRequest = await persistentLedger.requestWalletOwnershipRecovery(
      adminMakerId, releasableWalletId, newOwnerId, "Verified customer wallet recovery",
    );
    await expect(persistentLedger.requestWalletOwnershipRecovery(
      adminCheckerId, releasableWalletId, newOwnerId, "Duplicate open recovery request",
    )).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(persistentLedger.approveWalletOwnershipRecovery(adminMakerId, Number(releasedRequest.requestId)))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(persistentLedger.approveWalletOwnershipRecovery(adminCheckerId, Number(releasedRequest.requestId)))
      .resolves.toMatchObject({ status: "PENDING_RECIPIENT_CONFIRMATION" });
    await expect(persistentLedger.confirmWalletOwnershipRecoveryForUser(
      unrelatedId, Number(releasedRequest.requestId),
    )).rejects.toMatchObject({ code: "NOT_FOUND" });
    const incoming = await persistentLedger.listWalletOwnershipRecoveryRequestsForUser(newOwnerId);
    expect(incoming).toEqual([
      expect.objectContaining({
        requestId: releasedRequest.requestId,
        walletId: releasableWalletId,
        previousOwnerName: "Unassigned wallet",
      }),
    ]);
    await expect(persistentLedger.confirmWalletOwnershipRecoveryForUser(newOwnerId, Number(releasedRequest.requestId)))
      .resolves.toMatchObject({ walletId: releasableWalletId, userId: newOwnerId, completed: true });
    expect((await persistentLedger.listBeneficiariesForUser(senderId))[0]).toMatchObject({ status: "REJECTED" });

    // The sender must request consent again, and the new owner must approve it.
    const renewed = await persistentLedger.addBeneficiaryForUser(senderId, releasableWalletId, "Recovery destination");
    expect(renewed).toMatchObject({ status: "PENDING", alreadyPending: false });
    const renewedRequests = await persistentLedger.listBeneficiaryRequestsForUser(newOwnerId);
    expect(renewedRequests).toHaveLength(1);
    await persistentLedger.acceptBeneficiaryRequestForUser(newOwnerId, Number(renewedRequests[0].requestId));
    expect((await persistentLedger.listBeneficiariesForUser(senderId))[0]).toMatchObject({ status: "ACTIVE" });
    const transfer = await persistentLedger.createTransfer({
      principalId: String(senderId),
      ownerUserId: senderId,
      idempotencyKey: `recovery-transfer-${suffix}`,
      sourceWalletId,
      destinationWalletId: releasableWalletId,
      amount: "1.00",
      reason: "Transfer after new-owner consent",
    });
    expect(transfer.status).toBe("COMPLETED");

    // A separate wallet exercises administrator-authorized recovery while the
    // previous owner is still recorded. No old-owner release is required, but
    // maker-checker review and target confirmation are still mandatory.
    const forcedHold = await persistentLedger.createHold(forcedWalletId, "1.00", "Recovery must wait for active holds");
    const forcedRequest = await persistentLedger.requestWalletOwnershipRecovery(
      adminMakerId, forcedWalletId, forcedNewOwnerId, "Previous owner cannot complete recovery",
    );
    await persistentLedger.approveWalletOwnershipRecovery(adminCheckerId, Number(forcedRequest.requestId));
    await expect(persistentLedger.confirmWalletOwnershipRecoveryForUser(forcedNewOwnerId, Number(forcedRequest.requestId)))
      .rejects.toMatchObject({ code: "CONFLICT", message: "Wallet ownership cannot change while active funds holds remain" });
    await persistentLedger.releaseHold(forcedHold.id);
    await persistentLedger.confirmWalletOwnershipRecoveryForUser(forcedNewOwnerId, Number(forcedRequest.requestId));
    await expect(persistentLedger.getWalletBalanceForUser(oldOwnerId, forcedWalletId))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(persistentLedger.getWalletBalanceForUser(forcedNewOwnerId, forcedWalletId))
      .resolves.toMatchObject({ walletId: forcedWalletId });

    // A->B->A must not pass the old owner-ID-only snapshot check. Even
    // though the current owner ends up back at A, the intervening immutable
    // ownership events advance the snapshot version and invalidate the request.
    const staleRequest = await persistentLedger.requestWalletOwnershipRecovery(
      adminMakerId, staleWalletId, newOwnerId, "Test ABA recovery protection",
    );
    const staleConnection = await pool.getConnection();
    try {
      await staleConnection.beginTransaction();
      await staleConnection.query(
        "SELECT id FROM ledger_accounts WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [staleWalletId],
      );
      const [ownerRows] = await staleConnection.query<(RowDataPacket & { user_id: number })[]>(
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ? LIMIT 1 FOR UPDATE",
        [staleWalletId],
      );
      const originalOwner = Number(ownerRows[0]?.user_id);
      expect(originalOwner).toBe(oldOwnerId);
      await staleConnection.execute(
        "UPDATE wallet_owners SET user_id = ?, created_at = NOW() WHERE wallet_id = ?",
        [newOwnerId, staleWalletId],
      );
      await staleConnection.execute(
        "INSERT INTO wallet_ownership_events (wallet_id, previous_owner_user_id, new_owner_user_id, actor_user_id, event_type, recovery_request_id, reason, created_at) VALUES (?, ?, ?, ?, 'RECOVERED', NULL, 'Simulated ownership transition A to B', NOW())",
        [staleWalletId, oldOwnerId, newOwnerId, adminCheckerId],
      );
      await staleConnection.execute(
        "UPDATE wallet_owners SET user_id = ?, created_at = NOW() WHERE wallet_id = ?",
        [oldOwnerId, staleWalletId],
      );
      await staleConnection.execute(
        "INSERT INTO wallet_ownership_events (wallet_id, previous_owner_user_id, new_owner_user_id, actor_user_id, event_type, recovery_request_id, reason, created_at) VALUES (?, ?, ?, ?, 'RECOVERED', NULL, 'Simulated ownership transition B to A', NOW())",
        [staleWalletId, newOwnerId, oldOwnerId, adminCheckerId],
      );
      await staleConnection.commit();
    } catch (error) {
      await staleConnection.rollback();
      throw error;
    } finally {
      staleConnection.release();
    }
    await expect(persistentLedger.getWalletBalanceForUser(oldOwnerId, staleWalletId))
      .resolves.toMatchObject({ walletId: staleWalletId });
    await expect(persistentLedger.approveWalletOwnershipRecovery(adminCheckerId, Number(staleRequest.requestId)))
      .rejects.toMatchObject({ code: "CONFLICT", message: "Wallet ownership history changed after the recovery request was created" });
    await expect(persistentLedger.rejectWalletOwnershipRecovery(
      adminCheckerId, Number(staleRequest.requestId), "Recovery snapshot is stale after ownership changes",
    )).resolves.toMatchObject({ status: "REJECTED" });

    const audit = await persistentLedger.listWalletOwnershipEventsForAdmins(releasableWalletId, 50);
    expect(audit.map((event) => event.eventType)).toEqual(expect.arrayContaining([
      "ASSIGNED", "RELEASED", "RECOVERY_REQUESTED", "RECOVERY_APPROVED", "RECOVERED",
    ]));
    expect(audit.some((event) => event.actorUserId === adminCheckerId && event.eventType === "RECOVERY_APPROVED"))
      .toBe(true);
    expect((await persistentLedger.listWalletOwnershipEventsForUser(oldOwnerId))
      .some((event) => event.eventType === "RELEASED")).toBe(true);

    // Database triggers enforce append-only audit behavior, not merely a
    // convention in application code. These immutable rows deliberately retain
    // their isolated test users and accounts.
    const auditConnection = await pool.getConnection();
    try {
      await expect(auditConnection.execute(
        "UPDATE wallet_ownership_events SET reason = 'tampered' WHERE wallet_id = ?",
        [releasableWalletId],
      )).rejects.toThrow();
      await expect(auditConnection.execute(
        "DELETE FROM wallet_ownership_events WHERE wallet_id = ?",
        [releasableWalletId],
      )).rejects.toThrow();
      // The test process uses the privileged disposable CI connection so
      // it can exercise legacy DDL-heavy integration fixtures. Inspect the
      // restricted runtime identity explicitly, not CURRENT_USER().
      const [grantRows] = await auditConnection.query<RowDataPacket[]>(
        "SHOW GRANTS FOR 'fincore'@'%'",
      );
      const grants = grantRows.flatMap((row) => Object.values(row).map(String)).join("\n");
      expect(grants).toMatch(/SELECT, INSERT, UPDATE, DELETE ON/);
      expect(grants).not.toMatch(/ALL PRIVILEGES|TRIGGER|CREATE|ALTER|DROP|GRANT OPTION/i);
    } finally {
      auditConnection.release();
    }

    expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
  });
});
