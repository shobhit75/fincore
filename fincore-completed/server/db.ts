import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { InsertUser, users } from "../drizzle/schema";
import { ENV } from './_core/env';
import { isAccessRole, type AccessRole } from "./access-control";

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
    const persistedUser = await getUserByOpenId(user.openId);
    if (persistedUser) await ensureDefaultAccessRole(persistedUser.id, persistedUser.role);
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

export type AccessControlUser = {
  id: number;
  name: string | null;
  email: string | null;
  legacyRole: "user" | "admin";
  roles: AccessRole[];
};

export type AccessRoleEvent = {
  id: number;
  actorUserId: number | null;
  targetUserId: number;
  roleName: AccessRole;
  eventType: "ASSIGNED" | "REVOKED" | "BACKFILLED";
  reason: string;
  createdAt: Date | string;
};

function parseAccessRoles(rows: Array<{ role_name: string }>): AccessRole[] {
  const roles: AccessRole[] = [];
  for (const row of rows) {
    if (!isAccessRole(row.role_name)) {
      throw new Error("An unknown persisted access role was encountered; refusing authorization");
    }
    roles.push(row.role_name);
  }
  return roles;
}

/** Ensure OAuth-created users receive a durable default role after the RBAC migration. */
export async function ensureDefaultAccessRole(userId: number, legacyRole: "user" | "admin"): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId < 1) return;
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing to provision access roles");
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query("SELECT guard_id FROM access_rbac_guard WHERE guard_id = 1 FOR UPDATE");
    const [activeRows] = await connection.execute<RowDataPacket[]>(
      "SELECT role_name FROM access_user_roles WHERE user_id = ? AND revoked_at IS NULL LIMIT 1 FOR UPDATE",
      [userId],
    );
    if (activeRows.length === 0) {
      const roleName: AccessRole = legacyRole === "admin" ? "platform_admin" : "customer";
      await connection.execute(
        "INSERT INTO access_user_roles (user_id, role_name, assigned_by, assigned_at) VALUES (?, ?, NULL, CURRENT_TIMESTAMP)",
        [userId, roleName],
      );
      await connection.execute(
        "INSERT INTO access_role_events (actor_user_id, target_user_id, role_name, event_type, reason) VALUES (NULL, ?, ?, 'ASSIGNED', ?)",
        [userId, roleName, "Default role provisioned from canonical OAuth account type"],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

/** Return current persisted roles; unknown database values fail closed. */
export async function getUserAccessRoles(userId: number): Promise<AccessRole[]> {
  if (!Number.isSafeInteger(userId) || userId < 1) return [];
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing access-control lookup");
  const [rows] = await pool.execute<(RowDataPacket & { role_name: string })[]>(
    "SELECT role_name FROM access_user_roles WHERE user_id = ? AND revoked_at IS NULL ORDER BY role_name",
    [userId],
  );
  return parseAccessRoles(rows);
}

export async function listAccessControlUsers(limit = 100): Promise<AccessControlUser[]> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing access-control directory");
  const boundedLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const [rows] = await pool.query<(RowDataPacket & {
    id: number; name: string | null; email: string | null;
    legacyRole: "user" | "admin"; accessRoles: string | null;
  })[]>(
    `SELECT u.id, u.name, u.email, u.role AS legacyRole,
      GROUP_CONCAT(ur.role_name ORDER BY ur.role_name SEPARATOR ',') AS accessRoles
     FROM users u
     LEFT JOIN access_user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
     GROUP BY u.id, u.name, u.email, u.role
     ORDER BY u.id DESC
     LIMIT ${boundedLimit}`,
  );
  return rows.map(row => ({
    id: Number(row.id), name: row.name, email: row.email,
    legacyRole: row.legacyRole,
    roles: row.accessRoles ? parseAccessRoles(row.accessRoles.split(",").map(role_name => ({ role_name }))) : [],
  }));
}

export async function listAccessRoleEvents(limit = 100): Promise<AccessRoleEvent[]> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing access-role audit history");
  const boundedLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const [rows] = await pool.query<(RowDataPacket & {
    id: number; actorUserId: number | null; targetUserId: number;
    roleName: string; eventType: "ASSIGNED" | "REVOKED" | "BACKFILLED";
    reason: string; createdAt: Date | string;
  })[]>(
    `SELECT id, actor_user_id AS actorUserId, target_user_id AS targetUserId,
      role_name AS roleName, event_type AS eventType, reason, created_at AS createdAt
     FROM access_role_events ORDER BY created_at DESC, id DESC LIMIT ${boundedLimit}`,
  );
  return rows.map(row => {
    if (!isAccessRole(row.roleName)) throw new Error("Unknown access role in audit history");
    return {
      id: Number(row.id),
      actorUserId: row.actorUserId === null ? null : Number(row.actorUserId),
      targetUserId: Number(row.targetUserId),
      roleName: row.roleName,
      eventType: row.eventType,
      reason: row.reason,
      createdAt: row.createdAt,
    };
  });
}

