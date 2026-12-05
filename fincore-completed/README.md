# FinCore — canonical ledger and payment-operations application

This directory contains the canonical MySQL-backed financial application: the React operator console, Express REST API, tRPC procedures, Drizzle data model, ledger engine, migrations and outbox worker. The customer-facing Next.js portal is in the repository's fincore/ directory; the private Python FastAPI risk service is in services/risk/.

## Runtime services

| Service | Responsibility | Data boundary |
|---|---|---|
| app | Operator console, REST v1, tRPC and customer APIs | MySQL-backed session, wallet and ledger services |
| db | MySQL 8.4/InnoDB | Financial source of truth and durable outbox |
| migrate | One-shot schema migration and audit-trigger installation | Separate privileged migration identity |
| worker | Transactional outbox, notifications and optional signed webhook delivery | Separate runtime DB identity; bounded retries and dead letters |
| risk | Private FastAPI/Pydantic risk assessment | Server-to-server bearer token; no ledger write access |

The canonical store is **MySQL**, not PostgreSQL. The durable queue is a **MySQL transactional outbox and worker**, not Redis/BullMQ. These are deliberate substitutions described in [the integration map](../docs/INTEGRATION_MAP.md) and [delivery status](TODO.md); they should be treated as such when comparing the implementation to the original rubric.

## Local setup

Requirements: Docker Engine and Docker Compose. Interactive login also requires the configured platform OAuth/runtime values.

1. Copy .env.example to .env and generate fresh local-only values for database passwords, session signing, risk-service authentication and sandbox webhook signing.
2. Start from this directory:

```bash
docker compose up --build
```

3. Open http://localhost:3000. Liveness is /api/health; database/migration/worker readiness is /api/ready.
4. Swagger UI is /api/docs/; REST v1 is under /api/v1; tRPC is under /api/trpc.
5. The separate worker consumes the durable outbox. Use docker compose ps and docker compose logs app worker risk migrate to inspect service state.
6. Stop with docker compose down. Use docker compose down -v only when intentionally deleting the local database volume.

For local Node development:

```bash
corepack enable
pnpm install --frozen-lockfile
docker compose up -d db
pnpm db:migrate
pnpm check
pnpm test
pnpm build
pnpm dev
```

Run the separate worker with pnpm worker. Do not point development, test or browser-E2E commands at a production database.

## Financial and security invariants

- Money is represented with decimal-safe values; posted ledger transactions must balance.
- Ledger writes, idempotency records and outbox events use database transactions. Writes are not blindly retried after ambiguous connection loss.
- Reversals and refunds create compensating postings; posted history is not rewritten.
- Customer IDs and ownership are derived from verified server-side sessions. Wallet reads and transfers enforce persistent owner and beneficiary-consent checks.
- The runtime application/worker DB identity is separate from the privileged migration identity; migrations install immutable wallet-ownership audit triggers and restrict runtime grants.
- Sandbox callbacks use timestamped raw-body HMAC-SHA256 verification and event deduplication. No real payment provider is connected.
- Risk assessments are deterministic educational heuristics and advisory only; administrators record any explicit review decision.
- Customer sessions are persisted by owner, JTI and SHA-256 token hash; revoked, expired, foreign or unregistered tokens fail closed.

## Assurance and operations

Run pnpm check, pnpm test and pnpm build before local review. The repository CI additionally performs MySQL-backed integration tests, full Compose startup, readiness/worker checks, MySQL restart and network-partition recovery, image vulnerability scanning, and encrypted backup/restore verification. The customer/recipient/operator Playwright journey lives in fincore/e2e/ and is run by .github/workflows/customer-portal-e2e.yml.

Operational procedures are in [the database outage runbook](../docs/runbooks/database-outage.md), [incident drills](../docs/INCIDENT_DRILLS.md), and [deployment guide](../docs/DEPLOYMENT.md). The application is an educational simulation, not a production financial service. Do not process real funds.
