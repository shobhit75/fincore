import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const portalUrl = (process.env.FINCORE_PORTAL_URL ?? "http://localhost:3000").replace(/\/$/, "");
const apiUrl = (process.env.FINCORE_API_ORIGIN ?? "http://localhost:3001").replace(/\/$/, "");
const state = JSON.parse(await readFile(process.env.FINCORE_E2E_STATE_FILE, "utf8"));
const evidence = JSON.parse(await readFile(process.env.FINCORE_E2E_EVIDENCE_FILE ?? "/tmp/fincore-e2e-evidence.json", "utf8"));
const cookie = `webdev_app_session=${state.customerSessionToken}`;

const walletsResponse = await fetch(`${apiUrl}/api/v1/customer/wallets`, {
  headers: { Cookie: cookie, Accept: "application/json" },
  cache: "no-store",
});
assert.equal(walletsResponse.status, 200, "The same persistent session must authenticate after API process restart");
const walletsBody = await walletsResponse.json();
const wallet = walletsBody.data.find((item) => item.walletId === evidence.sourceWalletId);
assert.ok(wallet, "The provisioned wallet must survive the API restart");
assert.equal(wallet.ledger, evidence.expectedEndingBalance, "The posted debit and resulting balance must survive the API restart");

const transfersResponse = await fetch(`${apiUrl}/api/v1/customer/transfers`, {
  headers: { Cookie: cookie, Accept: "application/json" },
  cache: "no-store",
});
assert.equal(transfersResponse.status, 200);
const transfersBody = await transfersResponse.json();
assert.ok(transfersBody.data.some((item) => item.reference === evidence.transferReference), "Transfer history must survive the API restart");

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
  await page.getByText("₹87.66", { exact: true }).waitFor();
  await context.close();
} finally {
  await browser.close();
}

console.log("API process-restart persistence passed: signed session, wallet ownership, balance and transfer statement survived.");