/**
 * Change roles inside one transaction, serializing grants and revocations.
 * The actor and target are loaded from the database; the service itself also
 * verifies that the actor currently holds platform_admin.
 */
export async function setUserAccessRole(input: {
  actorUserId: number;
  targetUserId: number;
  roleName: AccessRole;
  action: "ASSIGN" | "REVOKE";
  reason: string;
}): Promise<AccessRole[]> {
  if (!Number.isSafeInteger(input.actorUserId) || input.actorUserId < 1
      || !Number.isSafeInteger(input.targetUserId) || input.targetUserId < 1) {
    throw new Error("A valid actor and target user are required");
  }
  if (!isAccessRole(input.roleName)) throw new Error("Unknown access role");
  if (input.actorUserId === input.targetUserId) throw new Error("Users cannot change their own access roles");
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 500) {
    throw new Error("A role-change reason between 5 and 500 characters is required");
  }
  if (input.action === "REVOKE" && input.roleName === "customer") {
    throw new Error("Customer access is replaced by assigning a staff role; the customer role cannot be revoked directly");
  }

  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing role changes");
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query("SELECT guard_id FROM access_rbac_guard WHERE guard_id = 1 FOR UPDATE");

    const [actorRows] = await connection.execute<RowDataPacket[]>(
      "SELECT role_name FROM access_user_roles WHERE user_id = ? AND role_name = 'platform_admin' AND revoked_at IS NULL FOR UPDATE",
      [input.actorUserId],
    );
    if (actorRows.length !== 1) throw new Error("Only an active platform administrator may change roles");

    const [targetRows] = await connection.execute<(RowDataPacket & { id: number; role: "user" | "admin"; openId: string })[]>(
      "SELECT id, role, openId FROM users WHERE id = ? FOR UPDATE",
      [input.targetUserId],
    );
    const target = targetRows[0];
    if (!target) throw new Error("Target user was not found");
    if (input.action === "REVOKE" && input.roleName === "platform_admin" && target.openId === ENV.ownerOpenId) {
      throw new Error("The configured OAuth owner must retain the bootstrap platform_admin role");
    }

    const [activeRows] = await connection.execute<(RowDataPacket & { role_name: string })[]>(
      "SELECT role_name FROM access_user_roles WHERE user_id = ? AND revoked_at IS NULL FOR UPDATE",
      [input.targetUserId],
    );
    let activeRoles = parseAccessRoles(activeRows);

    if (input.action === "ASSIGN") {
      if (input.roleName === "customer" && target.role === "admin") {
        throw new Error("A platform administrator account cannot be assigned the customer role");
      }
      if (input.roleName === "customer" && activeRoles.some(role => role !== "customer")) {
        throw new Error("Customer and staff roles cannot be combined; revoke staff roles first");
      }

      if (input.roleName !== "customer" && activeRoles.includes("customer")) {
        await connection.execute(
          "UPDATE access_user_roles SET revoked_at = CURRENT_TIMESTAMP, revoked_by = ? WHERE user_id = ? AND role_name = 'customer' AND revoked_at IS NULL",
          [input.actorUserId, input.targetUserId],
        );
        await connection.execute(
          "INSERT INTO access_role_events (actor_user_id, target_user_id, role_name, event_type, reason) VALUES (?, ?, 'customer', 'REVOKED', ?)",
          [input.actorUserId, input.targetUserId, `Customer access replaced by staff role: ${reason}`],
        );
        activeRoles = activeRoles.filter(role => role !== "customer");
      }

      if (!activeRoles.includes(input.roleName)) {
        await connection.execute(
          `INSERT INTO access_user_roles (user_id, role_name, assigned_by, assigned_at, revoked_by, revoked_at)
           VALUES (?, ?, ?, CURRENT_TIMESTAMP, NULL, NULL)
           ON DUPLICATE KEY UPDATE assigned_by = VALUES(assigned_by), assigned_at = CURRENT_TIMESTAMP, revoked_by = NULL, revoked_at = NULL`,
          [input.targetUserId, input.roleName, input.actorUserId],
        );
        await connection.execute(
          "INSERT INTO access_role_events (actor_user_id, target_user_id, role_name, event_type, reason) VALUES (?, ?, ?, 'ASSIGNED', ?)",
          [input.actorUserId, input.targetUserId, input.roleName, reason],
        );
        activeRoles.push(input.roleName);
      }
      if (input.roleName === "platform_admin") {
        await connection.execute("UPDATE users SET role = 'admin' WHERE id = ?", [input.targetUserId]);
      }
    } else {
      if (!activeRoles.includes(input.roleName)) {
        throw new Error("The target user does not currently hold this role");
      }
      if (activeRoles.length === 1 && target.role === "admin") {
        throw new Error("A platform administrator account must retain another staff role before platform_admin is revoked");
      }
      if (input.roleName === "platform_admin") {
        const [countRows] = await connection.query<(RowDataPacket & { count: number })[]>(
          "SELECT COUNT(*) AS count FROM access_user_roles WHERE role_name = 'platform_admin' AND revoked_at IS NULL",
        );
        if (Number(countRows[0]?.count ?? 0) <= 1) {
          throw new Error("The last active platform administrator cannot be revoked");
        }
      }

      await connection.execute(
        "UPDATE access_user_roles SET revoked_at = CURRENT_TIMESTAMP, revoked_by = ? WHERE user_id = ? AND role_name = ? AND revoked_at IS NULL",
        [input.actorUserId, input.targetUserId, input.roleName],
      );
      await connection.execute(
        "INSERT INTO access_role_events (actor_user_id, target_user_id, role_name, event_type, reason) VALUES (?, ?, ?, 'REVOKED', ?)",
        [input.actorUserId, input.targetUserId, input.roleName, reason],
      );
      activeRoles = activeRoles.filter(role => role !== input.roleName);

      if (input.roleName === "platform_admin") {
        await connection.execute("UPDATE users SET role = 'user' WHERE id = ?", [input.targetUserId]);
      }
      if (activeRoles.length === 0 && target.role === "user") {
        await connection.execute(
          "INSERT INTO access_user_roles (user_id, role_name, assigned_by, assigned_at, revoked_by, revoked_at) VALUES (?, 'customer', ?, CURRENT_TIMESTAMP, NULL, NULL) ON DUPLICATE KEY UPDATE assigned_by = VALUES(assigned_by), assigned_at = CURRENT_TIMESTAMP, revoked_by = NULL, revoked_at = NULL",
          [input.targetUserId, input.actorUserId],
        );
        await connection.execute(
          "INSERT INTO access_role_events (actor_user_id, target_user_id, role_name, event_type, reason) VALUES (?, ?, 'customer', 'ASSIGNED', 'Customer role restored after final staff role revocation')",
          [input.actorUserId, input.targetUserId],
        );
        activeRoles = ["customer"];
      }
    }

    await connection.commit();
    return activeRoles.sort();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function listSupportCustomers(search = ""): Promise<Array<{
  id: number; name: string | null; email: string | null; lastSignedIn: Date | string;
}>> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing support lookup");
  const pattern = `%${search.trim().slice(0, 80)}%`;
  const [rows] = await pool.execute<(RowDataPacket & {
    id: number; name: string | null; email: string | null; lastSignedIn: Date | string;
  })[]>(
    `SELECT u.id, u.name, u.email, u.lastSignedIn
     FROM users u
     WHERE u.role = 'user'
       AND (? = '%%' OR COALESCE(u.name, '') LIKE ? OR COALESCE(u.email, '') LIKE ?)
       AND NOT EXISTS (
         SELECT 1 FROM access_user_roles staff
         WHERE staff.user_id = u.id AND staff.revoked_at IS NULL AND staff.role_name <> 'customer'
       )
     ORDER BY u.id DESC LIMIT 100`,
    [pattern, pattern, pattern],
  );
  return rows;
}

