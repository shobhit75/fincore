import { createHash, randomUUID } from "node:crypto";
import type { Request } from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createAuthSession,
  getSqlPool,
  getUserByOpenId,
  isAuthSessionActive,
  upsertUser,
} from "./db";
import { sdk } from "./_core/sdk";
import { COOKIE_NAME } from "../shared/const";

const openId = `phase5-session-${randomUUID()}`;
let userId = 0;

function requestFor(token: string): Request {
  return {
    path: "/",
    headers: { cookie: `${COOKIE_NAME}=${token}` },
  } as unknown as Request;
}

describe("persistent session revocation", () => {
  afterEach(async () => {
    if (!userId) return;
    const pool = await getSqlPool();
    if (pool) await pool.execute("DELETE FROM auth_sessions WHERE user_id = ?", [userId]);
  });

  beforeAll(async () => {
    process.env.MANUS_PROJECT_ID = "fincore-session-test";
    process.env.MANUS_JWT_SECRET = "fincore-session-tests-use-a-long-random-secret";
    await upsertUser({ openId, name: "Session Test", role: "user" });
    const user = await getUserByOpenId(openId);
    if (!user) throw new Error("Test user was not persisted");
    userId = user.id;
  });

  afterAll(async () => {
    if (!userId) return;
    const pool = await getSqlPool();
    if (!pool) return;
    await pool.execute("DELETE FROM auth_sessions WHERE user_id = ?", [userId]);
    await pool.execute("DELETE FROM users WHERE id = ?", [userId]);
  });

  it("accepts the exact active token, then rejects replay immediately after logout", async () => {
    const token = await sdk.createPersistentSessionToken(openId, userId, {
      name: "Session Test",
      expiresInMs: 60_000,
    });
    const request = requestFor(token);

    await expect(sdk.authenticateRequest(request)).resolves.toMatchObject({ id: userId });
    await sdk.revokeRequestSession(request, userId);
    await expect(sdk.authenticateRequest(request)).rejects.toThrow("Session has expired or been revoked");
  });

  it("rejects expired records and records whose token hash does not match", async () => {
    const sessionId = randomUUID();
    const opaqueTokenHash = createHash("sha256").update(randomUUID()).digest("hex");
    const issuedAt = new Date(Date.now() - 120_000);
    const expiresAt = new Date(Date.now() - 60_000);

    await createAuthSession({
      sessionId,
      userId,
      tokenHash: opaqueTokenHash,
      issuedAt,
      expiresAt,
    });

    await expect(isAuthSessionActive(sessionId, userId, opaqueTokenHash)).resolves.toBe(false);
    await expect(isAuthSessionActive(sessionId, userId, "0".repeat(64))).resolves.toBe(false);
  });

  it("lists active sessions for one customer and marks the current session", async () => {
    const currentToken = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });
    const otherToken = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });
    const currentId = (await sdk.verifySession(currentToken))?.jti;
    const otherId = (await sdk.verifySession(otherToken))?.jti;
    if (!currentId || !otherId) throw new Error("Session IDs were not issued");

    const sessions = await sdk.listRequestSessions(requestFor(currentToken), userId);
    expect(sessions).toHaveLength(2);
    expect(sessions.find((session) => session.sessionId === currentId)?.isCurrent).toBe(true);
    expect(sessions.find((session) => session.sessionId === otherId)?.isCurrent).toBe(false);
    expect(sessions[0]).not.toHaveProperty("tokenHash");
  });

  it("revokes one other session without affecting the caller's current session", async () => {
    const currentToken = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });
    const otherToken = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });
    const otherId = (await sdk.verifySession(otherToken))?.jti;
    if (!otherId) throw new Error("Other session ID was not issued");

    await expect(
      sdk.revokeOtherRequestSession(requestFor(currentToken), userId, otherId),
    ).resolves.toBe(true);
    await expect(
      sdk.revokeOtherRequestSession(requestFor(currentToken), userId, otherId),
    ).resolves.toBe(false);

    await expect(sdk.authenticateRequest(requestFor(currentToken))).resolves.toMatchObject({ id: userId });
    await expect(sdk.authenticateRequest(requestFor(otherToken))).rejects.toThrow("Session has expired or been revoked");
  });

  it("revokes every other active session while keeping the current session usable", async () => {
    const currentToken = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });
    const otherTokenA = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });
    const otherTokenB = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });

    await expect(
      sdk.revokeAllOtherRequestSessions(requestFor(currentToken), userId),
    ).resolves.toBe(2);

    await expect(sdk.authenticateRequest(requestFor(currentToken))).resolves.toMatchObject({ id: userId });
    await expect(sdk.authenticateRequest(requestFor(otherTokenA))).rejects.toThrow("Session has expired or been revoked");
    await expect(sdk.authenticateRequest(requestFor(otherTokenB))).rejects.toThrow("Session has expired or been revoked");

    await expect(
      sdk.revokeAllOtherRequestSessions(requestFor(currentToken), userId),
    ).resolves.toBe(0);
  });

  it("does not list or revoke a session owned by another customer", async () => {
    const foreignOpenId = `phase6-foreign-${randomUUID()}`;
    await upsertUser({ openId: foreignOpenId, name: "Foreign Session Test", role: "user" });
    const foreignUser = await getUserByOpenId(foreignOpenId);
    if (!foreignUser) throw new Error("Foreign test user was not persisted");

    try {
      const callerToken = await sdk.createPersistentSessionToken(openId, userId, { expiresInMs: 60_000 });
      const foreignToken = await sdk.createPersistentSessionToken(foreignOpenId, foreignUser.id, { expiresInMs: 60_000 });
      const foreignSessionId = (await sdk.verifySession(foreignToken))?.jti;
      if (!foreignSessionId) throw new Error("Foreign session ID was not issued");

      const callerSessions = await sdk.listRequestSessions(requestFor(callerToken), userId);
      expect(callerSessions.some((session) => session.sessionId === foreignSessionId)).toBe(false);
      await expect(
        sdk.revokeOtherRequestSession(requestFor(callerToken), userId, foreignSessionId),
      ).resolves.toBe(false);
      await expect(sdk.authenticateRequest(requestFor(foreignToken))).resolves.toMatchObject({ id: foreignUser.id });
    } finally {
      const pool = await getSqlPool();
      if (pool) {
        await pool.execute("DELETE FROM auth_sessions WHERE user_id = ?", [foreignUser.id]);
        await pool.execute("DELETE FROM users WHERE id = ?", [foreignUser.id]);
      }
    }
  });

  it("rejects legacy signed JWTs that have no persistent session identifier", async () => {
    const legacyToken = await sdk.signSession({
      openId,
      appId: process.env.MANUS_PROJECT_ID ?? "",
      name: "Legacy session",
    }, { expiresInMs: 60_000 });

    await expect(sdk.authenticateRequest(requestFor(legacyToken)))
      .rejects.toThrow("Session is not registered for revocation");
  });
});
