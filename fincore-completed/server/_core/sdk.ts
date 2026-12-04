import { AXIOS_TIMEOUT_MS, COOKIE_NAME, ONE_YEAR_MS, decodeOAuthState } from "@shared/const";
import { createHash, randomUUID } from "node:crypto";
import { ForbiddenError } from "@shared/_core/errors";
import axios, { type AxiosInstance } from "axios";
import { parse as parseCookieHeader } from "cookie";
import type { Request } from "express";
import { SignJWT, jwtVerify } from "jose";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { ENV } from "./env";
import type {
  ExchangeTokenRequest,
  ExchangeTokenResponse,
  GetUserInfoResponse,
  GetUserInfoWithJwtRequest,
  GetUserInfoWithJwtResponse,
} from "./types/manusTypes";
// Utility function
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

const hashSessionToken = (token: string): string =>
  createHash("sha256").update(token, "utf8").digest("hex");

export type SessionPayload = {
  openId: string;
  appId: string;
  name: string;
  jti?: string;
};

const EXCHANGE_TOKEN_PATH = `/webdev.v1.WebDevAuthPublicService/ExchangeToken`;
const GET_USER_INFO_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfo`;
const GET_USER_INFO_WITH_JWT_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`;

class OAuthService {
  constructor(private client: ReturnType<typeof axios.create>) {
    console.log("[OAuth] Initialized with baseURL:", ENV.oAuthServerUrl);
    if (!ENV.oAuthServerUrl) {
      console.error(
        "[OAuth] ERROR: MANUS_OAUTH_API_URL is not configured! Set MANUS_OAUTH_API_URL environment variable."
      );
    }
  }

  private decodeState(state: string): string {
    return decodeOAuthState(state).redirectUri;
  }

  async getTokenByCode(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    const payload: ExchangeTokenRequest = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state),
    };

    const { data } = await this.client.post<ExchangeTokenResponse>(
      EXCHANGE_TOKEN_PATH,
      payload
    );

    return data;
  }

  async getUserInfoByToken(
    token: ExchangeTokenResponse
  ): Promise<GetUserInfoResponse> {
    const { data } = await this.client.post<GetUserInfoResponse>(
      GET_USER_INFO_PATH,
      {
        accessToken: token.accessToken,
      }
    );

    return data;
  }
}

const createOAuthHttpClient = (): AxiosInstance =>
  axios.create({
    baseURL: ENV.oAuthServerUrl,
    timeout: AXIOS_TIMEOUT_MS,
  });

class SDKServer {
  private readonly client: AxiosInstance;
  private readonly oauthService: OAuthService;

