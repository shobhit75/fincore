import type { Request } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME } from "../shared/const";

const { executeMock, getSqlPoolMock } = vi.hoisted(() => ({
  executeMock: vi.fn(),
  getSqlPoolMock: vi.fn(),
}));

vi.mock("./db", () => ({
  getSqlPool: getSqlPoolMock,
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

  it("issues an app session with a revocation identifier and stores it on logout", async () => {
    const token = await sdk.createSessionToken("session-user", { name: "Test User" });
    const claims = await sdk.verifySession(token);
    expect(claims).toMatchObject({ openId: "session-user" });
    expect(claims?.jti).toMatch(/^[0-9a-f-]{36}$/);
    expect(claims?.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));

    executeMock.mockResolvedValueOnce([{ affectedRows: 1 }, []]);
    const request = {
      headers: { cookie: `${COOKIE_NAME}=${token}` },
    } as Request;
    await expect(sdk.revokeSession(request)).resolves.toBe(true);
    expect(executeMock).toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO session_revocations"),
      [claims?.jti, "session-user", claims?.expiresAt],
    );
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
