import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type ResultSetHeader } from "mysql2/promise";
import { authSessions, InsertUser, users } from "../drizzle/schema";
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
  const database = await getDb();
  if (!database) throw new Error("Database is not available; refusing to issue an untracked session");
  if (!Number.isSafeInteger(session.userId) || session.userId < 1) {
    throw new Error("A valid database user is required for a persistent session");
  }
  if (!/^[a-f0-9]{64}$/.test(session.tokenHash)) {
    throw new Error("Session token hash must be a SHA-256 hex digest");
  }
  if (session.expiresAt.getTime() <= session.issuedAt.getTime()) {
    throw new Error("Session expiry must be later than session issuance");
  }

  await database.insert(authSessions).values(session);
}

/**
 * Returns true only for the exact issued token, user and session ID while the
 * record is unrevoked and unexpired. Database errors intentionally propagate.
 */
export async function isAuthSessionActive(
  sessionId: string,
  userId: number,
  tokenHash: string,
  now = new Date(),
): Promise<boolean> {
  const database = await getDb();
  if (!database) throw new Error("Database is not available; refusing session authentication");
  const matches = await database
    .select({ id: authSessions.id })
    .from(authSessions)
    .where(and(
      eq(authSessions.sessionId, sessionId),
      eq(authSessions.userId, userId),
      eq(authSessions.tokenHash, tokenHash),
      isNull(authSessions.revokedAt),
      gt(authSessions.expiresAt, now),
    ))
    .limit(1);
  return matches.length === 1;
}

/** Revoke only the current session, matched by its signed ID, owner and token hash. */
export async function revokeAuthSession(input: {
  sessionId: string;
  userId: number;
  tokenHash: string;
  revokedAt?: Date;
}): Promise<void> {
  const database = await getDb();
  if (!database) throw new Error("Database is not available; refusing to claim logout succeeded");
  if (!/^[a-f0-9]{64}$/.test(input.tokenHash)) {
    throw new Error("Session token hash must be a SHA-256 hex digest");
  }

  await database
    .update(authSessions)
    .set({
      revokedAt: input.revokedAt ?? new Date(),
      revocationReason: "LOGOUT",
    })
    .where(and(
      eq(authSessions.sessionId, input.sessionId),
      eq(authSessions.userId, input.userId),
      eq(authSessions.tokenHash, input.tokenHash),
      isNull(authSessions.revokedAt),
    ));
}

export type ActiveAuthSession = {
  sessionId: string;
  issuedAt: Date;
  expiresAt: Date;
};

/** List only active sessions belonging to the authenticated customer. */
export async function listActiveAuthSessionsForUser(
  userId: number,
  now = new Date(),
): Promise<ActiveAuthSession[]> {
  const database = await getDb();
  if (!database) throw new Error("Database is not available; refusing session inventory");

  return database
    .select({
      sessionId: authSessions.sessionId,
      issuedAt: authSessions.issuedAt,
      expiresAt: authSessions.expiresAt,
    })
    .from(authSessions)
    .where(and(
      eq(authSessions.userId, userId),
      isNull(authSessions.revokedAt),
      gt(authSessions.expiresAt, now),
    ))
    .orderBy(desc(authSessions.issuedAt))
    .limit(25);
}

/**
 * Revoke one active session only when it belongs to userId.
 * Missing, expired, already-revoked and foreign sessions all return false.
 */
export async function revokeAuthSessionForUser(
  userId: number,
  sessionId: string,
  revokedAt = new Date(),
): Promise<boolean> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing session revocation");
  const [result] = await pool.execute<ResultSetHeader>(
    "UPDATE auth_sessions SET revoked_at = ?, revocation_reason = ? WHERE user_id = ? AND session_id = ? AND revoked_at IS NULL AND expires_at > ?",
    [revokedAt, "REVOKED_BY_USER", userId, sessionId, revokedAt],
  );
  return result.affectedRows > 0;
}

/** Revoke every other active session while preserving the caller's current session. */
export async function revokeOtherAuthSessionsForUser(
  userId: number,
  currentSessionId: string,
  revokedAt = new Date(),
): Promise<number> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing session revocation");
  const [result] = await pool.execute<ResultSetHeader>(
    "UPDATE auth_sessions SET revoked_at = ?, revocation_reason = ? WHERE user_id = ? AND session_id <> ? AND revoked_at IS NULL AND expires_at > ?",
    [revokedAt, "REVOKED_BY_USER", userId, currentSessionId, revokedAt],
  );
  return result.affectedRows;
}

// TODO: add feature queries here as your schema grows.

/** Raw pool access for explicit, multi-statement ledger transactions. */
export async function getSqlPool(): Promise<Pool | null> {
  if (!_pool && process.env.DATABASE_URL) await getDb();
  return _pool;
}
