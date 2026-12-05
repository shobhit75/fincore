import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { queryMock, executeMock, createPoolMock, drizzleMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  executeMock: vi.fn(),
  createPoolMock: vi.fn(() => ({
    query: queryMock,
    execute: executeMock,
  })),
  drizzleMock: vi.fn(() => ({})),
}));

vi.mock("mysql2/promise", () => ({
  default: { createPool: createPoolMock },
}));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: drizzleMock }));
vi.mock("drizzle-orm", () => ({ eq: vi.fn() }));
vi.mock("../drizzle/schema", () => ({ users: {} }));

const originalDatabaseUrl = process.env.DATABASE_URL;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  queryMock.mockReset();
  executeMock.mockReset();
  createPoolMock.mockImplementation(() => ({
    query: queryMock,
    execute: executeMock,
  }));
  process.env.DATABASE_URL = "mysql://fincore:unit-test@127.0.0.1:3306/fincore_test";
});

afterEach(() => {
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

async function createTestPool() {
  const { getSqlPool } = await import("./db");
  const pool = await getSqlPool();
  if (!pool) throw new Error("Expected the configured test pool");
  return pool;
}

function mysqlError(code: string) {
  return Object.assign(new Error(code), { code });
}

describe("MySQL pool connection recovery policy", () => {
  it("closes idle connections before the server-side idle timeout", async () => {
    const pool = await createTestPool();
    expect(pool).toBeDefined();
    expect(createPoolMock).toHaveBeenCalledWith(expect.objectContaining({
      connectionLimit: 10,
      maxIdle: 5,
      idleTimeout: 240_000,
    }));
  });

  it("retries a read once on a new pool connection after a lost connection", async () => {
    const pool = await createTestPool();
    const rows = [{ ok: 1 }];
    queryMock
      .mockRejectedValueOnce(mysqlError("PROTOCOL_CONNECTION_LOST"))
      .mockResolvedValueOnce([rows, []]);

    await expect(pool.query("SELECT 1 AS ok")).resolves.toEqual([rows, []]);
    expect(queryMock).toHaveBeenCalledTimes(2);
  });

  it("also applies the one-time recovery to read-only execute statements", async () => {
    const pool = await createTestPool();
    const rows = [{ value: "InnoDB" }];
    executeMock
      .mockRejectedValueOnce(mysqlError("ECONNRESET"))
      .mockResolvedValueOnce([rows, []]);

    await expect(pool.execute("SHOW VARIABLES LIKE 'default_storage_engine'"))
      .resolves.toEqual([rows, []]);
    expect(executeMock).toHaveBeenCalledTimes(2);
  });

  it("never retries a write after a lost connection because commit outcome is unknown", async () => {
    const pool = await createTestPool();
    const connectionError = mysqlError("PROTOCOL_CONNECTION_LOST");
    executeMock.mockRejectedValueOnce(connectionError);

    await expect(pool.execute(
      "INSERT INTO ledger_entries (transaction_id) VALUES (?)",
      [42],
    )).rejects.toBe(connectionError);
    expect(executeMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry a read for authorization, syntax or other non-connection failures", async () => {
    const pool = await createTestPool();
    const queryError = mysqlError("ER_ACCESS_DENIED_ERROR");
    queryMock.mockRejectedValueOnce(queryError);

    await expect(pool.query("SELECT 1")).rejects.toBe(queryError);
    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});
