import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { resolve } from "node:path";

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
