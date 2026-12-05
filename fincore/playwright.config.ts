import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

const portalDirectory = process.cwd();
const backendDirectory = resolve(portalDirectory, "../fincore-completed");
const projectId = "fincore-e2e";
const sessionSecret = "fincore-e2e-session-secret-at-least-thirty-two-characters";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["line"], ["html", { open: "never" }]] : "list",
  outputDir: "test-results",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: [
    {
      command: "node e2e/support/mock-oauth-server.mjs",
      url: "http://localhost:3010/health",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: {
        E2E_OAUTH_PORT: "3010",
        MANUS_PROJECT_ID: projectId,
      },
    },
    {
      command: "node dist/index.js",
      cwd: backendDirectory,
      url: "http://localhost:3001/api/health",
      reuseExistingServer: !process.env.CI,
      timeout: 90_000,
      env: {
        NODE_ENV: "production",
        PORT: "3001",
        MANUS_PROJECT_ID: projectId,
        MANUS_JWT_SECRET: sessionSecret,
        MANUS_OAUTH_API_URL: "http://localhost:3010",
        MANUS_OAUTH_PORTAL_URL: "http://localhost:3010",
        OWNER_OPEN_ID: "e2e-operator",
        FINCORE_OUTBOX_ENABLED: "false",
      },
    },
    {
      command: "npm run start",
      cwd: portalDirectory,
      url: "http://localhost:3000/auth/login",
      reuseExistingServer: !process.env.CI,
      timeout: 90_000,
      env: {
        NODE_ENV: "production",
        PORT: "3000",
        FINCORE_API_ORIGIN: "http://localhost:3001",
        NEXT_PUBLIC_MANUS_PROJECT_ID: projectId,
        NEXT_PUBLIC_MANUS_OAUTH_PORTAL_URL: "http://localhost:3010",
      },
    },
  ],
});
