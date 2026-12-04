import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import type { AuthenticatedRequest } from "../../types.js";
import { HttpError } from "../errors/http.js";
import { store } from "../../store.js";
import { hashToken, verifyAccessToken } from "../security/crypto.js";

const buckets = new Map<string, { count: number; resetAt: number }>();

export function requestContext(request: Request, response: Response, next: NextFunction): void {
  request.requestId = `req_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
  response.setHeader("x-request-id", request.requestId);
  next();
}

export function demoHeaders(_request: Request, response: Response, next: NextFunction): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-XSS-Protection", "0");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:");
  next();
}

export function apiRateLimit(request: Request, _response: Response, next: NextFunction): void {
  const key = `${request.ip}:${request.path}`;
  const current = buckets.get(key);
  const now = Date.now();
  if (!current || current.resetAt <= now) { buckets.set(key, { count: 1, resetAt: now + 60_000 }); return next(); }
  current.count += 1;
  if (current.count > 120) return next(new HttpError(429, "RATE_LIMITED", "Too many requests"));
  next();
}

export function loginRateLimit(request: Request, _response: Response, next: NextFunction): void {
  const key = `login:${request.ip}`;
  const current = buckets.get(key);
  const now = Date.now();
  if (!current || current.resetAt <= now) { buckets.set(key, { count: 1, resetAt: now + 60_000 }); return next(); }
  current.count += 1;
  if (current.count > 15) return next(new HttpError(429, "RATE_LIMITED", "Too many login attempts; try again later"));
  next();
}

export function authenticate(request: AuthenticatedRequest, _response: Response, next: NextFunction): void {
  const token = request.cookies?.fincore_access ?? request.headers.authorization?.replace(/^Bearer\s+/i, "");
  const payload = token ? verifyAccessToken(token) : null;
  if (!payload) return next(new HttpError(401, "UNAUTHENTICATED", "Authentication required"));
  const session = store.sessions.get(payload.sessionId);
  const user = store.getAccess(payload.userId);
  if (!session || !user || session.revokedAt || session.expiresAt <= Date.now() || session.userId !== user.id || user.status !== "ACTIVE") return next(new HttpError(401, "UNAUTHENTICATED", "Authentication required"));
  const mfaRequired = store.profiles.get(user.id)?.mfaEnabled === true && session.mfaVerified !== true;
  const isMfaEndpoint = request.originalUrl.includes("/auth/mfa/challenge") || request.originalUrl.includes("/auth/mfa/verify");
  if (mfaRequired && !isMfaEndpoint) return next(new HttpError(403, "MFA_REQUIRED", "Complete the MFA challenge before accessing protected resources"));
  request.auth = { user, session };
  next();
}

export function requirePermission(permission: string) {
  return (request: AuthenticatedRequest, _response: Response, next: NextFunction): void => {
    if (!request.auth?.user.permissions.includes(permission)) return next(new HttpError(403, "FORBIDDEN", "You do not have permission to perform this action"));
    next();
  };
}

export function requireCsrf(request: Request, _response: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return next();
  const cookie = request.cookies?.fincore_csrf;
  const header = request.headers["x-csrf-token"];
  if (!cookie || !header || cookie !== header) return next(new HttpError(403, "CSRF_REQUIRED", "A valid CSRF token is required"));
  next();
}

export function requireConfirmation(request: Request, _response: Response, next: NextFunction): void {
  if (request.headers["x-action-confirmation"] !== "confirm") return next(new HttpError(403, "CONFIRMATION_REQUIRED", "Recent action confirmation is required"));
  next();
}

export function isOwner(resourceCustomerId: string, request: AuthenticatedRequest): boolean {
  const profile = [...store.profiles.values()].find((candidate) => candidate.id === resourceCustomerId);
  const ownerUserId = profile?.userId ?? resourceCustomerId;
  return ownerUserId === request.auth?.user.id || request.auth?.user.roles.includes("platform_admin") === true;
}

export function safeUserAgent(request: Request): string { return String(request.headers["user-agent"] ?? "unknown").slice(0, 180); }
export function safeMetadata(value: Record<string, unknown>): Record<string, unknown> {
  const clone = { ...value };
  for (const key of ["password", "passwordHash", "token", "refreshToken", "code"]) if (key in clone) clone[key] = "[REDACTED]";
  return clone;
}

export function refreshTokenHash(rawToken: string): string { return hashToken(rawToken); }
