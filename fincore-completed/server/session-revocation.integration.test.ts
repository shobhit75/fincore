import { createHash, randomUUID } from "node:crypto";
import type { Request } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
