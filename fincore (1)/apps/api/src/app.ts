import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { join } from "node:path";
import { HttpError, sendError } from "./common/errors/http.js";
import { apiRateLimit, demoHeaders, requestContext } from "./common/middleware/security.js";
import { authRouter } from "./modules/auth/routes.js";
import { customerRouter } from "./modules/customers/routes.js";
import { walletRouter } from "./modules/wallets/routes.js";
import { beneficiaryRouter } from "./modules/beneficiaries/routes.js";
import { auditRouter } from "./modules/audit/routes.js";
import { store } from "./store.js";

const webRoot = join(process.cwd(), "apps/web");
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(requestContext);
  app.use(demoHeaders);
  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(new HttpError(403, "CORS_ORIGIN_DENIED", "Origin is not allowed"));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "X-Action-Confirmation"],
  }));
  app.use(express.json({ limit: "64kb" }));
  app.use(cookieParser());
  app.use("/api", apiRateLimit);

  app.get("/health", (_request: Request, response: Response) => response.json({ status: "ok", service: "fincore-api", mode: "educational-simulation" }));
  app.get("/api/v1/demo/overview", (_request: Request, response: Response, next: NextFunction) => {
    if (process.env.NODE_ENV === "production") return next(new HttpError(404, "NOT_FOUND", "Demo data routes are disabled in production"));
    response.json({ success: true, data: store.overview() });
  });
  app.get("/api/v1/demo/routes", (_request: Request, response: Response) => response.json({ success: true, data: { routes: ["/auth/register", "/auth/login", "/auth/refresh", "/auth/logout", "/auth/mfa/challenge", "/auth/mfa/verify", "/customers/me", "/wallets", "/wallets/:id", "/wallets/:id/balance", "/beneficiaries", "/beneficiaries/:id", "/operations/audit-logs"] } }));

  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/customers", customerRouter);
  app.use("/api/v1/wallets", walletRouter);
  app.use("/api/v1/beneficiaries", beneficiaryRouter);
  app.use("/api/v1/operations", auditRouter);

  app.use(express.static(join(process.cwd(), "public")));
  app.use("/openapi", express.static(join(process.cwd(), "openapi")));
  app.use("/postman", express.static(join(process.cwd(), "postman")));
  app.use("/docs", express.static(join(process.cwd(), "docs")));
  app.use(express.static(webRoot));
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (request.method === "GET" && !request.path.startsWith("/api/")) return response.sendFile(join(webRoot, "index.html"));
    next();
  });

  app.use((request: Request, _response: Response, next: NextFunction) => next(new HttpError(404, "NOT_FOUND", `Route ${request.method} ${request.path} was not found`)));
  app.use((error: unknown, request: Request, response: Response, _next: NextFunction) => sendError(response, error, request.requestId ?? "req_unknown"));
  return app;
}
