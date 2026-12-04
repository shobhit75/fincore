import mysql, { type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { resolve } from "node:path";

async function waitForDatabase(pool: Pool, maxAttempts = 30): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await pool.query("SELECT 1 AS ready");
      return;
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts) break;
      if (attempt === 1 || attempt % 5 === 0) {
        console.warn(JSON.stringify({
          level: "warn",
          event: "database_not_ready_retry",
          attempt,
          maxAttempts,
        }));
      }
      const delayMs = Math.min(1_000 + attempt * 250, 3_000);
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new Error(`MySQL did not become ready after ${maxAttempts} attempts`, { cause: lastError });
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to apply FinCore migrations");
  }

  const pool = mysql.createPool({
    uri: connectionString,
    connectionLimit: 1,
  });

  try {
    await waitForDatabase(pool);
    await migrate(drizzle(pool), {
      migrationsFolder: resolve(process.cwd(), "drizzle"),
    });
    console.info(JSON.stringify({
      level: "info",
      event: "database_migrations_applied",
      migrationsFolder: resolve(process.cwd(), "drizzle"),
    }));
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("[migrate] Database migration failed", error);
  process.exitCode = 1;
});
