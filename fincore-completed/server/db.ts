import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { InsertUser, users } from "../drizzle/schema";
import { ENV } from './_core/env';

// The managed database closes a connection after about 340 seconds without
// traffic, and TCP keep-alive does not prevent it. Keep this pool when changing
// the file: it closes idle connections first, so a request after a quiet period
// does not pick up a connection the server already dropped.
const IDLE_TIMEOUT_MS = 240_000;
const CONNECTION_LOST_CODES = new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "EPIPE"]);

function isConnectionLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}

function isReadStatement(query: unknown): boolean {
  const sql = typeof query === "string" ? query : (query as { sql?: unknown } | null)?.sql;
  return typeof sql === "string" && /^\s*(select|show)\b/i.test(sql);
}

function createDb(uri: string) {
  const pool = mysql.createPool({
    uri,
    connectionLimit: 10,
    // mysql2 closes idle connections only when maxIdle is below connectionLimit.
    maxIdle: 5,
    idleTimeout: IDLE_TIMEOUT_MS,
  });

  // Retry a read once on another connection when its connection was lost.
  // Writes are not retried: a lost connection cannot tell whether they applied.
  for (const method of ["query", "execute"] as const) {
    const run = pool[method].bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const runWithRetry = async (...args: unknown[]) => {
      try {
        return await run(...args);
      } catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }

  _pool = pool;
  return drizzle(pool);
}

let _db: ReturnType<typeof createDb> | null = null;
let _pool: Pool | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = createDb(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    throw new Error("Database is not available");
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = 'admin';
      updateSet.role = 'admin';
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: updateSet,
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);

  return result.length > 0 ? result[0] : undefined;
}

export type CreateAuthSessionInput = {
  sessionId: string;
  userId: number;
  tokenHash: string;
  issuedAt: Date;
  expiresAt: Date;
};

/** Persist a signed session before its token is sent to a browser. */
export async function createAuthSession(session: CreateAuthSessionInput): Promise<void> {
  if (!Number.isSafeInteger(session.userId) || session.userId < 1) {
    throw new Error("A valid database user is required for a persistent session");
  }
  if (!/^[a-f0-9]{64}$/.test(session.tokenHash)) {
    throw new Error("Session token hash must be a SHA-256 hex digest");
  }
  if (session.expiresAt.getTime() <= session.issuedAt.getTime()) {
    throw new Error("Session expiry must be later than session issuance");
  }
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing to issue an untracked session");
  await pool.execute(
    "INSERT INTO auth_sessions (session_id, user_id, token_hash, issued_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    [session.sessionId, session.userId, session.tokenHash, session.issuedAt, session.expiresAt],
  );
}

/** Match session ID, account owner, exact token hash, expiry and revocation state. */
export async function isAuthSessionActive(
  sessionId: string,
  userId: number,
  tokenHash: string,
  now = new Date(),
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) return false;
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing session authentication");
  const [rows] = await pool.execute<RowDataPacket[]>(
    "SELECT id FROM auth_sessions WHERE session_id = ? AND user_id = ? AND token_hash = ? AND revoked_at IS NULL AND expires_at > ? LIMIT 1",
    [sessionId, userId, tokenHash, now],
  );
  return rows.length === 1;
}

/** Revoke only the exact active session presented by its owner. */
export async function revokeAuthSession(input: {
  sessionId: string;
  userId: number;
  tokenHash: string;
  revokedAt?: Date;
}): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(input.tokenHash)) {
    throw new Error("Session token hash must be a SHA-256 hex digest");
  }
  const revokedAt = input.revokedAt ?? new Date();
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing to claim logout succeeded");
  const [result] = await pool.execute<ResultSetHeader>(
    "UPDATE auth_sessions SET revoked_at = ?, revocation_reason = 'LOGOUT' WHERE session_id = ? AND user_id = ? AND token_hash = ? AND revoked_at IS NULL AND expires_at > ?",
    [revokedAt, input.sessionId, input.userId, input.tokenHash, revokedAt],
  );
  return result.affectedRows > 0;
}

export type ActiveAuthSession = {
  sessionId: string;
  issuedAt: Date;
  expiresAt: Date;
};

/** List at most 25 active sessions for one customer; never return token hashes. */
export async function listActiveAuthSessionsForUser(
  userId: number,
  now = new Date(),
): Promise<ActiveAuthSession[]> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing session inventory");
  const [rows] = await pool.execute<(RowDataPacket & ActiveAuthSession)[]>(
    "SELECT session_id AS sessionId, issued_at AS issuedAt, expires_at AS expiresAt FROM auth_sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY issued_at DESC LIMIT 25",
    [userId, now],
  );
  return rows;
}

/** Missing, expired, already-revoked and foreign sessions all return false. */
export async function revokeAuthSessionForUser(
  userId: number,
  sessionId: string,
  revokedAt = new Date(),
): Promise<boolean> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing session revocation");
  const [result] = await pool.execute<ResultSetHeader>(
    "UPDATE auth_sessions SET revoked_at = ?, revocation_reason = 'REVOKED_BY_USER' WHERE user_id = ? AND session_id = ? AND revoked_at IS NULL AND expires_at > ?",
    [revokedAt, userId, sessionId, revokedAt],
  );
  return result.affectedRows > 0;
}

/** Revoke all other active sessions without terminating the current request session. */
export async function revokeOtherAuthSessionsForUser(
  userId: number,
  currentSessionId: string,
  revokedAt = new Date(),
): Promise<number> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing session revocation");
  const [result] = await pool.execute<ResultSetHeader>(
    "UPDATE auth_sessions SET revoked_at = ?, revocation_reason = 'REVOKED_BY_USER' WHERE user_id = ? AND session_id <> ? AND revoked_at IS NULL AND expires_at > ?",
    [revokedAt, userId, currentSessionId, revokedAt],
  );
  return result.affectedRows;
}

/** Raw pool access for explicit, multi-statement ledger transactions. */
export async function getSqlPool(): Promise<Pool | null> {
  if (!_pool && process.env.DATABASE_URL) await getDb();
  return _pool;
}
