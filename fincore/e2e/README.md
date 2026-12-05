# FinCore browser E2E tests

The Playwright suite runs against the canonical application and an isolated MySQL test database. It starts three local services:

1. A test-only OAuth-compatible identity service on port 3010.
2. The production-built canonical API and operator console on port 3001.
3. The production-built customer portal on port 3000.

The test identity provider accepts only three fixed E2E identities and the fixed localhost callback. It is not a production identity provider. No external OAuth credentials, real customer records, bank rails, or payment-provider services are used.

## Covered journey

The browser test signs in as a customer, recipient and operator through the real portal OAuth callback. The operator uses the administrator-only ownership procedure to provision the two seeded sandbox wallets. The customer requests beneficiary access, the recipient approves it, and the customer creates an internal INR transfer. The test verifies the transfer in the customer's statement, then uses the operator console to inspect and reverse the transfer. It verifies the updated customer transfer status, checks that customer credentials cannot call an administrator-only operation, and confirms logout revokes the persistent server-side session.

## Run in CI

The dedicated GitHub Actions workflow creates a disposable MySQL 8.4 database, applies the canonical migrations and ownership audit triggers, builds the backend and portal, installs Chromium, and runs the browser suite from the `fincore/` directory with:

```bash
npm run test:e2e
```

CI installs the frontend dependencies and pinned Playwright runner in its ephemeral workspace. Browser traces, screenshots and the HTML report are uploaded for failed-run diagnosis. The workflow database is discarded after the job.

## Local prerequisites

Use a disposable MySQL 8.4 database. Never point this test at a production database. The suite creates test users, wallet ownership, beneficiary consent, a transfer and a reversal; discard the database after the run.

1. In `fincore-completed/`, configure `DATABASE_URL` for the disposable database, then install, migrate and build the canonical backend:

```bash
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
```

2. In `fincore/`, install the portal dependencies and the same pinned Playwright runner used by CI:

```bash
npm install --no-package-lock --no-audit --no-fund
npm install --no-save --no-package-lock --no-audit --no-fund @playwright/test@1.65.2
npx playwright install chromium
```

3. Build the portal with the local E2E identity-provider settings, then run the suite:

```bash
FINCORE_API_ORIGIN=http://localhost:3001 NEXT_PUBLIC_MANUS_PROJECT_ID=fincore-e2e NEXT_PUBLIC_MANUS_OAUTH_PORTAL_URL=http://localhost:3010 npm run build
npm run test:e2e
```

The Playwright configuration starts the local test OAuth provider, backend and portal. It supplies fixed, test-only JWT and owner settings to the backend process; no external OAuth credentials are needed.
