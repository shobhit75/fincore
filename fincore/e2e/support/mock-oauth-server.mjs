import { createServer } from "node:http";

const identities = {
  customer: {
    openId: "e2e-customer",
    name: "E2E Customer",
    email: "customer@example.test",
  },
  recipient: {
    openId: "e2e-recipient",
    name: "E2E Recipient",
    email: "recipient@example.test",
  },
  operator: {
    openId: "e2e-operator",
    name: "E2E Operator",
    email: "operator@example.test",
  },
};

const port = Number(process.env.E2E_OAUTH_PORT || "3010");
const projectId = process.env.MANUS_PROJECT_ID || "fincore-e2e";
const allowedCallbacks = new Set([
  "http://localhost:3000/api/oauth/callback",
]);

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 32 * 1024) {
        reject(new Error("request body too large"));
        request.destroy();
      }
    });
    request.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("invalid JSON"));
      }
    });
    request.on("error", reject);
  });
}

function readIdentityCookie(header) {
  const cookies = new Map(
    String(header || "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const separator = part.indexOf("=");
        return separator < 0
          ? [part, ""]
          : [part.slice(0, separator), part.slice(separator + 1)];
      }),
  );
  const identity = cookies.get("e2e_identity");
  return Object.hasOwn(identities, identity) ? identity : null;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", "http://localhost:" + port);

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, { status: "ok", provider: "fincore-e2e-only" });
    return;
  }

  if (request.method === "GET" && url.pathname === "/app-auth") {
    const identity = readIdentityCookie(request.headers.cookie);
    const callback = url.searchParams.get("redirectUri");
    const state = url.searchParams.get("state");
    const appId = url.searchParams.get("appId");

    if (!identity || !callback || !state || appId !== projectId || !allowedCallbacks.has(callback)) {
      sendJson(response, 400, { error: "invalid E2E authorization request" });
      return;
    }

    const destination = new URL(callback);
    destination.searchParams.set("code", "e2e-" + identity);
    destination.searchParams.set("state", state);
    response.writeHead(302, {
      location: destination.toString(),
      "cache-control": "no-store",
    });
    response.end();
    return;
  }

  if (request.method === "POST" && url.pathname.endsWith("/ExchangeToken")) {
    try {
      const body = await readJson(request);
      const identity = typeof body.code === "string" && body.code.startsWith("e2e-")
        ? body.code.slice("e2e-".length)
        : "";
      if (
        !Object.hasOwn(identities, identity) ||
        body.clientId !== projectId ||
        !allowedCallbacks.has(body.redirectUri)
      ) {
        sendJson(response, 400, { error: "unknown E2E identity or callback" });
        return;
      }
      sendJson(response, 200, {
        accessToken: "e2e-access-" + identity,
        tokenType: "Bearer",
        expiresIn: 3600,
        scope: "openid profile email",
        idToken: "e2e-id-" + identity,
      });
    } catch {
      sendJson(response, 400, { error: "invalid token exchange request" });
    }
    return;
  }

  if (request.method === "POST" && url.pathname.endsWith("/GetUserInfo")) {
    try {
      const body = await readJson(request);
      const identity = typeof body.accessToken === "string" && body.accessToken.startsWith("e2e-access-")
        ? body.accessToken.slice("e2e-access-".length)
        : "";
      const profile = identities[identity];
      if (!profile) {
        sendJson(response, 401, { error: "invalid E2E access token" });
        return;
      }
      sendJson(response, 200, {
        ...profile,
        projectId,
        platform: "REGISTERED_PLATFORM_EMAIL",
        loginMethod: "email",
      });
    } catch {
      sendJson(response, 400, { error: "invalid user-info request" });
    }
    return;
  }

  sendJson(response, 404, { error: "not found" });
});

server.listen(port, "0.0.0.0", () => {
  process.stdout.write("[e2e-oauth] isolated test identity provider listening on " + port + "\n");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
