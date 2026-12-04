const OAUTH_STATE_COOKIE = "__Host-oauth_state";

export function startLogin(): void {
  const oauthPortalUrl = process.env.NEXT_PUBLIC_MANUS_OAUTH_PORTAL_URL;
  const projectId = process.env.NEXT_PUBLIC_MANUS_PROJECT_ID;

  if (!oauthPortalUrl || !projectId) {
    throw new Error("FinCore identity provider is not configured for this environment");
  }

  const callbackUrl = `${window.location.origin}/api/oauth/callback`;
  const nonce = window.crypto.randomUUID();

  // Match the canonical API's one-time OAuth state cookie and state payload.
  document.cookie = `${OAUTH_STATE_COOKIE}=${nonce}; Path=/; Max-Age=600; SameSite=None; Secure`;

  const encodedState = window.btoa(JSON.stringify({
    redirectUri: callbackUrl,
    nonce,
  }));

  const loginUrl = new URL("/app-auth", oauthPortalUrl);
  loginUrl.searchParams.set("appId", projectId);
  loginUrl.searchParams.set("redirectUri", callbackUrl);
  loginUrl.searchParams.set("state", encodedState);
  loginUrl.searchParams.set("responseType", "code");

  window.location.assign(loginUrl.toString());
}
