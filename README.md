# FinCore — digital wallet, ledger and payment-operations learning platform

FinCore is an engineering portfolio and **educational financial simulation**. It demonstrates a persistent double-entry ledger, customer wallet workflows, operator controls, identity/session handling, risk-read views and DevOps assurance. It is not a regulated banking service and must not process real money.

## Repository layout

```text
fincore/
├── fincore/             Customer-facing Next.js portal and same-origin BFF
├── fincore (1)/         Separate identity/API assessment prototype
├── fincore (2)/         Earlier ledger UI prototype (superseded)
├── fincore-completed/   Canonical MySQL ledger, API and operator console
├── fincore (3)/         Risk and analytics prototype
└── fincoreops/          Payment-operations prototype
```

The canonical application is `fincore-completed/`. The customer portal in `fincore/` consumes the canonical customer REST API through an allowlisted same-origin BFF. The separate `fincore (1)/` identity prototype is **not** the canonical identity provider; it retains its own process-memory store and is not integrated as the identity source for the ledger.

The canonical app includes read-only Risk assessments derived from internal transfer history and an Operations snapshot of transfers, holds, reversals, ledger integrity and outbox state. The separate Risk and Payment Operations projects remain prototype sources. There is no connected bank/payment-provider rail, inbound provider-webhook verification, settlement processor, or external refund/dispute lifecycle.

## Run the canonical ledger and operator app

Requirements: Docker Engine and Docker Compose, plus valid platform OAuth/runtime credentials for interactive login.

1. Open a terminal in `fincore-completed/`.
2. Copy `.env.example` to `.env` and set unique local MySQL passwords and the required platform OAuth values.
3. Run:

```bash
docker compose up --build
```

4. Open `http://localhost:3000`. Liveness endpoint: `http://localhost:3000/api/health`; readiness endpoint: `http://localhost:3000/api/ready`.
5. Swagger UI is at `http://localhost:3000/api/docs/`; REST routes are under `/api/v1` and tRPC is under `/api/trpc`.
6. Stop with `docker compose down`. Use `docker compose down -v` only when intentionally deleting the local database volume.

For a local Node development session:

```bash
cd fincore-completed
corepack enable
pnpm install --frozen-lockfile
docker compose up -d db
pnpm db:migrate
pnpm check
pnpm test
pnpm build
pnpm dev
```

The canonical ledger seeds four clearly identified demo wallets on first use. Production mode requires `DATABASE_URL` and refuses to silently fall back to process memory. Use disposable test data only.

## Run the customer portal

```bash
cd fincore
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm build
```

The portal uses the canonical customer REST API through an allowlisted same-origin BFF. Its customer session is an HTTP-only cookie backed by the canonical MySQL session registry. Wallet access is scoped to the authenticated customer. The portal includes wallet and statement views, beneficiary requests/recipient approval, transfers, session management, and wallet ownership recovery/release flows.

## Run the separate identity API prototype

This service is an isolated assessment prototype. Its user/session store is process-memory only and it is not the canonical identity provider for the ledger.

```bash
cd "fincore (1)"
cp .env.example .env
npm install
npm run dev
```

It listens on `http://localhost:3001`. The OpenAPI 3.1 file is served at `/openapi/openapi.yaml`. Do not use this separate prototype for production identity or financial authorization.

## Implemented assurance boundaries

- The canonical SQL ledger persists balanced postings, transfers, holds, reversals, idempotency records and outbox events in MySQL transactions.
- Customer routes derive the user/principal from the verified server-side session; request bodies cannot choose the actor or source-wallet owner.
- Wallets have one persisted owner. Initial provisioning is administrator-authorized and ownership changes use a maker-checker workflow followed by target-customer confirmation.
- Beneficiary requests are pending until approved by the destination wallet's current owner. Transfers recheck that current owner and active consent.
- Wallet release/recovery invalidates previous beneficiary consent. Ownership events are append-only through MySQL triggers.
- The customer transfer concurrency integration test exercises two simultaneous INR 15 debits against INR 20 available: one must complete and the other must fail for insufficient funds, with a balanced ledger.
- The transactional outbox dispatcher is opt-in and disabled by default. Delivery is at-least-once; receivers must verify the HMAC signature/timestamp and deduplicate by stable event ID.
- CI covers migrations, typechecking, unit/API/MySQL integration tests, production build, Compose validation, application-container build and the identity security suite. Separate workflows check the customer portal and dependency advisories.

## Remaining assurance work

This branch is not certified for production. Remaining work includes persistent integration of the separate identity prototype, external-recipient/provider verification, inbound webhook verification, provider settlement/reconciliation/refunds/disputes, broader Playwright and authenticated-load tests, process-restart and database/network fault injection, host-level deployment verification, branch protection, observability/alerting, and encrypted backup/restore drills. Customer REST route/OpenAPI contract coverage and insufficient-funds transaction rollback regression tests are implemented and CI-verified. See [Release Readiness](docs/RELEASE_READINESS.md), [Integration Map](docs/INTEGRATION_MAP.md), [Deployment](docs/DEPLOYMENT.md), and [Incident Drills](docs/INCIDENT_DRILLS.md).

## Security and data warning

Never commit `.env`, production credentials, customer identity data, bank/card data, database dumps or production logs. Do not use real customer data. Do not deploy this educational prototype to process real funds.
