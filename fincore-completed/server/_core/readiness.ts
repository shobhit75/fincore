import type { Pool, RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "../db";

// Epoch-millisecond value recorded by Drizzle for migration 0007_outbox_delivery.
// The outbox worker depends on the delivery lease, retry and dead-letter columns.
export const REQUIRED_MIGRATION_CREATED_AT = 1796403600000;

export type ReadinessReport = {
  status: "ready" | "not_ready";
  checks: {
    database: "ok" | "unavailable";
    migrations: "current" | "behind" | "unavailable";
    outbox: "empty" | "pending" | "dead_lettered" | "pending_and_dead_lettered" | "unavailable";
  };
};

type LatestMigrationRow = RowDataPacket & {
  latest_migration: number | string | null;
};

type PendingOutboxRow = RowDataPacket & {
  has_pending: number | string | boolean;
  has_dead_lettered: number | string | boolean;
};

/**
 * Inspect one already-configured MySQL pool.
 *
 * Unpublished outbox records are reported but do not make the process
 * unready: the outbox is a durable queue, and the generic dispatcher is
 * optional and disabled by default. Failure to inspect the outbox table is not healthy.
 */
export async function inspectReadiness(pool: Pool | null): Promise<ReadinessReport> {
  const report: ReadinessReport = {
    status: "not_ready",
    checks: {
      database: "unavailable",
      migrations: "unavailable",
      outbox: "unavailable",
    },
  };

  if (!pool) return report;

  try {
    await pool.query("SELECT 1 AS healthy");
    report.checks.database = "ok";
  } catch {
    return report;
  }

  try {
    const [rows] = await pool.query<LatestMigrationRow[]>(
      "SELECT COALESCE(MAX(created_at), 0) AS latest_migration FROM __drizzle_migrations",
    );
    const latestMigration = Number(rows[0]?.latest_migration ?? 0);
    report.checks.migrations = Number.isFinite(latestMigration)
      && latestMigration >= REQUIRED_MIGRATION_CREATED_AT
      ? "current"
      : "behind";
  } catch {
    report.checks.migrations = "unavailable";
  }

  try {
    const [rows] = await pool.query<PendingOutboxRow[]>(
      "SELECT EXISTS(SELECT 1 FROM outbox_events WHERE published_at IS NULL AND dead_lettered_at IS NULL) AS has_pending, EXISTS(SELECT 1 FROM outbox_events WHERE dead_lettered_at IS NOT NULL) AS has_dead_lettered",
    );
    const hasPending = Number(rows[0]?.has_pending ?? 0) === 1;
    const hasDeadLettered = Number(rows[0]?.has_dead_lettered ?? 0) === 1;
    report.checks.outbox = hasPending && hasDeadLettered
      ? "pending_and_dead_lettered"
      : hasPending
        ? "pending"
        : hasDeadLettered
          ? "dead_lettered"
          : "empty";
  } catch {
    report.checks.outbox = "unavailable";
  }

  report.status = report.checks.database === "ok"
    && report.checks.migrations === "current"
    && report.checks.outbox !== "unavailable"
    ? "ready"
    : "not_ready";

  return report;
}

/** Resolve the application's configured SQL pool and produce a safe probe response. */
export async function getRuntimeReadiness(): Promise<ReadinessReport> {
  try {
    return await inspectReadiness(await getSqlPool());
  } catch {
    return {
      status: "not_ready",
      checks: {
        database: "unavailable",
        migrations: "unavailable",
        outbox: "unavailable",
      },
    };
  }
}
