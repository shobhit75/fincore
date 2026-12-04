# FinCore integration map

## Module inventory

| Assessment area | Repository location | Current role | Integration state |
|---|---|---|---|
| Customer and operations portal | `fincore/` | Customer journeys, dashboard, mock API contracts | Prototype; not wired to canonical ledger |
| Identity and core API | `fincore (1)/` | Registration, sessions, MFA, CSRF, RBAC, ownership, audit | Separate Express prototype with process-memory store |
| Ledger and transfer engine | `fincore-completed/` | Double-entry posting, balances, holds, reversals, statements, idempotency, outbox | Canonical integration target; tRPC API and MySQL persistence path |
| Earlier ledger UI | `fincore (2)/` | Earlier operator dashboard | Superseded by `fincore-completed/` |
| Risk and analytics | `fincore (3)/` | Risk scoring, alerts, reconciliation and reporting UI concepts | Prototype; synthetic fixtures, no shared persistent read model |
| Payment operations | `fincoreops/` | Payments, webhook, refunds, disputes, workers and reconciliation console | Prototype; local/synthetic state, no provider integration |

## Target runtime boundaries

```mermaid
flowchart LR
  Customer[Customer Portal] --> Identity[Identity / Session API]
  Operator[Operations Console] --> Identity
  Identity --> AuthZ[User / Role / Ownership checks]
  AuthZ --> API[Ledger API]
  API --> DB[(MySQL)]
  API --> Outbox[Transactional Outbox]
  Outbox --> Workers[Payment / Notification / Settlement workers]
  Workers --> Providers[Payment providers / bank rails]
  DB --> Risk[Risk & Reconciliation read models]
  Risk --> Operator
  API --> Audit[Append-only audit trail]
```

## What is connected on this branch

1. The canonical dashboard uses the canonical tRPC API for balance, transfer, statement and transfer-state actions rather than treating local React state as the financial source of truth.
2. Operator procedures use `adminProcedure`; customer wallet procedures use a customer-only procedure that rejects admin and cron identities. All principal IDs are supplied by verified server context.
3. The SQL ledger service commits the ledger transaction, debit/credit entries, transfer, idempotency response and outbox event in the same SQL transaction.
4. MySQL row locks are acquired in ascending ledger-account ID order for two-wallet operations. The process-local in-memory adapter is retained for non-production tests only.
5. MySQL migrations and the first CI/container scaffolding are registered under `fincore-completed/`.
6. Migration `0004_wallet_ownership.sql` and the Drizzle `walletOwners` model provide a persistent, one-owner-per-wallet relation. No demo wallet is auto-assigned.
7. Customer tRPC procedures now list only the authenticated user's wallets and enforce source-wallet ownership for balance, statement and transfer operations. Ownership failures return a non-enumerating not-found result.
8. Administrator-only `administration.walletOwnership.assign` provisions explicit wallet ownership; competing assignments serialize on the wallet account row and cannot silently transfer ownership.
9. Migration `0005_wallet_beneficiaries.sql` adds a per-user internal recipient registry. Customer transfers are rejected unless the destination was registered as a beneficiary by that same user.

## Risk and Payment Operations now surfaced in the canonical app

- The Risk page queries `risk.assessments` and calculates explainable, read-only heuristic scores from persisted transfer history; it does not mutate the ledger or automatically block transfers.
- The Payment Operations page queries `operations.snapshot` and shows internal transfer records, reversal states, active holds, ledger integrity and transactional outbox events.
- The dashboard distinguishes an event written to the transactional outbox from actual webhook delivery. There is no dispatcher/provider adapter yet.
- The old `fincore (3)` and `fincoreops` screens are preserved as design/prototype sources; their synthetic fixtures are not presented as live operational facts.

## Ownership foundation added in Phase 1

- The new `wallet_owners` table references canonical users and ledger accounts, enforces one owner per wallet, and indexes ownership lookups.
- The migration intentionally leaves existing demo wallets unowned. Ownership must be established by an explicit, authenticated provisioning workflow.
- This is only the persistence foundation. Customer access is provided by separately authorized customer procedures/routes; operator/admin route guards remain intact.
- See [ADR 0001](decisions/0001-wallet-ownership.md) for the security rules and rollout gate.

## Customer authorization added in Phase 2

