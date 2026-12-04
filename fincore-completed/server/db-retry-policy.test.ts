import { describe, expect, it } from "vitest";
import { shouldRetryDatabaseRead } from "./db-retry-policy";

const connectionLost = (code = "PROTOCOL_CONNECTION_LOST") => ({ code });

describe("database retry policy", () => {
  it("allows one retry candidate for explicit SELECT and SHOW reads", () => {
    expect(shouldRetryDatabaseRead("SELECT 1", connectionLost())).toBe(true);
    expect(shouldRetryDatabaseRead("  select * FROM users", connectionLost("ECONNRESET"))).toBe(true);
    expect(shouldRetryDatabaseRead("SHOW TABLES", connectionLost("EPIPE"))).toBe(true);
  });

  it("recognizes mysql2 query configuration objects", () => {
    expect(shouldRetryDatabaseRead({ sql: "SELECT 1" }, connectionLost())).toBe(true);
  });

  it("never retries writes whose acknowledgement may have been lost", () => {
    for (const statement of [
      "INSERT INTO ledger_entries (amount) VALUES (10)",
      "UPDATE wallets SET balance = 0",
      "DELETE FROM transfers WHERE id = 1",
      "REPLACE INTO users (openId) VALUES ('customer')",
    ]) {
      expect(shouldRetryDatabaseRead(statement, connectionLost())).toBe(false);
    }
  });

  it("does not infer that ambiguous statements are safe reads", () => {
    expect(shouldRetryDatabaseRead("WITH selected AS (SELECT 1) SELECT * FROM selected", connectionLost())).toBe(false);
    expect(shouldRetryDatabaseRead("CALL update_wallet()", connectionLost())).toBe(false);
    expect(shouldRetryDatabaseRead({ sql: "UPDATE wallets SET balance = 0" }, connectionLost())).toBe(false);
  });

  it("does not retry SQL errors or unrelated transport errors", () => {
    expect(shouldRetryDatabaseRead("SELECT 1", { code: "ER_LOCK_DEADLOCK" })).toBe(false);
    expect(shouldRetryDatabaseRead("SELECT 1", { code: "ECONNREFUSED" })).toBe(false);
    expect(shouldRetryDatabaseRead("SELECT 1", new Error("connection closed"))).toBe(false);
  });

  it("does not retry when the SQL statement or error is unavailable", () => {
    expect(shouldRetryDatabaseRead(undefined, connectionLost())).toBe(false);
    expect(shouldRetryDatabaseRead("SELECT 1", null)).toBe(false);
  });
});
