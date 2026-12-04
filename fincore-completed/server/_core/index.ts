import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { join } from "node:path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { ledgerRestRouter } from "../http/ledger-rest";
import { customerRestRouter } from "../http/customer-rest";
import { createContext } from "./context";
import { getRuntimeReadiness } from "./readiness";
import { startOutboxDispatcher } from "./outbox-dispatcher";
import { serveStatic, setupVite } from "./vite";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  // Liveness stays independent from dependencies so orchestrators can
  // distinguish a running process from one ready to serve financial APIs.
  app.get("/api/health", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ status: "ok" });
  });
  app.get("/api/ready", async (_req, res) => {
    const readiness = await getRuntimeReadiness();
    res.set("Cache-Control", "no-store")
      .status(readiness.status === "ready" ? 200 : 503)
      .json(readiness);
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
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  // The dispatcher is opt-in. When enabled, configuration is validated before
  // the HTTP listener starts; its poll timer is stopped when the server closes.
  const stopOutboxDispatcher = startOutboxDispatcher();
  server.once("close", stopOutboxDispatcher);
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });
