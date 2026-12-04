import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, getSqlPoolMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  getSqlPoolMock: vi.fn(),
}));
vi.mock("./db", () => ({ getSqlPool: getSqlPoolMock }));
import { getReadiness } from "./health";

describe("application readiness", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSqlPoolMock.mockResolvedValue({ query: queryMock });
  });

  it("requires database connectivity and the latest migration, and reports worker/backlog state", async () => {
    queryMock
      .mockResolvedValueOnce([[{ ok: 1 }], []])
      .mockResolvedValueOnce([[{ latest_migration: 1796414401000 }], []])
      .mockResolvedValueOnce([[{ pending: 4, dead_letter: 1 }], []])
      .mockResolvedValueOnce([[{ pending: 3, dead_letter: 2 }], []])
      .mockResolvedValueOnce([[{ last_seen: new Date() }], []]);

    const result = await getReadiness();
    expect(result.ready).toBe(true);
    expect(result.components).toMatchObject({
      database: "READY",
      migrations: "CURRENT",
      outboxWorker: "RUNNING",
      webhookDispatcher: "DISABLED",
    });
    expect(result.metrics).toMatchObject({
      outboxPending: 4,
      outboxDeadLetter: 1,
      webhookPending: 3,
      webhookDeadLetter: 2,
    });
  });

  it("returns not ready when migrations are behind", async () => {
    queryMock
      .mockResolvedValueOnce([[{ ok: 1 }], []])
      .mockResolvedValueOnce([[{ latest_migration: 1796414400000 }], []])
      .mockResolvedValueOnce([[{ pending: 0, dead_letter: 0 }], []])
      .mockResolvedValueOnce([[{ pending: 0, dead_letter: 0 }], []])
      .mockResolvedValueOnce([[{ last_seen: null }], []]);
    const result = await getReadiness();
    expect(result.ready).toBe(false);
    expect(result.components.migrations).toBe("OUTDATED");
    expect(result.components.outboxWorker).toBe("NOT_SEEN");
  });

  it("fails closed when the database or migration metadata cannot be queried", async () => {
    queryMock.mockRejectedValueOnce(new Error("database unavailable"));
    const result = await getReadiness();
    expect(result.ready).toBe(false);
    expect(result.components.database).toBe("UNAVAILABLE");
  });

  it("does not return SQL details in the readiness response", async () => {
    queryMock
      .mockResolvedValueOnce([[{ ok: 1 }], []])
      .mockResolvedValueOnce([[{ latest_migration: 1796414401000 }], []])
      .mockResolvedValueOnce([[{ pending: 0, dead_letter: 0 }], []])
      .mockRejectedValueOnce(new Error("secret sql details"));
    const result = await getReadiness();
    expect(result.ready).toBe(false);
    expect(JSON.stringify(result)).not.toContain("secret sql details");
  });
});
