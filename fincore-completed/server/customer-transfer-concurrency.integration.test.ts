import { randomUUID } from "node:crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { describe, expect, it } from "vitest";
import { getSqlPool } from "./db";
import { persistentLedger } from "./persistent-ledger";

const databaseAvailable = Boolean(process.env.DATABASE_URL);

describe.skipIf(!databaseAvailable)("MySQL customer transfer concurrency", () => {
  it("serializes competing customer debits and prevents the source wallet from overspending", async () => {
    await persistentLedger.integrity();
    const pool = await getSqlPool();
    if (!pool) throw new Error("DATABASE_URL is set but the MySQL pool is unavailable");

    const suffix = randomUUID().replaceAll("-", "");
    const sourceWalletId = `test_concurrent_src_${suffix}`;
    const destinationWalletId = `test_concurrent_dst_${suffix}`;
    const sourceAccountCode = `wallet:${sourceWalletId}`;
    const destinationAccountCode = `wallet:${destinationWalletId}`;
    const seedReference = `test_concurrent_seed_${suffix}`;
    const openId = `wallet-concurrency-owner-${suffix}`;
    const idempotencyKeys = [
      `concurrent-transfer-a-${suffix}`,
      `concurrent-transfer-b-${suffix}`,
    ];
    let userId: number | null = null;
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();
      const [userResult] = await connection.execute<ResultSetHeader>(
        "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES (?, 'Concurrency owner', 'user', NOW(), NOW(), NOW())",
        [openId],
      );
      userId = Number(userResult.insertId);

      await connection.execute(
        "INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status) VALUES (?, ?, 'LIABILITY', 'INR', 'ACTIVE'), (?, ?, 'LIABILITY', 'INR', 'ACTIVE')",
        [sourceWalletId, sourceAccountCode, destinationWalletId, destinationAccountCode],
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
        "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, 'DEBIT', '20.0000', NOW()), (?, ?, 'CREDIT', '20.0000', NOW())",
        [seedResult.insertId, cashRows[0].id, seedResult.insertId, sourceRows[0].id],
      );
      await connection.commit();

      await persistentLedger.assignWalletOwner(userId, sourceWalletId);
      await persistentLedger.addBeneficiaryForUser(userId, destinationWalletId, "Concurrency destination");

      const attempts = await Promise.allSettled(idempotencyKeys.map((idempotencyKey) =>
        persistentLedger.createTransfer({
          principalId: String(userId),
          ownerUserId: userId!,
          idempotencyKey,
          sourceWalletId,
          destinationWalletId,
          amount: "15.00",
          reason: "concurrent debit assurance",
        }),
      ));

      const succeeded = attempts.filter((attempt) => attempt.status === "fulfilled");
      const failed = attempts.filter((attempt) => attempt.status === "rejected");
      expect(succeeded).toHaveLength(1);
      expect(failed).toHaveLength(1);
      expect((failed[0] as PromiseRejectedResult).reason).toMatchObject({
        code: "INSUFFICIENT_FUNDS",
      });

      const successfulTransfer = (succeeded[0] as PromiseFulfilledResult<{
        id: string;
        reference: string;
      }>).value;

      expect((await persistentLedger.getWalletBalanceForUser(userId, sourceWalletId)).ledger)
        .toBe("5");
      expect((await persistentLedger.getWalletBalance(destinationWalletId)).ledger)
        .toBe("15");
      expect((await persistentLedger.integrity()).balancedTransactions).toBe(true);
    } finally {
      try {
        // The cleanup connection owns no work from the service transactions.
        // Roll back defensively, then remove only rows belonging to these UUID-
        // isolated fixtures. Ledger entries are children of both transactions
        // and accounts, so remove account-linked entries before deleting either.
        await connection.rollback();
        await connection.beginTransaction();

        // Capture all transfer IDs before deleting them, including both
        // successful transfers when a concurrency assertion fails.
        const [relatedTransfers] = await connection.query<(RowDataPacket & { id: number })[]>(
          "SELECT id FROM transfers WHERE source_wallet_id IN (?, ?) OR destination_wallet_id IN (?, ?)",
          [sourceWalletId, destinationWalletId, sourceWalletId, destinationWalletId],
        );
        const transferIds = relatedTransfers.map((transfer) => String(transfer.id));
        if (transferIds.length > 0) {
          const transferPlaceholders = transferIds.map(() => "?").join(", ");
          await connection.execute(
            `DELETE FROM outbox_events WHERE aggregate_id IN (${transferPlaceholders})`,
            transferIds,
          );
        }
        // A transfer references both wallet accounts, so remove all transfer
        // rows tied to this isolated wallet pair before deleting either account.
        await connection.execute(
          "DELETE FROM transfers WHERE source_wallet_id IN (?, ?) OR destination_wallet_id IN (?, ?)",
          [sourceWalletId, destinationWalletId, sourceWalletId, destinationWalletId],
        );
        if (userId !== null) {
          await connection.execute(
            "DELETE FROM idempotency_records WHERE principal_id = ? AND `key` IN (?, ?)",
            [String(userId), ...idempotencyKeys],
          );
          await connection.execute("DELETE FROM wallet_beneficiaries WHERE user_id = ? AND wallet_id = ?", [
            userId,
            destinationWalletId,
          ]);
          await connection.execute("DELETE FROM wallet_owners WHERE user_id = ? AND wallet_id = ?", [
            userId,
            sourceWalletId,
          ]);
        }

        const [accountRows] = await connection.query<(RowDataPacket & { id: number })[]>(
          "SELECT id FROM ledger_accounts WHERE wallet_id IN (?, ?)",
          [sourceWalletId, destinationWalletId],
        );
        const accountIds = accountRows.map((account) => Number(account.id));
        if (accountIds.length > 0) {
          const accountPlaceholders = accountIds.map(() => "?").join(", ");
          await connection.execute(
            `DELETE FROM ledger_entries WHERE account_id IN (${accountPlaceholders})`,
            accountIds,
          );
        }

        // Delete complete postings that touch these test-only accounts. This
        // removes counterpart entries too (for example the platform-cash side
        // of the opening seed) and prevents orphaned POSTED transactions from
        // making other integration tests report a false ledger-integrity alert.
        if (accountIds.length > 0) {
          const accountPlaceholders = accountIds.map(() => "?").join(", ");
          const [postingRows] = await connection.query<(RowDataPacket & { transaction_id: number })[]>(
            `SELECT DISTINCT transaction_id FROM ledger_entries WHERE account_id IN (${accountPlaceholders})`,
            accountIds,
          );
          const transactionIds = postingRows.map((posting) => Number(posting.transaction_id));
          if (transactionIds.length > 0) {
            const transactionPlaceholders = transactionIds.map(() => "?").join(", ");
            await connection.execute(
              `DELETE FROM ledger_entries WHERE transaction_id IN (${transactionPlaceholders})`,
              transactionIds,
            );
            await connection.execute(
              `DELETE FROM ledger_transactions WHERE id IN (${transactionPlaceholders})`,
              transactionIds,
            );
          }
        }
        await connection.execute(
          "DELETE FROM ledger_accounts WHERE wallet_id IN (?, ?)",
          [sourceWalletId, destinationWalletId],
        );
        if (userId !== null) {
          await connection.execute("DELETE FROM users WHERE id = ?", [userId]);
        }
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
