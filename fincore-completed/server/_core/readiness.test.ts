import type { Pool } from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
import { inspectReadiness, REQUIRED_MIGRATION_CREATED_AT } from "./readiness";

function poolWithResults(results: unknown[]): Pool {
  const query = vi.fn();
  for (const result of results) query.mockResolvedValueOnce(result);
  return { query } as unknown as Pool;
}

const mysqlRows = (rows: unknown[]) => [rows, []];

describe("runtime readiness", () => {
  it("reports ready when database and schema are current, even if the durable outbox has pending work", async () => {
    const pool = poolWithResults([
      mysqlRows([{ healthy: 1 }]),
      mysqlRows([{ latest_migration: String(REQUIRED_MIGRATION_CREATED_AT) }]),
      mysqlRows([{ has_pending: 1, has_dead_lettered: 0 }]),
    ]);

    await expect(inspectReadiness(pool)).resolves.toEqual({
      status: "ready",
      checks: {
        database: "ok",
        migrations: "current",
        outbox: "pending",
      },
    });
  });

  it("reports not ready when the required migration is missing or behind", async () => {
    const pool = poolWithResults([
      mysqlRows([{ healthy: 1 }]),
      mysqlRows([{ latest_migration: REQUIRED_MIGRATION_CREATED_AT - 1 }]),
      mysqlRows([{ has_pending: 0, has_dead_lettered: 0 }]),
    ]);

    await expect(inspectReadiness(pool)).resolves.toMatchObject({
      status: "not_ready",
      checks: { database: "ok", migrations: "behind", outbox: "empty" },
    });
  });

  it("reports not ready when the migration ledger cannot be inspected", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce(mysqlRows([{ healthy: 1 }]))
      .mockRejectedValueOnce(new Error("private database error"))
      .mockResolvedValueOnce(mysqlRows([{ has_pending: 0 }]));
    const pool = { query } as unknown as Pool;

    const result = await inspectReadiness(pool);
    expect(result).toEqual({
      status: "not_ready",
      checks: {
        database: "ok",
        migrations: "unavailable",
        outbox: "empty",
      },
    });
    expect(JSON.stringify(result)).not.toContain("private database error");
  });

  it("reports dead-lettered outbox state without treating it as a readiness outage", async () => {
    const pool = poolWithResults([
      mysqlRows([{ healthy: 1 }]),
      mysqlRows([{ latest_migration: REQUIRED_MIGRATION_CREATED_AT }]),
      mysqlRows([{ has_pending: 1, has_dead_lettered: 1 }]),
    ]);

    await expect(inspectReadiness(pool)).resolves.toMatchObject({
      status: "ready",
      checks: { database: "ok", migrations: "current", outbox: "pending_and_dead_lettered" },
    });
  });

  it("reports not ready when the outbox table cannot be inspected", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce(mysqlRows([{ healthy: 1 }]))
      .mockResolvedValueOnce(mysqlRows([{ latest_migration: REQUIRED_MIGRATION_CREATED_AT }]))
      .mockRejectedValueOnce(new Error("outbox query failed"));
    const pool = { query } as unknown as Pool;

    await expect(inspectReadiness(pool)).resolves.toMatchObject({
      status: "not_ready",
      checks: { database: "ok", migrations: "current", outbox: "unavailable" },
    });
  });

  it("fails closed when no SQL pool is configured", async () => {
    await expect(inspectReadiness(null)).resolves.toEqual({
      status: "not_ready",
      checks: {
        database: "unavailable",
        migrations: "unavailable",
        outbox: "unavailable",
      },
    });
  });

  it("does not query migrations or outbox when the database health query fails", async () => {
    const query = vi.fn().mockRejectedValue(new Error("connection refused"));
    const pool = { query } as unknown as Pool;

    await expect(inspectReadiness(pool)).resolves.toMatchObject({
      status: "not_ready",
      checks: { database: "unavailable", migrations: "unavailable", outbox: "unavailable" },
    });
    expect(query).toHaveBeenCalledTimes(1);
  });
});
