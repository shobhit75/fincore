import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const APP_SECRET = process.env.APP_SECRET ?? "fincore-educational-simulation-secret";

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

export function hashSecret(value: string): string {
  const salt = randomBytes(16).toString("hex");
  const digest = scryptSync(value, salt, 32).toString("hex");
  return `${salt}:${digest}`;
}

export function verifySecret(value: string, stored: string): boolean {
  const [salt, digest] = stored.split(":");
  if (!salt || !digest) return false;
  const actual = scryptSync(value, salt, 32).toString("hex");
  return timingSafeEqual(Buffer.from(actual), Buffer.from(digest));
}

export function hashToken(value: string): string {
  return createHmac("sha256", APP_SECRET).update(value).digest("hex");
}

export function issueAccessToken(payload: { userId: string; sessionId: string; expiresInSeconds?: number }): string {
  const body = {
    sub: payload.userId,
    sid: payload.sessionId,
    exp: Date.now() + (payload.expiresInSeconds ?? 900) * 1000
  };
  const encoded = base64url(JSON.stringify(body));
  const signature = createHmac("sha256", APP_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifyAccessToken(token: string): { userId: string; sessionId: string } | null {
  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const expected = createHmac("sha256", APP_SECRET).update(encoded).digest("base64url");
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const body = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as { sub: string; sid: string; exp: number };
    if (!body.sub || !body.sid || body.exp <= Date.now()) return null;
    return { userId: body.sub, sessionId: body.sid };
  } catch {
    return null;
  }
}

export function randomToken(bytes = 48): string {
  return randomBytes(bytes).toString("base64url");
}

export function randomMfaCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}
