import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { store } from "../../store.js";
import { HttpError, validationError } from "../../common/errors/http.js";
import { hashSecret, hashToken, issueAccessToken, randomMfaCode, randomToken, verifySecret } from "../../common/security/crypto.js";
import { authenticate, loginRateLimit, requireCsrf, safeMetadata, safeUserAgent } from "../../common/middleware/security.js";
import { loginSchema, mfaChallengeSchema, mfaVerifySchema, registerSchema } from "../../common/validation/schemas.js";
import type { AuthenticatedRequest } from "../../types.js";

export const authRouter = Router();
const ACCESS_COOKIE = "fincore_access";
const REFRESH_COOKIE = "fincore_refresh";
const CSRF_COOKIE = "fincore_csrf";
const isProduction = process.env.NODE_ENV === "production";
const cookieBase = { httpOnly: true, secure: isProduction, sameSite: (isProduction ? "none" : "lax") as "none" | "lax", path: "/" };

function setAuthCookies(response: Parameters<Parameters<typeof authRouter.post>[1]>[1], userId: string, sessionId: string, refresh: string, csrf: string): void {
  response.cookie(ACCESS_COOKIE, issueAccessToken({ userId, sessionId }), { ...cookieBase, maxAge: 15 * 60 * 1000 });
  response.cookie(REFRESH_COOKIE, refresh, { ...cookieBase, maxAge: 7 * 24 * 60 * 60 * 1000 });
  response.cookie(CSRF_COOKIE, csrf, { httpOnly: false, secure: isProduction, sameSite: isProduction ? "none" : "lax", path: "/", maxAge: 7 * 24 * 60 * 60 * 1000 });
}

function clearAuthCookies(response: Parameters<Parameters<typeof authRouter.post>[1]>[1]): void {
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, CSRF_COOKIE]) response.clearCookie(name, { ...cookieBase, httpOnly: name !== CSRF_COOKIE });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(result.error);
  return result.data as T;
}

function createSession(userId: string, userAgent: string) {
  const sessionId = randomUUID();
  const refresh = randomToken();
  const session = { id: sessionId, userId, userAgent, expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000, mfaVerified: store.profiles.get(userId)?.mfaEnabled !== true, createdAt: store.now() };
  store.sessions.set(sessionId, session);
  const refreshId = randomUUID();
  store.refreshTokens.set(refreshId, { id: refreshId, sessionId, tokenHash: hashToken(refresh), expiresAt: session.expiresAt });
  return { session, refresh };
}

function findRefresh(raw: string) { return [...store.refreshTokens.values()].find((item) => item.tokenHash === hashToken(raw)); }

// Public registration. It issues a session so the dashboard can immediately exercise protected routes.
authRouter.post("/register", (request, response) => {
  const input = parse(registerSchema, request.body);
  const email = input.email.toLowerCase();
  if ([...store.users.values()].some((user) => user.email === email)) throw new HttpError(409, "EMAIL_EXISTS", "An account with this email already exists");
  const created = store.createUser(email, input.fullName, input.phone, input.password, ["customer"]);
  const wallet = store.addWallet(created.profile.id, "USD", "ACTIVE");
  const { session, refresh } = createSession(created.user.id, safeUserAgent(request));
  const csrf = randomToken(24);
  setAuthCookies(response, created.user.id, session.id, refresh, csrf);
  store.audit(created.user.id, "REGISTER_SUCCESS", "user", created.user.id, request.requestId, { email });
  response.status(201).json({ success: true, data: { user: { id: created.user.id, email, fullName: created.profile.fullName, role: "customer" }, wallet: { id: wallet.id, currency: wallet.currency }, csrfToken: csrf } });
});

authRouter.post("/login", loginRateLimit, (request, response) => {
  const input = parse(loginSchema, request.body);
  const user = [...store.users.values()].find((candidate) => candidate.email === input.email.toLowerCase());
  if (!user) throw new HttpError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  if (user.lockedUntil && user.lockedUntil > Date.now()) throw new HttpError(429, "ACCOUNT_LOCKED", "Account temporarily locked after repeated failures");
  if (!verifySecret(input.password, user.passwordHash)) {
    user.failedLoginCount += 1;
    if (user.failedLoginCount >= 5) user.lockedUntil = Date.now() + 15 * 60 * 1000;
    store.audit(user.id, "LOGIN_FAILURE", "user", user.id, request.requestId, safeMetadata({ failedLoginCount: user.failedLoginCount, email: user.email }));
    if (user.lockedUntil) throw new HttpError(429, "ACCOUNT_LOCKED", "Account temporarily locked after repeated failures");
    throw new HttpError(401, "INVALID_CREDENTIALS", "Email or password is incorrect");
  }
  user.failedLoginCount = 0;
  user.lockedUntil = undefined;
  const { session, refresh } = createSession(user.id, safeUserAgent(request));
  const csrf = randomToken(24);
  setAuthCookies(response, user.id, session.id, refresh, csrf);
  store.audit(user.id, "LOGIN_SUCCESS", "session", session.id, request.requestId, { mfaRequired: store.profiles.get(user.id)?.mfaEnabled === true });
  response.json({ success: true, data: { user: store.getAccess(user.id), sessionId: session.id, csrfToken: csrf, mfaRequired: store.profiles.get(user.id)?.mfaEnabled === true } });
});

