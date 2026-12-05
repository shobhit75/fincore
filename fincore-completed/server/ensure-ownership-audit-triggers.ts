import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "./db";

const requiredTriggers = [
  {
    name: "wallet_ownership_events_no_update",
    event: "UPDATE",
    marker: "WALLET_OWNERSHIP_EVENTS IS APPEND-ONLY",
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
    marker: "WALLET_OWNERSHIP_EVENTS IS APPEND-ONLY",
    sql: `CREATE TRIGGER \`wallet_ownership_events_no_delete\`
      BEFORE DELETE ON \`wallet_ownership_events\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'wallet_ownership_events is append-only';
      END`,
  },
  {
    name: "access_role_events_no_update",
    event: "UPDATE",
    marker: "ACCESS_ROLE_EVENTS IS APPEND-ONLY",
    sql: `CREATE TRIGGER \`access_role_events_no_update\`
      BEFORE UPDATE ON \`access_role_events\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'access_role_events is append-only';
      END`,
  },
  {
    name: "access_role_events_no_delete",
    event: "DELETE",
    marker: "ACCESS_ROLE_EVENTS IS APPEND-ONLY",
    sql: `CREATE TRIGGER \`access_role_events_no_delete\`
      BEFORE DELETE ON \`access_role_events\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'access_role_events is append-only';
      END`,
  },
  {
    name: "access_roles_no_update",
    event: "UPDATE",
    marker: "ACCESS_ROLES CATALOG IS IMMUTABLE",
    sql: `CREATE TRIGGER \`access_roles_no_update\`
      BEFORE UPDATE ON \`access_roles\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'access_roles catalog is immutable';
      END`,
  },
  {
    name: "access_roles_no_delete",
    event: "DELETE",
    marker: "ACCESS_ROLES CATALOG IS IMMUTABLE",
    sql: `CREATE TRIGGER \`access_roles_no_delete\`
      BEFORE DELETE ON \`access_roles\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'access_roles catalog is immutable';
      END`,
  },
  {
    name: "access_rbac_guard_no_update",
    event: "UPDATE",
    marker: "ACCESS_RBAC_GUARD IS IMMUTABLE",
    sql: `CREATE TRIGGER \`access_rbac_guard_no_update\`
      BEFORE UPDATE ON \`access_rbac_guard\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'access_rbac_guard is immutable';
      END`,
  },
  {
    name: "access_rbac_guard_no_delete",
    event: "DELETE",
    marker: "ACCESS_RBAC_GUARD IS IMMUTABLE",
    sql: `CREATE TRIGGER \`access_rbac_guard_no_delete\`
      BEFORE DELETE ON \`access_rbac_guard\`
      FOR EACH ROW
      BEGIN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'access_rbac_guard is immutable';
      END`,
  },
] as const;

function quoteMysqlAccountPart(value: string, label: string): string {
  if (!/^[A-Za-z0-9_.%$-]+$/.test(value)) {
    throw new Error(`Invalid ${label} for runtime database principal`);
  }
  return `'${value}'`;
}

function quoteMysqlSchema(value: string): string {
  if (!/^[A-Za-z0-9_$-]+$/.test(value)) {
    throw new Error("Invalid runtime database schema name");
  }
  return `\`${value}\``;
}

async function restrictRuntimeDatabasePrincipal(
  connection: PoolConnection,
): Promise<void> {
  const username = process.env.FINCORE_RUNTIME_DB_USER;
  const host = process.env.FINCORE_RUNTIME_DB_HOST ?? "%";
  const schema = process.env.FINCORE_RUNTIME_DB_NAME;
  if (!username && !schema) return;
  if (!username || !schema) {
    throw new Error("FINCORE_RUNTIME_DB_USER and FINCORE_RUNTIME_DB_NAME must be supplied together");
  }

  const userSql = quoteMysqlAccountPart(username, "user");
  const hostSql = quoteMysqlAccountPart(host, "host");
  const schemaSql = quoteMysqlSchema(schema);
  const [currentRows] = await connection.query<(RowDataPacket & { db_account: string })[]>(
    "SELECT CURRENT_USER() AS db_account",
  );
  const currentUser = String(currentRows[0]?.db_account ?? "");
  if (currentUser.toLowerCase().startsWith(`${username.toLowerCase()}@`)) {
    throw new Error("Migration and runtime database identities must be different");
  }

  await connection.query(`REVOKE ALL PRIVILEGES, GRANT OPTION FROM ${userSql}@${hostSql}`);
  await connection.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ${schemaSql}.* TO ${userSql}@${hostSql}`,
  );
  console.info(`[Database] Restricted runtime principal ${username}@${host} to CRUD on ${schema}`);
}

async function main(): Promise<void> {
  const pool = await getSqlPool();
  if (!pool) {
    throw new Error("DATABASE_URL is required to install wallet ownership and access-control audit protections");
  }

  const connection = await pool.getConnection();
  try {
    const [rows] = await connection.query<(RowDataPacket & {
      TRIGGER_NAME: string;
      EVENT_MANIPULATION: string;
      ACTION_TIMING: string;
      ACTION_STATEMENT: string;
    })[]>(
`SELECT TRIGGER_NAME, EVENT_MANIPULATION, ACTION_TIMING, ACTION_STATEMENT FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME IN (${requiredTriggers.map(() => "?").join(", ")})`,
      requiredTriggers.map((trigger) => trigger.name),
    );
    const existing = new Map(rows.map((row) => [row.TRIGGER_NAME, row]));

    for (const trigger of requiredTriggers) {
      const installed = existing.get(trigger.name);
      if (installed) {
        const actionStatement = String(installed.ACTION_STATEMENT ?? "").toUpperCase();
        if (
          installed.EVENT_MANIPULATION !== trigger.event ||
          installed.ACTION_TIMING !== "BEFORE" ||
          !actionStatement.includes("SIGNAL SQLSTATE '45000'") ||
          !actionStatement.includes(trigger.marker)
        ) {
          throw new Error(`Append-only audit trigger ${trigger.name} exists with an unexpected definition`);
        }
        continue;
      }

      // Use mysql2's text-protocol query for CREATE TRIGGER. DDL trigger bodies
      // are compound stored-program statements and are not prepared statements.
      await connection.query(trigger.sql);
      console.info(`[Database] Installed immutable audit trigger: ${trigger.name}`);
    }

    // Docker's MYSQL_USER bootstrap grants ALL on the database. Revoke DDL and
    // trigger privileges before the app starts so a runtime compromise cannot
    // drop the audit triggers or change the schema. Runtime needs CRUD only.
    await restrictRuntimeDatabasePrincipal(connection);
  } finally {
    connection.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("[Database] Failed to install wallet ownership audit protections:", error);
  process.exitCode = 1;
});
