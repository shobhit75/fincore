import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const apiUrl = (process.env.FINCORE_API_ORIGIN ?? "http://localhost:3001").replace(/\/$/, "");
const portalUrl = (process.env.FINCORE_PORTAL_URL ?? "http://localhost:3000").replace(/\/$/, "");
const mysqlContainerId = process.env.MYSQL_CONTAINER_ID;
const state = JSON.parse(await readFile(process.env.FINCORE_E2E_STATE_FILE, "utf8"));
const evidence = JSON.parse(await readFile(process.env.FINCORE_E2E_EVIDENCE_FILE ?? "/tmp/fincore-e2e-evidence.json", "utf8"));
if (!mysqlContainerId) throw new Error("MYSQL_CONTAINER_ID must identify the disposable MySQL service container");

async function getStatus(url) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
  return response.status;
}

async function waitForStatus(url, expected, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = -1;
  while (Date.now() < deadline) {
    try {
      lastStatus = await getStatus(url);
      if (lastStatus === expected) return;
    } catch {
      lastStatus = -1;
    }
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
  throw new Error(`Timed out waiting for ${url} to return HTTP ${expected}; last status was ${lastStatus}`);
}

const cookie = `webdev_app_session=${state.customerSessionToken}`;
const initial = await fetch(`${apiUrl}/api/v1/customer/wallets`, {
  headers: { Cookie: cookie, Accept: "application/json" },
  cache: "no-store",
});
assert.equal(initial.status, 200, "The authenticated customer API must be healthy before fault injection");

let databaseStopped = false;
try {
  execFileSync("docker", ["stop", mysqlContainerId], { stdio: "ignore", timeout: 20_000 });
  databaseStopped = true;

  // Liveness is intentionally process-only; readiness must report dependency loss.
  await waitForStatus(`${apiUrl}/api/health`, 200, 15_000);
  const readinessDuringOutage = await getStatus(`${apiUrl}/api/ready`);
  assert.equal(readinessDuringOutage, 503, "Readiness must fail while MySQL is unavailable");

  const customerReadDuringOutage = await fetch(`${apiUrl}/api/v1/customer/wallets`, {
    headers: { Cookie: cookie, Accept: "application/json" },
    cache: "no-store",
  });
  assert.notEqual(customerReadDuringOutage.status, 200, "Customer data must fail closed while MySQL is unavailable");
} finally {
  if (databaseStopped) {
    execFileSync("docker", ["start", mysqlContainerId], { stdio: "ignore", timeout: 20_000 });
  }
}

await waitForStatus(`${apiUrl}/api/ready`, 200, 60_000);
const recovered = await fetch(`${apiUrl}/api/v1/customer/wallets`, {
  headers: { Cookie: cookie, Accept: "application/json" },
  cache: "no-store",
});
assert.equal(recovered.status, 200, "The persistent session and customer API must recover after MySQL restarts");
const recoveredBody = await recovered.json();
const sourceWallet = recoveredBody.data.find((wallet) => wallet.walletId === evidence.sourceWalletId);
assert.ok(sourceWallet, "Wallet ownership must remain after database restart");
assert.equal(sourceWallet.ledger, evidence.expectedEndingBalance, "Posted balance must remain after database restart");

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const portalOrigin = new URL(portalUrl);
  await context.addCookies([{
    name: "webdev_app_session",
    value: state.customerSessionToken,
    domain: portalOrigin.hostname,
    path: "/",
    httpOnly: true,
    secure: portalOrigin.protocol === "https:",
    sameSite: portalOrigin.protocol === "https:" ? "None" : "Lax",
  }]);
  const page = await context.newPage();
  await page.goto(`${portalUrl}/wallets/${encodeURIComponent(evidence.sourceWalletId)}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Wallet detail" }).waitFor({ timeout: 20_000 });
  await page.getByText(evidence.transferReference, { exact: true }).waitFor({ timeout: 15_000 });

  // Logout is exercised only after DB recovery: revocation must commit first.
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Sign in securely." }).waitFor({ timeout: 15_000 });
  await page.goto(`${portalUrl}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Sign in securely." }).waitFor({ timeout: 15_000 });
  await context.close();
} finally {
  await browser.close();
}

const revoked = await fetch(`${apiUrl}/api/v1/customer/wallets`, {
  headers: { Cookie: cookie, Accept: "application/json" },
  cache: "no-store",
});
assert.equal(revoked.status, 401, "Current-session logout must remain revoked after MySQL recovery");
console.log("Database fault injection passed: readiness failed, liveness stayed up, MySQL recovered, data/session persisted, and logout remained revoked.");
