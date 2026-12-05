# FinCore — digital wallet, ledger and payment-operations learning platform

FinCore is a multi-project engineering portfolio covering customer wallet journeys, identity and access control, double-entry ledgering, payment operations, risk/analytics, and DevOps assurance. It is an **educational simulation**, not a regulated or production banking service.

## Canonical integration target

The current integration work is centered on `fincore-completed/` because it contains the most developed operator console, tRPC API, MySQL/Drizzle schema, ledger engine and tests.

```text
fincore/
├── fincore/             Project 1 — customer portal (canonical wallet/payment flows integrated; other areas remain prototypes)
├── fincore (1)/         Project 2 — identity and core API prototype
├── fincore (2)/         Earlier ledger UI prototype (superseded)
├── fincore-completed/   Canonical ledger + operator console integration target
├── fincore (3)/         Risk and analytics prototype
└── fincoreops/          Payment operations prototype
```

The folders are retained so earlier assessment work is not silently deleted. The canonical app is the MySQL/Drizzle system of record. The canonical customer portal uses the signed app session through a same-origin BFF, customer wallet ownership and beneficiaries, and customer-scoped transfer/payment APIs. The Python FastAPI risk service is called server-to-server; advisory assessments and administrator review are persisted without automatically changing transfers. A sandbox-only payment adapter supports idempotent wallet-funding intents, timestamped HMAC webhook inbox, balanced wallet credits, partial refunds, dispute review, settlement-file reconciliation, a durable transactional outbox worker, in-app notifications, session revocation, readiness and encrypted backup/restore tools. No live PSP/acquirer or bank rail is connected. See [docs/INTEGRATION_MAP.md](docs/INTEGRATION_MAP.md) and [release readiness](docs/RELEASE_READINESS.md).

## Run the canonical ledger/operator app

Requirements: Docker Engine + Docker Compose, and a valid set of platform OAuth/runtime credentials for interactive login.

1. Open a terminal in `fincore-completed/`.
2. Copy `.env.example` to `.env` and set unique local MySQL passwords plus the required platform OAuth values.
3. Run:

```bash
docker compose up --build
```

4. Open `http://localhost:3000`. Liveness: `http://localhost:3000/api/health`; readiness (MySQL/migration/worker status): `http://localhost:3000/api/ready`.
5. Swagger UI is at `http://localhost:3000/api/docs/`; the REST API is under `/api/v1` and the tRPC API is under `/api/trpc`.
7. The `worker` service runs separately and consumes transactional outbox events; `docker compose ps` shows both API and worker health. Configure `SANDBOX_WEBHOOK_SECRET` in `.env` for signed sandbox callbacks.
8. Stop with `docker compose down`. Use `docker compose down -v` only when you intentionally want to delete the local database volume.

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

The canonical ledger initializes four clearly identified demo wallets on first use. Set `DATABASE_URL` to a persistent MySQL database; the production ledger refuses to silently fall back to process memory. `pnpm worker` runs the durable outbox consumer separately from the API. Run the recovery scripts with `bash scripts/backup-mysql.sh`, `bash scripts/restore-mysql.sh <backup.sql.enc>` and `bash scripts/backup-restore-drill.sh`. They provide AES-256 encrypted MySQL backup (PBKDF2), SHA-256 plus HMAC-SHA256 verification, guarded empty-schema restore and disposable restore verification across payment/ledger tables and balanced-posting integrity. Keep the backup passphrase separately from the backup files.

## Run the Python risk service

The internal risk analytics service is under `services/risk/`. It is included in the canonical Docker Compose network but does not publish port 8000 to the host. Configure `RISK_SERVICE_API_KEY` in `fincore-completed/.env`; the value is shared only between backend containers.

For local development, start the Python service in one terminal. Use the same random secret in both services:

```powershell
cd services/risk
python -m venv .venv
.venv\\Scripts\\Activate.ps1
python -m pip install -r requirements-dev.txt
$env:RISK_SERVICE_API_KEY = 'paste-the-same-local-random-secret-in-both-terminals'
$env:RISK_RULESET_VERSION = 'heuristics-local'
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In a second terminal, start the canonical Node API. Its `fincore-completed/.env` should contain the same `RISK_SERVICE_API_KEY` and `RISK_SERVICE_URL=http://127.0.0.1:8000`:

```powershell
cd fincore-completed
$env:RISK_SERVICE_URL = 'http://127.0.0.1:8000'
$env:RISK_SERVICE_API_KEY = 'paste-the-same-local-random-secret-in-both-terminals'
pnpm dev
```

When using Docker Compose, do not set `RISK_SERVICE_URL` to localhost: Compose injects `http://risk:8000` and keeps the Python service on the private project network. Generate a fresh secret; do not commit it.

See [risk service documentation](services/risk/README.md) for Linux/macOS commands, API contracts and tests. The scoring rules are deterministic, explainable demonstration heuristics; the output is advisory and is not a validated fraud probability.

