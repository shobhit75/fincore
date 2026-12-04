import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: { path: string[] } };

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "cookie",
  "authorization",
  "idempotency-key",
] as const;

const FORWARDED_RESPONSE_HEADERS = [
  "cache-control",
  "content-type",
  "location",
  "retry-after",
  "www-authenticate",
  "x-request-id",
] as const;

function isAllowedPath(path: string[]): boolean {
  if (path.length === 2 && path[0] === "oauth" && path[1] === "callback") {
    return true;
  }

  // Keep this BFF route an allowlisted proxy, never an arbitrary upstream proxy.
  return path.length >= 3 && path[0] === "v1" && path[1] === "customer";
}

function getApiOrigin(): URL | null {
  const configured = process.env.FINCORE_API_ORIGIN;
  if (!configured) return null;

  try {
    const parsed = new URL(configured);
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      (parsed.pathname !== "/" && parsed.pathname !== "")
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function proxy(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const path = context.params.path ?? [];
  if (path.some((part) => !part || part === "." || part === ".." || part.includes("/")) || !isAllowedPath(path)) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "API route not found" } },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const mutating = !["GET", "HEAD"].includes(request.method);
  if (mutating && request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json(
      { error: { code: "CSRF_REJECTED", message: "A same-origin request is required" } },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const apiOrigin = getApiOrigin();
  if (!apiOrigin) {
    return NextResponse.json(
      { error: { code: "API_NOT_CONFIGURED", message: "FinCore API origin is not configured" } },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const upstreamUrl = new URL(
    `/api/${path.map((part) => encodeURIComponent(part)).join("/")}`,
    apiOrigin,
  );
  upstreamUrl.search = request.nextUrl.search;

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: mutating ? await request.arrayBuffer() : undefined,
      cache: "no-store",
      redirect: "manual",
    });

    const responseHeaders = new Headers({ "Cache-Control": "no-store" });
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }

    // Preserve each Set-Cookie independently where the Node runtime exposes it.
    const getSetCookie = (upstream.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const cookies = typeof getSetCookie === "function"
      ? getSetCookie.call(upstream.headers)
      : (upstream.headers.get("set-cookie") ? [upstream.headers.get("set-cookie") as string] : []);
    for (const cookie of cookies) responseHeaders.append("Set-Cookie", cookie);

    const payload = upstream.status === 204 || upstream.status === 304
      ? null
      : new Uint8Array(await upstream.arrayBuffer());
    return new NextResponse(payload, { status: upstream.status, headers: responseHeaders });
  } catch {
    return NextResponse.json(
      { error: { code: "API_UNAVAILABLE", message: "FinCore API is temporarily unavailable" } },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export function GET(request: NextRequest, context: RouteContext) {
  return proxy(request, context);
}

export function POST(request: NextRequest, context: RouteContext) {
  return proxy(request, context);
}
