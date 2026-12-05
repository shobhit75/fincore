# FinCore browser E2E tests

The Playwright suite runs against the canonical application and an isolated MySQL test database. It starts three local services:

1. A test-only OAuth-compatible identity service on port 3010.
2. The production-built canonical API and operator console on port 3001.
3. The production-built customer portal on port 3000.

The test identity provider accepts only three fixed E2E identities and the fixed localhost callback. It is not a production identity provider. No external OAuth credentials, real customer records, bank rails, or payment-provider services are used.

## Covered journey

The browser test signs in as a customer, recipient and operator through the real portal OAuth callback. The operator uses the administrator-only ownership procedure to provision the two seeded sandbox wallets. The customer requests beneficiary access, the recipient approves it, and the customer creates an internal INR transfer. The test verifies the transfer in the customer's statement, then uses the operator console to inspect and reverse the transfer. It verifies the updated customer transfer status, checks that customer credentials cannot call an administrator-only operation, and confirms logout revokes the persistent server-side session.

## Run in CI

The dedicated GitHub Actions workflow creates a disposable MySQL 8.4 database, applies the canonical migrations and ownership audit triggers, builds the backend and portal, installs Chromium, and runs the browser suite from the fincore directory with:

    npm run test:e2e

CI installs the frontend dependencies and pinned Playwright runner in its ephemeral workspace. Browser traces, screenshots and the HTML report are uploaded for failed-run diagnosis. The workflow database is discarded after the job.

## Local prerequisites

Start a disposable MySQL 8.4 instance and apply the canonical migrations from the fincore-completed directory using the same database credentials configured in DATABASE_URL. Build the backend and portal before running the browser suite. The Playwright configuration starts the local OAuth test provider, backend and portal itself.

Never point the E2E suite at a production database. The test creates users, wallet ownership, beneficiary consent, transfer and reversal records, then relies on the disposable database being discarded.