## Run the separate identity API prototype

This service is intentionally isolated from the canonical ledger because its current user/session store is process-memory only. Run it only as a local assessment prototype:

```bash
cd "fincore (1)"
cp .env.example .env
npm install
npm run dev
```

It listens on `http://localhost:3001`. The OpenAPI 3.1 file is served at `/openapi/openapi.yaml`; import it into Swagger UI / Swagger Editor. Import `postman/FinCore.postman_collection.json` into Postman to run its REST examples. Do not use this service in production until its identity, session, wallet and audit data are persisted and connected to the canonical ledger.

## Current integration state

- The operator dashboard calls persisted ledger, risk and payment operations APIs for balances/statements/transfers/holds, sandbox payment intents, webhook simulation, refunds, disputes, settlement reconciliation, outbox status/retry and administrator audit journal.
- An authenticated administrator REST v1 facade is documented with OpenAPI 3.1, Swagger UI and a Postman collection.
- Ledger, Risk and Operations procedures require an authenticated administrator. Customer wallet ownership, beneficiaries, transfers, sandbox top-ups, refunds, disputes, notifications and session logout/revocation are scoped to the canonical signed-in customer.
- With `DATABASE_URL`, financial postings, idempotency, holds, reversals, refunds, payment-intent status, webhook inbox, reconciliation records and outbox rows are persisted through MySQL transactions and row locks. The outbox worker provides at-least-once processing with idempotent in-app notifications, retries and dead-letter recovery.
- The identity prototype has a separate Express API and in-memory store. It is not yet the identity provider for the canonical ledger app.
- The Python risk service is called server-to-server by the canonical Node API; assessments, service failures and human review decisions are persisted. No risk result automatically blocks or approves a transfer.
- Payment operations are a sandbox simulator: signed callbacks can post wallet top-ups, while refunds post compensating entries and settlement reconciliation records match/exception results. No real payment network is connected.
- App-issued JWTs include a JTI; logout persists revocation in MySQL and authentication fails closed when revocation state cannot be checked.


## Reviewer guide and assessment alignment

The canonical submission is the integrated MySQL-backed ledger and operations service in the fincore-completed directory, with the Next.js customer portal in fincore/ and the private Python FastAPI risk service in services/risk/. The customer, recipient and operator browser journey is exercised by the dedicated [Playwright E2E workflow](.github/workflows/customer-portal-e2e.yml); it uses a fixed test-only identity provider and a disposable MySQL database, never production identities or data.

### Explicit architecture choices

The original assessment baseline names PostgreSQL and Redis/BullMQ. The canonical implementation deliberately uses **MySQL 8.4/InnoDB with Drizzle** for the financial system of record and a **MySQL transactional outbox plus a separate worker** for durable asynchronous delivery. The REST facade is Express; tRPC is also used for the operator/customer application procedures. The Python risk boundary is FastAPI/Pydantic. This gives the ledger and its outbox atomic database transactions, but it is an explicit technology substitution: the repository does not claim to implement PostgreSQL or Redis/BullMQ. Review these choices against the assessment rubric rather than inferring technology parity from similar behavior.

### Review evidence

- Canonical CI applies migrations, typechecks, runs the MySQL-backed suite, builds the application image, starts the complete Compose stack, injects MySQL/API/worker failures, scans the image and runs encrypted backup/restore verification. The merged recovery change passed in [CI run #786](https://github.com/shobhit75/fincore/actions/runs/47571184390); post-merge main verification passed in [CI run #787](https://github.com/shobhit75/fincore/actions/runs/47572296018).
- Browser E2E coverage is maintained separately from unit/integration tests and verifies customer login, recipient consent, transfer, statement, operator reversal, role denial and persistent logout revocation. The current main-based workflow passed in [portal CI run #47574164057](https://github.com/shobhit75/fincore/actions/runs/47574164057).
- The assessment prototypes are retained as historical/design evidence. The canonical runtime does not use their process-memory stores as financial or identity sources of truth.

## Security and data warning

Never put real customer, bank, card, or production credentials into this repository. Use test data only. Do not deploy this prototype to process real funds. See [container release and deployment](docs/DEPLOYMENT.md), [security policy](SECURITY.md) and [release readiness](docs/RELEASE_READINESS.md) before treating any feature as production-ready.


## Canonical identity and five-role access control

The integrated application retains the signed OAuth/JWT session registry and stores active roles in MySQL. It enforces five assessment roles—customer, support_agent, operations_analyst, finance_admin and platform_admin—through one shared permission matrix used by both REST and tRPC. Role assignment/revocation is platform-admin-only, reason-required, transactionally serialized and recorded in an append-only audit journal. The legacy identity prototype is retained as design evidence, not as the live identity database. See [the RBAC architecture decision](docs/decisions/0005-five-role-rbac.md).
