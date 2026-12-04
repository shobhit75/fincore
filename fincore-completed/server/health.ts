import type { RowDataPacket } from "mysql2/promise";
import { getSqlPool } from "./db";

// Migration 0009 adds the persistent customer session registry required by authenticated customer requests.
const EXPECTED_MIGRATION_EPOCH_MS = 1796414401000;

export type ReadinessResult = {
  ready: boolean;
  checkedAt: string;
  components: {
    database: "READY" | "UNAVAILABLE";
    migrations: "CURRENT" | "OUTDATED" | "UNKNOWN";
    outboxWorker: "RUNNING" | "STALE" | "NOT_SEEN";
    webhookDispatcher: "ENABLED" | "DISABLED";
  };
  metrics: {
    latestMigrationEpochMs: number | null;
    outboxPending: number | null;
    outboxDeadLetter: number | null;
    webhookPending: number | null;
    webhookDeadLetter: number | null;
    workerLastSeenAt: string | null;
  };
};

export async function getReadiness(): Promise<ReadinessResult> {
  const result: ReadinessResult = {
    ready: false,
    checkedAt: new Date().toISOString(),
    components: {
      database: "UNAVAILABLE",
      migrations: "UNKNOWN",
      outboxWorker: "NOT_SEEN",
      webhookDispatcher: process.env.FINCORE_OUTBOX_ENABLED === "true" ? "ENABLED" : "DISABLED",
    },
    metrics: {
      latestMigrationEpochMs: null,
      outboxPending: null,
      outboxDeadLetter: null,
      webhookPending: null,
      webhookDeadLetter: null,
      workerLastSeenAt: null,
    },
  };

  const pool = await getSqlPool();
  if (!pool) return result;
  try {
    await pool.query("SELECT 1 AS ok");
    result.components.database = "READY";

    const [migrationRows] = await pool.query<RowDataPacket[]>(
      "SELECT MAX(created_at) AS latest_migration FROM __drizzle_migrations",
    );
    const latest = migrationRows[0]?.latest_migration;
    if (latest === null || latest === undefined) {
      result.components.migrations = "UNKNOWN";
    } else {
      result.metrics.latestMigrationEpochMs = Number(latest);
      result.components.migrations = Number(latest) >= EXPECTED_MIGRATION_EPOCH_MS ? "CURRENT" : "OUTDATED";
    }

    const [queueRows] = await pool.query<RowDataPacket[]>(
      "SELECT SUM(status IN ('PENDING','PROCESSING')) AS pending, SUM(status = 'DEAD_LETTER') AS dead_letter FROM outbox_deliveries",
    );
    result.metrics.outboxPending = Number(queueRows[0]?.pending ?? 0);
    result.metrics.outboxDeadLetter = Number(queueRows[0]?.dead_letter ?? 0);

    const [webhookRows] = await pool.query<RowDataPacket[]>(
      "SELECT SUM(status IN ('PENDING','PROCESSING')) AS pending, SUM(status = 'DEAD_LETTER') AS dead_letter FROM outbox_webhook_deliveries",
    );
    result.metrics.webhookPending = Number(webhookRows[0]?.pending ?? 0);
    result.metrics.webhookDeadLetter = Number(webhookRows[0]?.dead_letter ?? 0);

    const [workerRows] = await pool.query<RowDataPacket[]>(
      "SELECT MAX(last_seen_at) AS last_seen FROM worker_heartbeats WHERE worker_name LIKE 'fincore-%'",
    );
    const workerLastSeen = workerRows[0]?.last_seen as Date | string | null | undefined;
    if (workerLastSeen) {
      const workerDate = workerLastSeen instanceof Date ? workerLastSeen : new Date(workerLastSeen);
      result.metrics.workerLastSeenAt = workerDate.toISOString();
      result.components.outboxWorker = Date.now() - workerDate.getTime() <= 90_000 ? "RUNNING" : "STALE";
    } else {
      result.components.outboxWorker = "NOT_SEEN";
    }

    result.ready = result.components.database === "READY" && result.components.migrations === "CURRENT";
  } catch {
    // Readiness is deliberately a coarse, secret-free operational result.
    // Detailed SQL exceptions are retained in server logs, not returned publicly.
    result.ready = false;
  }
  return result;
}
