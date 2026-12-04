# FinCore browser E2E tests

The Playwright suite starts three local services:

1. A test-only OAuth-compatible identity service on port 3010.
2. The production-built canonical API on port 3001, backed by the CI MySQL service.
3. The production-built customer portal on port 3000.

The test provider is not a production identity provider. It accepts only three fixed E2E identities and fixed localhost callback URLs. No external OAuth credentials, real customer records, bank rails, or payment-provider services are used.

## Scenarios

The browser test signs in as a customer, recipient, and operator through the authorization-code callback. The operator uses the administrator-only wallet ownership procedure to provision the two seeded sandbox wallets. The customer requests beneficiary access, the recipient approves it, and the customer submits an internal INR transfer. The test verifies the transfer in the customer's statement and then uses the operator application to inspect and reverse the transfer. It also verifies a customer session cannot call an administrator-only operations procedure.

## Run in CI

The repository workflow creates an isolated MySQL 8.4 service, applies the reviewed migrations and audit triggers, builds the canonical API and the Next.js portal, installs Chromium, and runs:

```bash
npm run test:e2e
```

Run the command from the `fincore/` directory after installing the pinned Playwright runner with `npm install --no-save --package-lock=false @playwright/test@1.65.2`, setting `DATABASE_URL`, and applying the backend migrations. The Playwright config launches the test-only OAuth service and the two production app processes. CI installs the runner as a job-local tool so adding browser-test tooling does not silently desynchronise the portal's committed pnpm lockfile.

The test writes to the CI-only MySQL database. It is not a production data seeder and must never be pointed at a production database.