authRouter.post("/refresh", (request, response) => {
  const raw = request.cookies?.[REFRESH_COOKIE];
  if (!raw) throw new HttpError(401, "REFRESH_REQUIRED", "Refresh cookie is required");
  const token = findRefresh(raw);
  if (!token) throw new HttpError(401, "INVALID_REFRESH", "Refresh token is invalid");
  const session = store.sessions.get(token.sessionId);
  if (!session || session.revokedAt || session.expiresAt <= Date.now()) throw new HttpError(401, "SESSION_EXPIRED", "Session has expired");
  if (token.usedAt) {
    session.revokedAt = Date.now();
    store.audit(session.userId, "REFRESH_REUSE_SESSION_REVOKED", "session", session.id, request.requestId, {});
    clearAuthCookies(response);
    throw new HttpError(401, "REFRESH_REUSE", "A used refresh token was presented; the session was revoked");
  }
  token.usedAt = Date.now();
  const nextRefresh = randomToken();
  store.refreshTokens.set(randomUUID(), { id: randomUUID(), sessionId: session.id, tokenHash: hashToken(nextRefresh), expiresAt: session.expiresAt });
  const csrf = randomToken(24);
  setAuthCookies(response, session.userId, session.id, nextRefresh, csrf);
  store.audit(session.userId, "REFRESH_ROTATED", "session", session.id, request.requestId, {});
  response.json({ success: true, data: { sessionId: session.id, csrfToken: csrf } });
});

authRouter.post("/logout", authenticate, requireCsrf, (request: AuthenticatedRequest, response) => {
  request.auth!.session.revokedAt = Date.now();
  store.audit(request.auth!.user.id, "LOGOUT", "session", request.auth!.session.id, request.requestId, {});
  clearAuthCookies(response);
  response.json({ success: true, data: { revoked: true } });
});

authRouter.post("/mfa/challenge", authenticate, requireCsrf, (request: AuthenticatedRequest, response) => {
  parse(mfaChallengeSchema, request.body);
  const code = randomMfaCode();
  const challenge = { id: randomUUID(), userId: request.auth!.user.id, codeHash: hashSecret(code), attempts: 0, expiresAt: Date.now() + 10 * 60 * 1000 };
  store.mfaChallenges.set(challenge.id, challenge);
  store.audit(request.auth!.user.id, "MFA_CHALLENGE_CREATED", "mfa_challenge", challenge.id, request.requestId, { expiresInSeconds: 600 });
  response.status(201).json({ success: true, data: { challengeId: challenge.id, expiresAt: new Date(challenge.expiresAt).toISOString(), simulationCode: process.env.NODE_ENV === "production" ? undefined : code } });
});

authRouter.post("/mfa/verify", authenticate, requireCsrf, (request: AuthenticatedRequest, response) => {
  const input = parse(mfaVerifySchema, request.body);
  const challenge = store.mfaChallenges.get(input.challengeId);
  if (!challenge || challenge.userId !== request.auth!.user.id) throw new HttpError(404, "NOT_FOUND", "MFA challenge not found");
  if (challenge.verifiedAt || challenge.expiresAt <= Date.now()) throw new HttpError(401, "MFA_EXPIRED", "MFA code has expired or was already used");
  if (challenge.attempts >= 5) throw new HttpError(429, "MFA_ATTEMPTS_EXCEEDED", "Too many MFA attempts");
  challenge.attempts += 1;
  if (!verifySecret(input.code, challenge.codeHash)) {
    store.audit(request.auth!.user.id, "MFA_VERIFY_FAILURE", "mfa_challenge", challenge.id, request.requestId, { attempts: challenge.attempts });
    throw new HttpError(401, "MFA_INVALID", "MFA code is invalid");
  }
  challenge.verifiedAt = Date.now();
  request.auth!.session.mfaVerified = true;
  const profile = store.profiles.get(request.auth!.user.id);
  if (profile) { profile.mfaEnabled = true; profile.updatedAt = store.now(); }
  store.audit(request.auth!.user.id, "MFA_VERIFIED", "mfa_challenge", challenge.id, request.requestId, {});
  response.json({ success: true, data: { verified: true } });
});
