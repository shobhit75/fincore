import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const portalUrl = (process.env.FINCORE_PORTAL_URL ?? "http://localhost:3000").replace(/\/$/, "");
const statePath = process.env.FINCORE_E2E_STATE_FILE;
if (!statePath) throw new Error("FINCORE_E2E_STATE_FILE is required");
const state = JSON.parse(await readFile(statePath, "utf8"));

const browser = await chromium.launch({ headless: true });
const contexts = [];
const pages = [];
const addSession = async (token) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  contexts.push(context);
  const portalOrigin = new URL(portalUrl);
  // CI serves the local portal over HTTP. Secure cookies are only used when
  // the test origin is HTTPS; production's API-issued cookie remains Secure.
  await context.addCookies([{
    name: "webdev_app_session",
    value: token,
    domain: portalOrigin.hostname,
    path: "/",
    httpOnly: true,
    secure: portalOrigin.protocol === "https:",
    sameSite: portalOrigin.protocol === "https:" ? "None" : "Lax",
  }]);
  const page = await context.newPage();
  pages.push(page);
  return { context, page };
};

try {
  // No cookie must lead to the identity screen, never a demo persona.
  const anonymous = await browser.newPage();
  pages.push(anonymous);
  await anonymous.goto(`${portalUrl}/dashboard`, { waitUntil: "domcontentloaded" });
  await anonymous.getByRole("heading", { name: "Sign in securely." }).waitFor({ timeout: 20_000 });

  const customer = await addSession(state.customerSessionToken);
  const recipient = await addSession(state.recipientSessionToken);
  const otherSession = await addSession(state.customerOtherSessionToken);

  // Verify the token itself, the browser cookie jar and the same-origin BFF
  // separately. This pinpoints auth failures without logging bearer material.
  const directApiSession = await fetch("http://localhost:3001/api/v1/customer/me", {
    headers: { Cookie: `webdev_app_session=${state.customerSessionToken}`, Accept: "application/json" },
    cache: "no-store",
  });
  assert.equal(directApiSession.status, 200, "The seeded signed session must authenticate directly against the canonical customer API");

  const storedCustomerCookie = (await customer.context.cookies(portalUrl))
    .find((cookie) => cookie.name === "webdev_app_session" && cookie.value === state.customerSessionToken);
  assert.ok(storedCustomerCookie, "Chromium must retain the seeded HttpOnly customer session cookie");

  const bffSession = await customer.page.request.get(`${portalUrl}/api/v1/customer/me`, { cache: "no-store" });
  assert.equal(bffSession.status(), 200, "The same-origin BFF must forward the browser's HttpOnly customer cookie");
  console.log("[e2e] Direct API session and browser BFF session both returned HTTP 200.");

  await customer.page.goto(`${portalUrl}/dashboard`, { waitUntil: "domcontentloaded" });
  await customer.page.getByRole("heading", { name: "Your wallet, in plain sight." }).waitFor({ timeout: 20_000 });
  await customer.page.getByText(state.customerName, { exact: true }).first().waitFor();
  await customer.page.getByText(state.sourceWalletId, { exact: false }).first().waitFor();
  
  // A distinct browser session for the same customer is independently valid
  // until the customer revokes it through the security screen.
  await otherSession.page.goto(`${portalUrl}/dashboard`, { waitUntil: "domcontentloaded" });
  await otherSession.page.getByRole("heading", { name: "Your wallet, in plain sight." }).waitFor({ timeout: 20_000 });

  // Recipient consent is an actual two-user flow through the portal, BFF,
  // authenticated customer REST routes and MySQL-backed consent state.
  await customer.page.goto(`${portalUrl}/beneficiaries`, { waitUntil: "domcontentloaded" });
  await customer.page.getByLabel("Internal wallet ID").fill(state.destinationWalletId);
  await customer.page.getByLabel("Alias").fill("E2E approved recipient");
  await customer.page.getByRole("button", { name: /Request approval/ }).click();
  await customer.page.getByText("Approval request submitted.", { exact: false }).waitFor({ timeout: 15_000 });

  await recipient.page.goto(`${portalUrl}/beneficiaries`, { waitUntil: "domcontentloaded" });
  await recipient.page.getByRole("heading", { name: "Incoming approval requests" }).waitFor();
  await recipient.page.getByText(`${state.customerName} requested access as a beneficiary`, { exact: true }).waitFor({ timeout: 15_000 });
  await recipient.page.getByRole("button", { name: "Approve request" }).click();
  await recipient.page.getByRole("heading", { name: "Your beneficiaries" }).waitFor();

  await customer.page.reload({ waitUntil: "domcontentloaded" });
  const approvedBeneficiaries = await customer.page.request.get(`${portalUrl}/api/v1/customer/beneficiaries`, {
    cache: "no-store",
  });
  assert.equal(approvedBeneficiaries.status(), 200);
  const approvedPayload = await approvedBeneficiaries.json();
  assert.ok(
    approvedPayload.data.some((beneficiary) =>
      beneficiary.walletId === state.destinationWalletId && beneficiary.status === "ACTIVE",
    ),
    "The recipient approval must persist as ACTIVE for the sender's beneficiary record",
  );
  // StatusBadge renders uppercase by CSS, while the DOM text stays lowercase.
  await customer.page.getByText("active", { exact: true }).waitFor({ timeout: 15_000 });

  // A recipient cannot query another customer's source wallet.
  const foreignWalletStatus = await recipient.page.evaluate(async (walletId) => {
    const response = await fetch(`/api/v1/customer/wallets/${encodeURIComponent(walletId)}/balance`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    return response.status;
  }, state.sourceWalletId);
  assert.equal(foreignWalletStatus, 404, "A different customer must not enumerate or read the source wallet");

  // Complete a real customer transfer and verify its API response.
  await customer.page.goto(`${portalUrl}/transfers/new`, { waitUntil: "domcontentloaded" });
  await customer.page.locator('input[placeholder="0.00"]').fill(state.transferAmount);
  await customer.page.getByRole("button", { name: /Review transfer/ }).click();
  const [transferResponse] = await Promise.all([
    customer.page.waitForResponse((response) =>
      response.url().includes("/api/v1/customer/transfers") &&
      response.request().method() === "POST",
    ),
    customer.page.getByRole("button", { name: /Confirm transfer/ }).click(),
  ]);
  assert.equal(transferResponse.status(), 201, "Customer transfer should be created through the API");
  const transferPayload = await transferResponse.json();
  const transferReference = transferPayload?.data?.reference;
  assert.match(String(transferReference), /^trf_/, "The API must return the persisted transfer reference");
  await customer.page.getByRole("heading", { name: "Transfer request recorded." }).waitFor();
  await customer.page.getByText(transferReference, { exact: true }).waitFor();

  // Transfer history and the statement are read back from MySQL-backed APIs.
  await customer.page.goto(`${portalUrl}/transfers`, { waitUntil: "domcontentloaded" });
  await customer.page.getByText(transferReference, { exact: true }).waitFor({ timeout: 15_000 });
  await customer.page.goto(`${portalUrl}/statements`, { waitUntil: "domcontentloaded" });
  await customer.page.getByText(transferReference, { exact: true }).waitFor({ timeout: 15_000 });

  // Revoke only the other session: the current browser must remain signed in.
  await customer.page.goto(`${portalUrl}/security`, { waitUntil: "domcontentloaded" });
  await customer.page.getByRole("heading", { name: "Security & sessions" }).waitFor();
  await customer.page.getByText("This browser", { exact: true }).waitFor();
  await customer.page.getByText("Other browser session", { exact: true }).waitFor();
  await customer.page.getByRole("button", { name: "Revoke session" }).click();
  await customer.page.getByRole("button", { name: "Confirm revoke" }).click();
  await customer.page.getByText("1 ACTIVE", { exact: true }).waitFor({ timeout: 15_000 });

  await otherSession.page.reload({ waitUntil: "domcontentloaded" });
  await otherSession.page.getByRole("heading", { name: "Sign in securely." }).waitFor({ timeout: 15_000 });
  await customer.page.getByText("This browser", { exact: true }).waitFor();

  // Persist only non-secret identifiers for the restart verification step.
  const evidence = {
    sourceWalletId: state.sourceWalletId,
    destinationWalletId: state.destinationWalletId,
    transferReference,
    transferAmount: state.transferAmount,
    expectedEndingBalance: state.expectedEndingBalance,
  };
  await (await import("node:fs/promises")).writeFile(
    process.env.FINCORE_E2E_EVIDENCE_FILE ?? "/tmp/fincore-e2e-evidence.json",
    JSON.stringify(evidence),
    { mode: 0o600 },
  );
  console.log("Authenticated browser journey passed: customer login, recipient consent, owner isolation, transfer, statement and session revocation.");
} finally {
  await Promise.all(contexts.map((context) => context.close()));
  await Promise.all(pages.filter((page) => !page.isClosed()).map((page) => page.close().catch(() => undefined)));
  await browser.close();
}
