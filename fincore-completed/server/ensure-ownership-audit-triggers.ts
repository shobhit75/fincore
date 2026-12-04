import type { RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "./db";

const requiredTriggers = [
  {
    name: "wallet_ownership_events_no_update",
    event: "UPDATE",
    sql: `CREATE TRIGGER \`wallet_ownership_events_no_update\`
      BEFORE UPDATE ON \`wallet_ownership_events\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'wallet_ownership_events is append-only';
      END`,
  },
  {
    name: "wallet_ownership_events_no_delete",
    event: "DELETE",
    sql: `CREATE TRIGGER \`wallet_ownership_events_no_delete\`
      BEFORE DELETE ON \`wallet_ownership_events\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'wallet_ownership_events is append-only';
      END`,
  },
] as const;

async function main(): Promise<void> {
  const pool = await getSqlPool();
  if (!pool) {
    throw new Error("DATABASE_URL is required to install wallet ownership audit protections");
  }

  const connection = await pool.getConnection();
  try {
    const [rows] = await connection.query<(RowDataPacket & {
      TRIGGER_NAME: string;
      EVENT_MANIPULATION: string;
      ACTION_TIMING: string;
    })[]>(
      "SELECT TRIGGER_NAME, EVENT_MANIPULATION, ACTION_TIMING FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME IN (?, ?)",
      requiredTriggers.map((trigger) => trigger.name),
    );
    const existing = new Map(rows.map((row) => [row.TRIGGER_NAME, row]));

    for (const trigger of requiredTriggers) {
      const installed = existing.get(trigger.name);
      if (installed) {
        if (installed.EVENT_MANIPULATION !== trigger.event || installed.ACTION_TIMING !== "BEFORE") {
          throw new Error(`Wallet ownership audit trigger ${trigger.name} exists with an unexpected definition`);
        }
        continue;
      }

      // Use mysql2's text-protocol query for CREATE TRIGGER. DDL trigger bodies
      // are compound stored-program statements and are not prepared statements.
      await connection.query(trigger.sql);
      console.info(`[Database] Installed immutable audit trigger: ${trigger.name}`);
    }
  } finally {
    connection.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("[Database] Failed to install wallet ownership audit protections:", error);
  process.exitCode = 1;
});
