# FinCore — digital wallet, ledger and payment-operations learning platform

FinCore is a multi-project engineering portfolio covering customer wallet journeys, identity and access control, double-entry ledgering, payment operations, risk/analytics, and DevOps assurance. It is an **educational simulation**, not a regulated or production banking service.

## Canonical integration target

The current integration work is centered on `fincore-completed/` because it contains the most developed operator console, tRPC API, MySQL/Drizzle schema, ledger engine and tests.

```text
fincore/
├── fincore/             Project 1 — customer + operations portal prototype
├── fincore (1)/         Project 2 — identity and core API prototype
├── fincore (2)/         Earlier ledger UI prototype (superseded)
├── fincore-completed/   Canonical ledger + operator console integration target
├── fincore (3)/         Risk and analytics prototype
└── fincoreops/          Payment operations prototype
```

The folders are retained so that earlier assessment work is not silently deleted. The canonical app remains the MySQL/Drizzle ledger system of record. Stacked PRs #2–#5 add customer ownership, REST API, portal session integration and the separate Python risk service. Phase 6 connects Node to FastAPI, persists assessments in MySQL and provides an explicit administrator review workflow; the risk output remains advisory and does not alter transfers. Provider settlement, signed webhooks, refund/dispute workflows and server-side session revocation remain incomplete. See [docs/INTEGRATION_MAP.md](docs/INTEGRATION_MAP.md).

## Run the canonical ledger/operator app

Requirements: Docker Engine + Docker Compose, and a valid set of platform OAuth/runtime credentials for interactive login.

1. Open a terminal in `fincore-completed/`.
2. Copy `.env.example` to `.env` and set unique local MySQL passwords plus the required platform OAuth values.
3. Run:

```bash
docker compose up --build
```

4. Open `http://localhost:3000`. Health endpoint: `http://localhost:3000/api/health`.
5. Swagger UI is at `http://localhost:3000/api/docs/`; the REST API is under `/api/v1` and the tRPC API is under `/api/trpc`.
6. Stop with `docker compose down`. Use `docker compose down -v` only when you intentionally want to delete the local database volume.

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

The canonical ledger initializes four clearly identified demo wallets on first use. Set `DATABASE_URL` to a persistent MySQL database in production; the production ledger refuses to silently fall back to process memory.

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

- The operator dashboard calls ledger tRPC procedures for balances, statements, transfers, holds/reversals and integrity, and also has ledger-derived Risk and Payment Operations views.
- An authenticated administrator REST v1 facade is documented with OpenAPI 3.1, Swagger UI and a Postman collection.
- Ledger and risk administration procedures require an authenticated administrator. Customer wallet ownership and customer-scoped REST endpoints are implemented on the stacked review branches.
- With `DATABASE_URL`, posting, idempotency claims, holds, reversals and outbox rows are committed through MySQL transactions and row locks. Without a database, local non-production runs use the in-memory test/demo adapter.
- The identity prototype has a separate Express API and in-memory store. It is not yet the identity provider for the canonical ledger app.
- The Python risk service is called server-to-server by the canonical Node API; assessments, service failures and human review decisions are persisted. No risk result automatically blocks or approves a transfer.

## Security and data warning

Never put real customer, bank, card, or production credentials into this repository. Use test data only. Do not deploy this prototype to process real funds. See [container release and deployment](docs/DEPLOYMENT.md), [security policy](SECURITY.md) and [release readiness](docs/RELEASE_READINESS.md) before treating any feature as production-ready.
