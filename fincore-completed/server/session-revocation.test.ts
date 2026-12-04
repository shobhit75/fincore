import type { Request } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME } from "../shared/const";

const {
  executeMock,
  getSqlPoolMock,
  createAuthSessionMock,
  revokeAuthSessionMock,
} = vi.hoisted(() => ({
  executeMock: vi.fn(),
  getSqlPoolMock: vi.fn(),
  createAuthSessionMock: vi.fn().mockResolvedValue(undefined),
  revokeAuthSessionMock: vi.fn().mockResolvedValue(true),
}));

vi.mock("./db", () => ({
  getSqlPool: getSqlPoolMock,
  createAuthSession: createAuthSessionMock,
  revokeAuthSession: revokeAuthSessionMock,
  isAuthSessionActive: vi.fn(),
  listActiveAuthSessionsForUser: vi.fn(),
  revokeAuthSessionForUser: vi.fn(),
  revokeOtherAuthSessionsForUser: vi.fn(),
  getUserByOpenId: vi.fn(),
  upsertUser: vi.fn(),
}));

import { sdk } from "./_core/sdk";

describe("persistent session revocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("MANUS_PROJECT_ID", "session-revocation-test");
    vi.stubEnv("MANUS_JWT_SECRET", "unit-test-session-revocation-secret-at-least-32-bytes");
    getSqlPoolMock.mockResolvedValue({ execute: executeMock } as never);
  });

  it("stores the exact token hash and owner before issuing a persistent session", async () => {
    const token = await sdk.createPersistentSessionToken("session-user", 42, { name: "Test User" });
    const claims = await sdk.verifySession(token);
    expect(claims).toMatchObject({ openId: "session-user" });
    expect(claims?.jti).toMatch(/^[0-9a-f-]{36}$/);
    expect(claims?.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
    expect(createAuthSessionMock).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: claims?.jti,
      userId: 42,
      tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));

    const request = {
      headers: { cookie: `${COOKIE_NAME}=${token}` },
    } as Request;
    await expect(sdk.revokeRequestSession(request, 42)).resolves.toBe(true);
    expect(revokeAuthSessionMock).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: claims?.jti,
      userId: 42,
      tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    }));
  });

  it("rejects a token whose jti is present in the revocation table", async () => {
    const token = await sdk.createSessionToken("revoked-user");
    const claims = await sdk.verifySession(token);
    if (!claims?.jti) throw new Error("Issued session did not include a jti");
    executeMock.mockResolvedValueOnce([[{ jti: claims.jti }], []]);

    const request = {
      path: "/api/v1/customer/wallets",
      headers: { cookie: `${COOKIE_NAME}=${token}` },
    } as Request;
    await expect(sdk.authenticateRequest(request)).rejects.toThrow("Session has been revoked");
    expect(executeMock).toHaveBeenCalledWith(
      expect.stringContaining("SELECT jti FROM session_revocations"),
      [claims.jti],
    );
  });

  it("fails closed when the revocation store is unavailable", async () => {
    const token = await sdk.createSessionToken("database-failure-user");
    getSqlPoolMock.mockResolvedValueOnce(null);
    const request = {
      path: "/api/v1/customer/wallets",
      headers: { cookie: `${COOKIE_NAME}=${token}` },
    } as Request;
    await expect(sdk.authenticateRequest(request)).rejects.toThrow("Session revocation store is unavailable");
  });
});