export async function listSupportWalletsForCustomer(userId: number): Promise<Array<{
  walletId: string; currency: string; status: string; assignedAt: Date | string;
}>> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing support wallet lookup");
  const [rows] = await pool.execute<(RowDataPacket & {
    walletId: string; currency: string; status: string; assignedAt: Date | string;
  })[]>(
    `SELECT l.wallet_id AS walletId, l.currency, l.status, o.created_at AS assignedAt
     FROM wallet_owners o
     INNER JOIN ledger_accounts l ON l.wallet_id = o.wallet_id
     INNER JOIN users u ON u.id = o.user_id
     WHERE o.user_id = ? AND u.role = 'user'
       AND NOT EXISTS (
         SELECT 1 FROM access_user_roles staff
         WHERE staff.user_id = u.id AND staff.revoked_at IS NULL AND staff.role_name <> 'customer'
       )
     ORDER BY o.created_at DESC`,
    [userId],
  );
  return rows;
}

export async function listSupportBeneficiariesForCustomer(userId: number): Promise<Array<{
  id: number; walletId: string; alias: string; status: string; createdAt: Date | string;
}>> {
  const pool = await getSqlPool();
  if (!pool) throw new Error("Database is not available; refusing support beneficiary lookup");
  const [rows] = await pool.execute<(RowDataPacket & {
    id: number; walletId: string; alias: string; status: string; createdAt: Date | string;
  })[]>(
    `SELECT b.id, b.wallet_id AS walletId, b.alias, b.status, b.created_at AS createdAt
     FROM wallet_beneficiaries b
     INNER JOIN users u ON u.id = b.user_id
     WHERE b.user_id = ? AND u.role = 'user'
       AND NOT EXISTS (
         SELECT 1 FROM access_user_roles staff
         WHERE staff.user_id = u.id AND staff.revoked_at IS NULL AND staff.role_name <> 'customer'
       )
     ORDER BY b.created_at DESC LIMIT 100`,
    [userId],
  );
  return rows;
}

