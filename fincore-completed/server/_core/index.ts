import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { ledgerRestRouter } from "../http/ledger-rest";
import { customerRestRouter } from "../http/customer-rest";
import { sandboxWebhookRouter } from "../http/sandbox-webhook";
import { getReadiness } from "../health";
import { createContext } from "./context";

async function startServer() {
  const app = express();
  const server = createServer(app);
  app.use((request, response, next) => {
    const requestId = randomUUID();
    const startedAt = Date.now();
    response.setHeader("X-Request-ID", requestId);
    response.on("finish", () => {
      console.info(JSON.stringify({
        level: "info", event: "http_request", requestId,
        method: request.method, path: request.path,
        status: response.statusCode, durationMs: Date.now() - startedAt,
      }));
    });
    next();
  });
  // The signed provider webhook must capture raw bytes before any JSON body parser.
  app.use("/api/v1/webhooks/sandbox", sandboxWebhookRouter);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/ready", (_req, res) => {
    void getReadiness()
      .then((result) => res.status(result.ready ? 200 : 503).json(result))
      .catch(() => res.status(503).json({ ready: false, error: "READINESS_CHECK_FAILED" }));
  });
  // Customer REST routes perform their own customer-role authorization.
  // Keep them separate from the administrator-only ledger/operations router.
  app.use("/api/v1", customerRestRouter);
  app.use("/api/v1", ledgerRestRouter);
  app.use("/api/docs", express.static(join(process.cwd(), "openapi"), { index: "index.html" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // Load the Vite development server only in source/dev mode. The production
  // bundle deliberately resolves this file by runtime path so Vite never becomes
  // a static runtime dependency of the minimal production image.
  if (process.env.NODE_ENV === "development") {
    const devServerPath = join(process.cwd(), "server", "_core", "vite.ts");
    const { setupVite } = await import(pathToFileURL(devServerPath).href);
    await setupVite(app, server);
  } else {
    const distPath = join(process.cwd(), "dist", "public");
    if (!existsSync(distPath)) {
      throw new Error(`Could not find the production client build: ${distPath}`);
    }
    app.use(express.static(distPath));
    app.get("/404", (_req, res) => {
      res.status(404).sendFile(join(distPath, "index.html"));
    });
    app.use("*", (_req, res) => {
      res.sendFile(join(distPath, "index.html"));
    });
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });
