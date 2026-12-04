import { randomUUID } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import { persistentLedger } from "./persistent-ledger";

const databaseAvailable = Boolean(process.env.DATABASE_URL);

describe.skipIf(!databaseAvailable)("MySQL wallet ownership integration", () => {
  it("provisions one owner, denies another user, and authorizes a balanced customer transfer", async () => {
    // Ensure system ledger accounts and demo fixtures are initialized before
    // creating isolated test accounts.
    await persistentLedger.integrity();
    const pool = await getSqlPool();
    if (!pool) throw new Error("DATABASE_URL is set but the MySQL pool is unavailable");

    const suffix = randomUUID().replaceAll("-", "");
    const sourceWalletId = `test_src_${suffix}`;
    const destinationWalletId = `test_dst_${suffix}`;
    const raceWalletId = `test_race_${suffix}`;
    const sourceAccountCode = `wallet:${sourceWalletId}`;
    const destinationAccountCode = `wallet:${destinationWalletId}`;
    const raceAccountCode = `wallet:${raceWalletId}`;
    const seedReference = `test_seed_${suffix}`;
    const openIdA = `wallet-owner-a-${suffix}`;
    const openIdB = `wallet-owner-b-${suffix}`;
    const openIdAdmin = `wallet-owner-admin-${suffix}`;
    let userIds: number[] = [];
    let transfer: { id: string; reference: string } | undefined;
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();
      const [userAResult] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Wallet owner A', 'user', NOW(), NOW(), NOW())",
        [openIdA],
      );
      const [userBResult] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Wallet owner B', 'user', NOW(), NOW(), NOW())",
        [openIdB],
      );
      const [adminResult] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Wallet ownership admin', 'admin', NOW(), NOW(), NOW())",
        [openIdAdmin],
      );
      const userAId = Number(userAResult.insertId);
      const userBId = Number(userBResult.insertId);
      const adminUserId = Number(adminResult.insertId);
      userIds = [userAId, userBId, adminUserId];

      await connection.execute(
        "INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status) VALUES (?, ?, 'LIABILITY', 'INR', 'ACTIVE'), (?, ?, 'LIABILITY', 'INR', 'ACTIVE'), (?, ?, 'LIABILITY', 'INR', 'ACTIVE')",
        [sourceWalletId, sourceAccountCode, destinationWalletId, destinationAccountCode, raceWalletId, raceAccountCode],
      );
      const [cashRows] = await connection.query<(RowDataPacket & { id: number })[]>(
        "SELECT id FROM ledger_accounts WHERE account_code = 'system:platform-cash' LIMIT 1",
      );
      const [sourceRows] = await connection.query<(RowDataPacket & { id: number })[]>(
        "SELECT id FROM ledger_accounts WHERE wallet_id = ? LIMIT 1",
        [sourceWalletId],
      );
      if (!cashRows[0] || !sourceRows[0]) throw new Error("Test ledger accounts were not created");

      const [seedResult] = await connection.execute<ResultSetHeader>(
        "INSERT INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, 'SEED', 'POSTED', 'INR', NOW(), NOW())",
        [seedReference],
      );
      await connection.execute(
        "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, 'DEBIT', '25.0000', NOW()), (?, ?, 'CREDIT', '25.0000', NOW())",
        [seedResult.insertId, cashRows[0].id, seedResult.insertId, sourceRows[0].id],
      );
      await connection.commit();

      await persistentLedger.assignWalletOwner(adminUserId, userAId, sourceWalletId, "Initial integration wallet assignment");
      await expect(persistentLedger.assignWalletOwner(adminUserId, userBId, sourceWalletId, "Attempt competing wallet assignment"))
        .rejects.toMatchObject({ code: "CONFLICT" });

      const competingAssignments = await Promise.allSettled([
        persistentLedger.assignWalletOwner(adminUserId, userAId, raceWalletId, "Competing race assignment A"),
        persistentLedger.assignWalletOwner(adminUserId, userBId, raceWalletId, "Competing race assignment B"),
      ]);
      expect(competingAssignments.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(competingAssignments.filter((result) => result.status === "rejected")).toHaveLength(1);
      const [raceOwnerRows] = await connection.query<(RowDataPacket & { user_id: number })[]>(
        "SELECT user_id FROM wallet_owners WHERE wallet_id = ?",
        [raceWalletId],
      );
      expect([userAId, userBId]).toContain(Number(raceOwnerRows[0]?.user_id));

      expect((await persistentLedger.listWalletsForUser(userAId)).map((wallet) => wallet.walletId))
        .toContain(sourceWalletId);
      expect((await persistentLedger.getWalletBalanceForUser(userAId, sourceWalletId)).ledger)
        .toBe("25");
      await expect(persistentLedger.getWalletBalanceForUser(userBId, sourceWalletId))
        .rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(persistentLedger.getStatementForUser(userBId, sourceWalletId))
        .rejects.toMatchObject({ code: "NOT_FOUND" });

      await expect(persistentLedger.addBeneficiaryForUser(userAId, sourceWalletId, "My own wallet"))
        .rejects.toMatchObject({ code: "VALIDATION" });
      await expect(persistentLedger.createTransfer({
        principalId: String(userAId),
        ownerUserId: userAId,
        idempotencyKey: `unregistered-beneficiary-${suffix}`,
        sourceWalletId,
        destinationWalletId,
        amount: "1.00",
      })).rejects.toMatchObject({ code: "NOT_FOUND" });

      // Provision the recipient first, then require explicit consent before
      // the sender can route a transfer to that destination.
      await persistentLedger.assignWalletOwner(
        adminUserId, userBId, destinationWalletId, "Initial recipient wallet assignment",
      );
      const addedBeneficiary = await persistentLedger.addBeneficiaryForUser(
        userAId, destinationWalletId, "Test recipient",
      );
      expect(addedBeneficiary).toMatchObject({ status: "PENDING", alreadyAdded: false });
      const consentRequests = await persistentLedger.listBeneficiaryRequestsForUser(userBId);
      expect(consentRequests).toHaveLength(1);
      await persistentLedger.acceptBeneficiaryRequestForUser(userBId, Number(consentRequests[0].requestId));
      // The destination wallet is independently owned by customer B, so B sees
      // the transfer as incoming without learning A's internal wallet handle.
      expect(await persistentLedger.addBeneficiaryForUser(
        userAId, destinationWalletId, "Ignored duplicate alias",
      )).toMatchObject({ status: "ACTIVE", alreadyAdded: true, alias: "Test recipient" });
      expect((await persistentLedger.listBeneficiariesForUser(userAId)).map((item) => item.walletId))
        .toContain(destinationWalletId);

      await expect(persistentLedger.createTransfer({
        principalId: String(userBId),
        ownerUserId: userBId,
        idempotencyKey: `not-owner-${suffix}`,
        sourceWalletId,
        destinationWalletId,
        amount: "1.00",
      })).rejects.toMatchObject({ code: "NOT_FOUND" });

      const beforeSource = await persistentLedger.getWalletBalanceForUser(userAId, sourceWalletId);
      const beforeDestination = await persistentLedger.getWalletBalance(destinationWalletId);
      transfer = await persistentLedger.createTransfer({
        principalId: String(userAId),
        ownerUserId: userAId,
        idempotencyKey: `owner-transfer-${suffix}`,
        sourceWalletId,
        destinationWalletId,
        amount: "3.25",
        reason: "wallet ownership integration",
      });
      expect((await persistentLedger.getWalletBalanceForUser(userAId, sourceWalletId)).ledger)
        .toBe("21.75");
      expect((await persistentLedger.getWalletBalance(destinationWalletId)).ledger)
        .toBe("3.25");
      expect((await persistentLedger.getStatementForUser(userAId, sourceWalletId)).lines.length)
        .toBeGreaterThan(0);
      const senderHistory = await persistentLedger.listTransfersForUser(userAId);
      const recipientHistory = await persistentLedger.listTransfersForUser(userBId);
      const senderItem = senderHistory.find((item) => item.id === transfer?.id);
      const recipientItem = recipientHistory.find((item) => item.id === transfer?.id);
      expect(senderItem).toMatchObject({ direction: "OUTGOING", walletId: sourceWalletId });
      expect(recipientItem).toMatchObject({ direction: "INCOMING", walletId: destinationWalletId });
      for (const item of [senderItem, recipientItem]) {
        expect(item).toBeDefined();
        expect(item).not.toHaveProperty("sourceWalletId");
        expect(item).not.toHaveProperty("destinationWalletId");
        expect(item).not.toHaveProperty("idempotencyKey");
        expect(item).not.toHaveProperty("ledgerTransactionId");
        expect(item).not.toHaveProperty("reason");
      }

      const reversed = await persistentLedger.reverseTransfer(transfer.id, "integration test compensation");
      expect(reversed.status).toBe("REVERSED");
      expect((await persistentLedger.getWalletBalanceForUser(userAId, sourceWalletId)).ledger)
        .toBe(beforeSource.ledger);
      expect((await persistentLedger.getWalletBalance(destinationWalletId)).ledger)
        .toBe(beforeDestination.ledger);
      expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
    } finally {
      try {
        // Clear any partially-created setup transaction before cleanup. This
        // also makes cleanup safe when the test fails during fixture creation.
        await connection.rollback();
        await connection.beginTransaction();
        const walletIds = [sourceWalletId, destinationWalletId, raceWalletId];
        await connection.execute(
          "DELETE FROM wallet_beneficiaries WHERE wallet_id IN (?, ?, ?)",
          walletIds,
        );
        if (transfer) {
          await connection.execute("DELETE FROM outbox_events WHERE aggregate_id = ?", [transfer.id]);
          const [transferRows] = await connection.query<(RowDataPacket & { id: number })[]>(
            "SELECT id FROM transfers WHERE id = ?",
            [transfer.id],
          );
          if (transferRows[0]) {
            await connection.execute("DELETE FROM reversals WHERE transfer_id = ?", [transferRows[0].id]);
            await connection.execute("DELETE FROM transfers WHERE id = ?", [transferRows[0].id]);
          }
          await connection.execute("DELETE FROM idempotency_records WHERE principal_id IN (?, ?, ?)", userIds.map(String));
        }

        const references = [seedReference];
        if (transfer) references.push(transfer.reference, `rev_${transfer.reference}`);
        const referencePlaceholders = references.map(() => "?").join(", ");
        await connection.execute(
          `DELETE FROM ledger_entries WHERE transaction_id IN (SELECT id FROM ledger_transactions WHERE reference IN (${referencePlaceholders}))`,
          references,
        );
        await connection.execute(
          `DELETE FROM ledger_transactions WHERE reference IN (${referencePlaceholders})`,
          references,
        );
        // The immutable ownership-event ledger references these accounts
        // and actor identities. Retain the isolated UUID fixtures as audit
        // evidence; only mutable transfer/ledger test records are cleaned up.
        await connection.commit();
      } catch (cleanupError) {
        await connection.rollback();
        throw cleanupError;
      } finally {
        connection.release();
      }
    }
  });
});
