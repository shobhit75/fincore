import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { getSqlPool, upsertUser } from "../../server/db";
import { sdk } from "../../server/_core/sdk";
import { persistentLedger } from "../../server/persistent-ledger";

function requireE2eDatabase(): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Authenticated browser fixtures may only run with NODE_ENV=test");
  }
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is required");
  const databaseName = new URL(raw).pathname.replace(/^\//, "");
  if (!/(test|e2e)/i.test(databaseName)) {
    throw new Error("Refusing to seed browser-test users outside a test/e2e database");
  }
  if (!process.env.MANUS_PROJECT_ID || (process.env.MANUS_JWT_SECRET?.length ?? 0) < 32) {
    throw new Error("Test MANUS_PROJECT_ID and a 32+ character MANUS_JWT_SECRET are required");
  }
  if (!process.env.FINCORE_E2E_STATE_FILE) {
    throw new Error("FINCORE_E2E_STATE_FILE must point outside the repository");
  }
}

async function createUser(openId: string, name: string, role: "admin" | "user", email: string): Promise<number> {
  await upsertUser({
    openId,
    name,
    email,
    loginMethod: "e2e",
    role,
    lastSignedIn: new Date(),
  });
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database pool is unavailable");
  const [rows] = await pool.execute(
    "SELECT id FROM users WHERE openId = ? LIMIT 1",
    [openId],
  ) as [Array<{ id: number | string }>, unknown];
  const userId = Number(rows[0]?.id);
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error("E2E user was not persisted");
  return userId;
}

let activeSeedPool: Awaited<ReturnType<typeof getSqlPool>> = null;

async function main(): Promise<void> {
  requireE2eDatabase();
  const pool = await getSqlPool();
  if (!pool) throw new Error("DATABASE_URL did not create a MySQL pool");
  activeSeedPool = pool;
  console.log("[e2e-seed] Runtime MySQL pool created.");

  // Initialize the canonical system/demo ledger accounts before provisioning
  // isolated customer wallets. The seed DB is disposable and never reused.
  console.log("[e2e-seed] Initializing canonical ledger accounts.");
  await persistentLedger.listWalletsForUser(-987654321);
  console.log("[e2e-seed] Canonical ledger accounts initialized.");

  const suffix = randomUUID().replaceAll("-", "").slice(0, 20);
  const customerOpenId = `playwright-customer-${suffix}`;
  const recipientOpenId = `playwright-recipient-${suffix}`;
  const adminOpenId = `playwright-admin-${suffix}`;
  const sourceWalletId = `wlt_e2e_src_${suffix}`;
  const destinationWalletId = `wlt_e2e_dst_${suffix}`;
  const customerName = "Playwright E2E Customer";
  const recipientName = "Playwright E2E Recipient";

  console.log("[e2e-seed] Creating disposable admin and customer identities.");
  const adminId = await createUser(adminOpenId, "Playwright E2E Administrator", "admin", `admin-${suffix}@example.test`);
  const customerId = await createUser(customerOpenId, customerName, "user", `customer-${suffix}@example.test`);
  const recipientId = await createUser(recipientOpenId, recipientName, "user", `recipient-${suffix}@example.test`);

  console.log("[e2e-seed] Creating disposable source and recipient wallet accounts.");
  const setup = await pool.getConnection();
  try {
    await setup.beginTransaction();
    await setup.execute(
      "INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status) VALUES (?, ?, 'LIABILITY', 'INR', 'ACTIVE'), (?, ?, 'LIABILITY', 'INR', 'ACTIVE')",
      [
        sourceWalletId, `wallet:${sourceWalletId}`,
        destinationWalletId, `wallet:${destinationWalletId}`,
      ],
    );
    await setup.commit();
  } catch (error) {
    await setup.rollback();
    throw error;
  } finally {
    setup.release();
  }

  // Use the exact production provisioning and audit path, not direct owner writes.
  console.log("[e2e-seed] Provisioning wallet ownership and immutable audit events.");
  await persistentLedger.assignWalletOwner(adminId, customerId, sourceWalletId, "Disposable Playwright source wallet");
  await persistentLedger.assignWalletOwner(adminId, recipientId, destinationWalletId, "Disposable Playwright recipient wallet");

  console.log("[e2e-seed] Posting balanced opening funds.");
  const seedConnection = await pool.getConnection();
  try {
    await seedConnection.beginTransaction();
    const [cashRows] = await seedConnection.execute(
      "SELECT id FROM ledger_accounts WHERE account_code = 'system:platform-cash' LIMIT 1",
    ) as [Array<{ id: number | string }>, unknown];
    const [sourceRows] = await seedConnection.execute(
      "SELECT id FROM ledger_accounts WHERE wallet_id = ? LIMIT 1",
      [sourceWalletId],
    ) as [Array<{ id: number | string }>, unknown];
    const cashAccountId = Number(cashRows[0]?.id);
    const sourceAccountId = Number(sourceRows[0]?.id);
    if (!cashAccountId || !sourceAccountId) throw new Error("E2E ledger accounts were not initialized");

    const seedReference = `e2e_seed_${suffix}`;
    const [transaction] = await seedConnection.execute(
      "INSERT INTO ledger_transactions (reference, transaction_type, status, currency, created_at, posted_at) VALUES (?, 'SEED', 'POSTED', 'INR', NOW(), NOW())",
      [seedReference],
    ) as [ { insertId: number | string }, unknown ];
    const transactionId = Number(transaction.insertId);
    await seedConnection.execute(
      "INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount, created_at) VALUES (?, ?, 'DEBIT', '100.0000', NOW()), (?, ?, 'CREDIT', '100.0000', NOW())",
      [transactionId, cashAccountId, transactionId, sourceAccountId],
    );
    await seedConnection.commit();
  } catch (error) {
    await seedConnection.rollback();
    throw error;
  } finally {
    seedConnection.release();
  }

  // Tokens are signed and persisted by the same SDK/database path as OAuth login.
  console.log("[e2e-seed] Issuing three database-backed signed sessions.");
  const customerSessionToken = await sdk.createPersistentSessionToken(customerOpenId, customerId, {
    name: customerName,
    expiresInMs: 60 * 60 * 1000,
  });
  const customerOtherSessionToken = await sdk.createPersistentSessionToken(customerOpenId, customerId, {
    name: customerName,
    expiresInMs: 60 * 60 * 1000,
  });
  const recipientSessionToken = await sdk.createPersistentSessionToken(recipientOpenId, recipientId, {
    name: recipientName,
    expiresInMs: 60 * 60 * 1000,
  });

  const state = {
    customerSessionToken,
    customerOtherSessionToken,
    recipientSessionToken,
    customerName,
    recipientName,
    sourceWalletId,
    destinationWalletId,
    expectedStartingBalance: "100",
    transferAmount: "12.34",
    expectedEndingBalance: "87.66",
  };
  await writeFile(process.env.FINCORE_E2E_STATE_FILE!, JSON.stringify(state), { mode: 0o600 });
  console.log("[e2e-seed] State saved outside the repository.");
  console.log("Seeded disposable MySQL users, audited wallets, balanced opening funds and persistent browser sessions.");
}

main()
  .catch((error) => {
    console.error("Failed to seed authenticated browser fixtures:", error instanceof Error ? error.message : "unknown error");
    process.exitCode = 1;
  })
  .finally(async () => {
    // mysql2 pools keep Node's event loop alive even after the fixture file is
    // written. Close the same pool on both success and failure so CI proceeds.
    if (activeSeedPool) {
      await activeSeedPool.end();
      activeSeedPool = null;
      console.log("[e2e-seed] MySQL pool closed.");
    }
  });
