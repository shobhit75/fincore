import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = (process.env.FINCORE_BASE_URL ?? "").replace(/\/$/, "");
if (!baseUrl) throw new Error("FINCORE_BASE_URL is required");

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const response = await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  assert.ok(response, "FinCore navigation should return a response");
  assert.equal(response.status(), 200, "FinCore dashboard should return HTTP 200");

  await page.locator(".brand-name").getByText("FinCore", { exact: true }).waitFor({ timeout: 15000 });
  await page.getByText("Overview", { exact: true }).first().waitFor({ timeout: 15000 });

  const health = await page.request.get(`${baseUrl}/api/health`);
  assert.equal(health.status(), 200, "Health endpoint should return HTTP 200");
  const healthBody = await health.json();
  assert.equal(healthBody.status, "ok", "Health response should report ok");

  const readiness = await page.request.get(`${baseUrl}/api/ready`);
  assert.equal(readiness.status(), 200, "Readiness endpoint should return HTTP 200");
  const readinessBody = await readiness.json();
  assert.equal(readinessBody.ready, true, "Application should be database/migration ready");
  assert.equal(readinessBody.components?.outboxWorker, "RUNNING", "Outbox worker should have a fresh heartbeat");

  console.log("Playwright smoke passed: dashboard, liveness, database readiness and outbox worker are healthy.");
} finally {
  await browser.close();
}
