import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const PORTAL_ORIGIN = "http://localhost:3000";
const API_ORIGIN = "http://localhost:3001";
const OAUTH_ORIGIN = "http://localhost:3010";

type TestIdentity = "customer" | "recipient" | "operator";

async function setIdentity(context: BrowserContext, identity: TestIdentity) {
  await context.addCookies([{
    name: "e2e_identity",
    value: identity,
    domain: "localhost",
    path: "/",
    sameSite: "Lax",
    secure: false,
    httpOnly: false,
  }]);
}

async function loginThroughPortal(context: BrowserContext, identity: Exclude<TestIdentity, "operator">): Promise<Page> {
  await setIdentity(context, identity);
  const page = await context.newPage();
  await page.goto("/auth/login");
  await expect(page.getByRole("heading", { name: "Sign in securely." })).toBeVisible();
  await page.getByRole("button", { name: /Continue with FinCore identity/ }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard", { timeout: 45_000 });
  await expect(page.getByRole("heading", { name: "Your wallet, in plain sight." })).toBeVisible();
  return page;
}

async function loginOperator(context: BrowserContext): Promise<Page> {
  await setIdentity(context, "operator");
  const page = await context.newPage();
  await page.goto(`${PORTAL_ORIGIN}/auth/login`);
  await expect(page.getByRole("heading", { name: "Sign in securely." })).toBeVisible();
  await page.getByRole("button", { name: /Continue with FinCore identity/ }).click();
  await page.waitForURL((url) => url.pathname === "/dashboard", { timeout: 45_000 });

  // The operator is authenticated but must not be accepted by customer-only APIs.
  // The same host-only session cookie is shared across localhost ports, allowing
  // the canonical operator app to consume the exact session minted by the portal.
  const customerApiResponse = await context.request.get(`${PORTAL_ORIGIN}/api/v1/customer/me`);
  expect(customerApiResponse.status()).toBe(403);

  await page.goto(`${API_ORIGIN}/`);
  await expect(page.getByText("Operations admin", { exact: true })).toBeVisible({ timeout: 45_000 });
  return page;
}

async function getCustomerId(context: BrowserContext): Promise<number> {
  const response = await context.request.get(`${PORTAL_ORIGIN}/api/v1/customer/me`);
  expect(response.ok()).toBeTruthy();
  const body = await response.json() as { data: { id: string } };
  const userId = Number(body.data.id);
  expect(Number.isSafeInteger(userId)).toBeTruthy();
  expect(userId).toBeGreaterThan(0);
  return userId;
}

async function trpcCall(
  context: BrowserContext,
  procedure: string,
  input: unknown,
  kind: "query" | "mutation",
): Promise<any> {
  const cookies = await context.cookies(API_ORIGIN);
  const cookie = cookies.map((item) => `${item.name}=${item.value}`).join("; ");
  const headers = { cookie, accept: "application/json", "content-type": "application/json" };
  const batchInput = JSON.stringify({ "0": { json: input ?? null } });
  const url = new URL(`/api/trpc/${procedure}`, API_ORIGIN);
  url.searchParams.set("batch", "1");

  const response = kind === "mutation"
    ? await context.request.post(url.toString(), { headers, data: batchInput })
    : await context.request.get(`${url.toString()}&input=${encodeURIComponent(batchInput)}`, { headers });
  const payload = await response.json() as Array<any>;
  const first = payload?.[0];
  if (!response.ok() || first?.error) {
    const message = first?.error?.json?.message
      ?? first?.error?.message
      ?? `tRPC ${procedure} failed with HTTP ${response.status()}`;
    throw new Error(message);
  }
  return first?.result?.data?.json;
}

test("customer login, recipient-approved transfer, statement and operator reversal", async ({ browser }) => {
  test.setTimeout(150_000);

  const customerContext = await browser.newContext();
  const recipientContext = await browser.newContext();
  const operatorContext = await browser.newContext();

  try {
    const customerPage = await loginThroughPortal(customerContext, "customer");
    const recipientPage = await loginThroughPortal(recipientContext, "recipient");
    const operatorPage = await loginOperator(operatorContext);

    // Initial customer reads trigger the canonical ledger's idempotent demo-account
    // initialization. Provisioning itself is always performed by the admin-only
    // ownership procedure, never by direct SQL writes from the browser test.
    await expect(customerPage.getByText(/No wallets assigned/)).toBeVisible();
    await expect(recipientPage.getByText(/No wallets assigned/)).toBeVisible();

    const [customerId, recipientId] = await Promise.all([
      getCustomerId(customerContext),
      getCustomerId(recipientContext),
    ]);
    await trpcCall(operatorContext, "administration.walletOwnership.assign", {
      userId: customerId,
      walletId: "wlt_anna",
      reason: "Playwright E2E customer wallet provisioning",
    }, "mutation");
    await trpcCall(operatorContext, "administration.walletOwnership.assign", {
      userId: recipientId,
      walletId: "wlt_rohan",
      reason: "Playwright E2E recipient wallet provisioning",
    }, "mutation");

    // A valid customer session must not be accepted by administrator procedures.
    await expect(trpcCall(customerContext, "operations.snapshot", null, "query"))
      .rejects.toThrow(/required permission/i);

    await customerPage.goto("/beneficiaries");
    await customerPage.getByLabel("Internal wallet ID").fill("wlt_rohan");
    await customerPage.getByLabel("Alias").fill("E2E recipient");
    await customerPage.getByRole("button", { name: /Request approval/ }).click();
    await expect(customerPage.getByText(/Approval request submitted/)).toBeVisible();

    await recipientPage.goto("/beneficiaries");
    await expect(recipientPage.getByRole("heading", { name: "Incoming approval requests" })).toBeVisible();
    await expect(recipientPage.getByText(/E2E Customer requested access as a beneficiary/)).toBeVisible();
    await recipientPage.getByRole("button", { name: "Approve request" }).click();
    await expect(recipientPage.getByText(/E2E Customer requested access as a beneficiary/)).not.toBeVisible();

    // Approval activates the destination on the sender's beneficiary list.
    await customerPage.goto("/beneficiaries");
    await expect(customerPage.getByText("E2E recipient", { exact: true })).toBeVisible();
    await expect(customerPage.getByText("ACTIVE", { exact: true })).toBeVisible();

    await customerPage.goto("/transfers/new");
    await expect(customerPage.getByRole("heading", { name: "New transfer" })).toBeVisible();
    await customerPage.getByLabel("Amount (INR)").fill("125.50");
    await customerPage.getByLabel("Note (optional)").fill("Playwright E2E internal transfer");
    await customerPage.getByRole("button", { name: /Review transfer/ }).click();
    await expect(customerPage.getByText("Review before sending")).toBeVisible();
    await customerPage.getByRole("button", { name: /Confirm transfer/ }).click();
    await expect(customerPage.getByRole("heading", { name: "Transfer request recorded." })).toBeVisible();

    const reference = (await customerPage.getByText(/^trf_[a-f0-9]+$/i).first().textContent())?.trim() ?? "";
    expect(reference).toMatch(/^trf_[a-f0-9]+$/i);

    await customerPage.goto("/statements");
    await expect(customerPage.getByRole("heading", { name: "Statements" })).toBeVisible();
    await expect(customerPage.getByText(reference, { exact: true })).toBeVisible();

    await operatorPage.getByRole("button", { name: /Transfers/ }).first().click();
    const transferRow = operatorPage.getByRole("row").filter({ hasText: reference });
    await expect(transferRow).toBeVisible();
    await transferRow.click();
    await expect(operatorPage.getByText("Protected transfer", { exact: true })).toBeVisible();
    await operatorPage.getByRole("button", { name: /Request reversal/ }).click();
    await expect(operatorPage.getByText("Reversal recorded", { exact: false })).toBeVisible();
    await expect(transferRow.getByText("Reversed", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([
      customerContext.close(),
      recipientContext.close(),
      operatorContext.close(),
    ]);
  }
});