- The canonical tRPC API exposes `wallet.list`, `wallet.balance`, `wallet.statement`, `wallet.beneficiaries`, `wallet.addBeneficiary` and `wallet.transfer` to authenticated customers.
- User IDs come from the verified session context. A caller cannot choose the owner ID in request input.
- Balance and statement queries require a persistent owner mapping. Transfers require both source-wallet ownership and an explicit beneficiary record for the destination, with financial writes remaining in the SQL transaction.
- Beneficiary and ownership provisioning fail closed when `DATABASE_URL` is unavailable; customer routes do not fall back to the volatile demo ledger.
- MySQL integration tests for competing ownership assignments, cross-user denial, beneficiary registration, customer transfer, compensating reversal and ledger balance pass in GitHub Actions on PR #2.

## Customer REST API — Phase 3

- Express routes are mounted at `/api/v1/customer` before the separate administrator-only ledger REST router.
- Endpoints: wallet list, owner-checked balance and statement, beneficiary list/create, and customer transfer.
- Customer ID, principal ID and wallet owner ID are never accepted from request bodies; they are derived from the database-backed signed session.
- Customer transfers require a caller-owned source wallet, a per-user registered destination beneficiary, and an `Idempotency-Key` header.
- Route tests cover anonymous, admin and cron denial; server-derived customer identity; ignored client-supplied principal fields; and beneficiary/idempotency boundaries.
- OpenAPI 3.1 and Postman artifacts now include customer routes.
- At the Phase 3 checkpoint, the separate Next.js portal was still mock-data-driven. Phase 4 below supersedes that checkpoint for the customer workflows now connected through a same-origin BFF and canonical session.

## Customer portal integration — Phase 4

- Draft PR #4 adds a Next.js same-origin, allowlisted API proxy to the canonical Express customer REST API and OAuth callback.
- The portal reuses the canonical OAuth state/nonce flow and HTTP-only session cookie. Customer identity is loaded from `GET /api/v1/customer/me`; client-side Customer/Operations persona switching is removed.
- Dashboard wallets, wallet list/detail, balances, statement lines, beneficiary list/create, transfer history and transfer creation use the customer REST API.
- Customer transfer history and create responses are privacy-limited; they do not expose counterparty wallet IDs, ledger transaction IDs or internal idempotency metadata.
- The transfer form uses a decimal-string amount and keeps the same idempotency key after uncertain responses.
- Disputes, profile/security and staff operations remain prototype surfaces. Cookie clearing on logout does not revoke a copied stateless JWT; server-side session revocation remains open.
- PR #4 is stacked on PR #3; merge order is PR #2, then #3, then #4.

## Python Decimal and risk analytics — Phase 5

- `services/risk/` contains a separate FastAPI service with strict decimal-string validation, INR scale checks, bounded synthetic activity counters, internal bearer-token authentication and health/readiness probes.
- The deterministic ruleset returns a capped 0–100 score, reason codes and an advisory `APPROVE`, `REVIEW` or `DECLINE` recommendation. It does not mutate the ledger or automatically block transfers.
- Docker Compose runs the risk service on the private FinCore network; port 8000 is not published to the host. The server-to-server credential is supplied through `RISK_SERVICE_API_KEY`.
- Risk unit/API tests and container build run in a separate GitHub Actions workflow. The Node application has not yet been wired to consume and persist risk results; that is a subsequent integration step.

## Deliberately not claimed as complete

- Project 1 dashboard, wallets, balances, statements, beneficiaries and transfers now use the canonical customer session/API; disputes, profile/security and operations screens remain prototypes.
- Project 2 identity sessions are not yet shared with the canonical platform OAuth/tRPC service. Project 2's user, role, wallet and audit data remain process-local.
- Customer ownership-based access exists on tRPC and REST. Project 1 wiring is complete for its core wallet/transfer screens; the remaining prototype screens and staff workflows still need their own authenticated APIs.
- Risk/Analytics and Payment Operations are not yet reading shared ledger, payment-intent, webhook, settlement, dispute and reconciliation tables.
- There is no real payment-provider adapter, webhook signature verification flow, settlement worker, refund/dispute processing service or outbox dispatcher in the canonical app.
- A production database permission model that prevents direct mutation/deletion of posted ledger entries still needs deployment-specific configuration and verification.

These are release blockers, not cosmetic TODOs.