  constructor(client: AxiosInstance = createOAuthHttpClient()) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }

  private deriveLoginMethod(
    platforms: unknown,
    fallback: string | null | undefined
  ): string | null {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms) || platforms.length === 0) return null;
    const set = new Set<string>(
      platforms.filter((p): p is string => typeof p === "string")
    );
    if (set.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (set.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (set.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (
      set.has("REGISTERED_PLATFORM_MICROSOFT") ||
      set.has("REGISTERED_PLATFORM_AZURE")
    )
      return "microsoft";
    if (set.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    const first = Array.from(set)[0];
    return first ? first.toLowerCase() : null;
  }

  /**
   * Exchange OAuth authorization code for access token
   * @example
   * const tokenResponse = await sdk.exchangeCodeForToken(code, state);
   */
  async exchangeCodeForToken(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    return this.oauthService.getTokenByCode(code, state);
  }

  /**
   * Get user information using access token
   * @example
   * const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
   */
  async getUserInfo(accessToken: string): Promise<GetUserInfoResponse> {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken,
    } as ExchangeTokenResponse);
    const loginMethod = this.deriveLoginMethod(
      (data as any)?.platforms,
      (data as any)?.platform ?? data.platform ?? null
    );
    return {
      ...(data as any),
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoResponse;
  }

  private parseCookies(cookieHeader: string | undefined) {
    if (!cookieHeader) {
      return new Map<string, string>();
    }

    const parsed = parseCookieHeader(cookieHeader);
    return new Map(Object.entries(parsed));
  }

  private getSessionSecret() {
    const secret = ENV.cookieSecret;
    if (!secret) throw new Error("MANUS_JWT_SECRET is unavailable");
    return new TextEncoder().encode(secret);
  }

  /**
   * Create a session token for a Manus user openId
   * @example
   * const sessionToken = await sdk.createSessionToken(userInfo.openId);
   */
  async createSessionToken(
    openId: string,
    options: { expiresInMs?: number; name?: string } = {}
  ): Promise<string> {
    // Kept for explicitly non-browser/system tokens. Interactive OAuth logins
    // must use createPersistentSessionToken so every accepted user JWT is revocable.
    return this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || "",
      },
      options
    );
  }

  async createPersistentSessionToken(
    openId: string,
    userId: number,
    options: { expiresInMs?: number; name?: string } = {},
  ): Promise<string> {
    if (!isNonEmptyString(openId)) throw new Error("A valid OAuth subject is required");
    if (!Number.isSafeInteger(userId) || userId < 1) throw new Error("A valid database user is required");

    const issuedAtSeconds = Math.floor(Date.now() / 1000);
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    if (!Number.isSafeInteger(expiresInMs) || expiresInMs <= 0) {
      throw new Error("Session lifetime must be a positive integer number of milliseconds");
    }
    const expirationSeconds = Math.floor((issuedAtSeconds * 1000 + expiresInMs) / 1000);
    if (expirationSeconds <= issuedAtSeconds) throw new Error("Session lifetime must be at least one second");

    const jti = randomUUID();
    const token = await this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || "",
        jti,
      },
      { expiresInMs, issuedAtSeconds, expirationSeconds },
    );

    // Store the row before returning the token. A database outage must prevent
    // issuance rather than create a valid-looking, unrevocable browser session.
    await db.createAuthSession({
      sessionId: jti,
      userId,
      tokenHash: hashSessionToken(token),
      issuedAt: new Date(issuedAtSeconds * 1000),
      expiresAt: new Date(expirationSeconds * 1000),
    });
    return token;
  }

  async signSession(
    payload: SessionPayload,
    options: { expiresInMs?: number; issuedAtSeconds?: number; expirationSeconds?: number } = {}
  ): Promise<string> {
    const issuedAtSeconds = options.issuedAtSeconds ?? Math.floor(Date.now() / 1000);
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    const expirationSeconds = options.expirationSeconds
      ?? Math.floor((issuedAtSeconds * 1000 + expiresInMs) / 1000);
    const secretKey = this.getSessionSecret();

    const jwt = new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name,
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt(issuedAtSeconds)
      .setExpirationTime(expirationSeconds);
    if (payload.jti) jwt.setJti(payload.jti);
    return jwt.sign(secretKey);
  }

  async verifySession(
    cookieValue: string | undefined | null
  ): Promise<{ openId: string; appId: string; name: string; jti?: string } | null> {
    if (!cookieValue) {
      console.warn("[Auth] Missing session cookie");
      return null;
    }

    try {
      const secretKey = this.getSessionSecret();
      const { payload } = await jwtVerify(cookieValue, secretKey, {
        algorithms: ["HS256"],
      });
      const { openId, appId, name, jti } = payload as Record<string, unknown>;

      if (
        !isNonEmptyString(openId) ||
        (!isNonEmptyString(appId) || appId !== ENV.appId) ||
        typeof name !== "string"
      ) {
        console.warn("[Auth] Session payload missing required fields");
        return null;
      }

      return {
        openId,
        appId,
        name,
        jti: isNonEmptyString(jti) ? jti : undefined,
      };
    } catch (error) {
      console.warn("[Auth] Session verification failed", String(error));
      return null;
    }
  }


  /** Resolve the authenticated request's session ID without exposing its token. */
  async getRequestSessionId(req: Request, userId: number): Promise<string> {
    const cookies = this.parseCookies(req.headers.cookie);
    let sessionToken = cookies.get(COOKIE_NAME);
    if (!sessionToken) {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        sessionToken = authHeader.slice(7);
      }
    }

    const session = await this.verifySession(sessionToken);
    if (!sessionToken || !session?.jti) {
      throw ForbiddenError("Session is not registered for management");
    }
    const active = await db.isAuthSessionActive(
      session.jti,
      userId,
      hashSessionToken(sessionToken),
    );
    if (!active) throw ForbiddenError("Session has expired or been revoked");
    return session.jti;
  }

  /** List this customer's active sessions; never return token hashes or credentials. */
  async listRequestSessions(req: Request, userId: number) {
    const currentSessionId = await this.getRequestSessionId(req, userId);
    const sessions = await db.listActiveAuthSessionsForUser(userId);
    return sessions.map((session) => ({
      ...session,
      isCurrent: session.sessionId === currentSessionId,
    }));
  }

  /** Revoke one of this customer's other sessions, never the active caller session. */
  async revokeOtherRequestSession(
    req: Request,
    userId: number,
    targetSessionId: string,
  ): Promise<boolean> {
    const currentSessionId = await this.getRequestSessionId(req, userId);
    if (targetSessionId === currentSessionId) return false;
    return db.revokeAuthSessionForUser(userId, targetSessionId);
  }

  /** Revoke all other active sessions while preserving the current request session. */
  async revokeAllOtherRequestSessions(req: Request, userId: number): Promise<number> {
    const currentSessionId = await this.getRequestSessionId(req, userId);
    return db.revokeOtherAuthSessionsForUser(userId, currentSessionId);
  }

  /** Revoke the exact customer session presented on this request. */
  async revokeRequestSession(req: Request, userId: number): Promise<void> {
    const cookies = this.parseCookies(req.headers.cookie);
    let sessionToken = cookies.get(COOKIE_NAME);
    if (!sessionToken) {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        sessionToken = authHeader.slice(7);
      }
    }

    const session = await this.verifySession(sessionToken);
    if (!sessionToken || !session?.jti) {
      throw ForbiddenError("Session is not registered for revocation");
    }
    await db.revokeAuthSession({
      sessionId: session.jti,
      userId,
      tokenHash: hashSessionToken(sessionToken),
      revokedAt: new Date(),
    });
  }

  async getUserInfoWithJwt(
    jwtToken: string
  ): Promise<GetUserInfoWithJwtResponse> {
    const payload: GetUserInfoWithJwtRequest = {
      jwtToken,
      projectId: ENV.appId,
    };

    const { data } = await this.client.post<GetUserInfoWithJwtResponse>(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );

    const loginMethod = this.deriveLoginMethod(
      (data as any)?.platforms,
      (data as any)?.platform ?? data.platform ?? null
    );
    return {
      ...(data as any),
      platform: loginMethod,
      loginMethod,
    } as GetUserInfoWithJwtResponse;
  }

  async authenticateRequest(req: Request): Promise<AuthenticatedUser> {
    // 1. Prefer the session cookie (regular OAuth login).
    const cookies = this.parseCookies(req.headers.cookie);
    let sessionToken = cookies.get(COOKIE_NAME);
    if (!sessionToken && req.path.startsWith("/api/scheduled/")) {
      const ticket = cookies.get("app_session_id");
      const identity = await this.verifySession(ticket);
      if (identity?.openId.startsWith(CRON_OPEN_ID_PREFIX)) sessionToken = ticket;
    }

    // 2. Fallback to the Authorization header (Preview auto-login via
    //    sessionStorage), used when the browser blocks iframe cookies such as
    //    Safari ITP, private browsing, or iOS/Android WebView.
    if (!sessionToken) {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        sessionToken = authHeader.slice(7);
      }
    }

    const session = await this.verifySession(sessionToken);

    if (!session) {
      throw ForbiddenError("Invalid session cookie");
    }

    if (session.openId.startsWith(CRON_OPEN_ID_PREFIX)) {
      const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
      const taskUid = userInfo.taskUid ?? null;
      if (!taskUid) {
        throw ForbiddenError("Cron session missing task_uid");
      }
      return buildCronUser(userInfo);
    }

    if (!isNonEmptyString(session.jti)) {
      // Legacy stateless browser JWTs cannot be revoked centrally. Require a
      // fresh OAuth login rather than silently retaining replayable sessions.
      throw ForbiddenError("Session is not registered for revocation");
    }

    const sessionUserId = session.openId;
    const signedInAt = new Date();
    let user = await db.getUserByOpenId(sessionUserId);

    // If user not in DB, sync from OAuth server automatically
    if (!user) {
      try {
        const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
        await db.upsertUser({
          openId: userInfo.openId,
          name: userInfo.name || null,
          email: userInfo.email ?? null,
          loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
          lastSignedIn: signedInAt,
        });
        user = await db.getUserByOpenId(userInfo.openId);
      } catch (error) {
        console.error("[Auth] Failed to sync user from OAuth:", error);
        throw ForbiddenError("Failed to sync user info");
      }
    }

    if (!user) {
      throw ForbiddenError("User not found");
    }

    const activeSession = await db.isAuthSessionActive(
      session.jti,
      user.id,
      hashSessionToken(sessionToken ?? ""),
      signedInAt,
    );
    if (!activeSession) {
      throw ForbiddenError("Session has expired or been revoked");
    }

    await db.upsertUser({
      openId: user.openId,
      lastSignedIn: signedInAt,
    });

    return user;
  }
}

const CRON_OPEN_ID_PREFIX = "cron_";

/** Result of `sdk.authenticateRequest`. Cron callbacks set `isCron=true` and `taskUid`; see `the Webdev skill references/scheduled-work.md`. */
export type AuthenticatedUser = User & {
  taskUid?: string;
  isCron?: boolean;
};

function buildCronUser(
  userInfo: GetUserInfoWithJwtResponse
): AuthenticatedUser {
  const now = new Date();
  return {
    id: -1,
    openId: userInfo.openId,
    name: userInfo.name || "Manus Scheduled Task",
    email: null,
    loginMethod: null,
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
    taskUid: userInfo.taskUid ?? undefined,
    isCron: true,
  } as AuthenticatedUser;
}

export const sdk = new SDKServer();
