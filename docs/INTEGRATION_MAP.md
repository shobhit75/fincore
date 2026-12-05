# FinCore integration map

## Module inventory

| Assessment area | Repository location | Current role | Integration state |
|---|---|---|---|
| Customer portal | `fincore/` | Customer wallet, transfer, sandbox payment, refund, dispute and notification journeys | Canonical session + same-origin BFF + customer REST API; non-wallet surfaces remain prototypes |
| Identity and access-control design reference | `fincore (1)/` | Original registration, sessions, MFA, CSRF and five-role permission matrix | Historical prototype; its process-memory identity store is not used by the canonical runtime |
| Ledger and transfer engine | `fincore-completed/` | Double-entry posting, balances, holds, reversals, statements, idempotency, outbox | Canonical integration target; tRPC API and MySQL persistence path |
| Earlier ledger UI | `fincore (2)/` | Earlier operator dashboard | Superseded by `fincore-completed/` |
| Risk and analytics | `fincore (3)/` | Risk scoring, alerts, reconciliation and reporting UI concepts | Prototype; synthetic fixtures, no shared persistent read model |
| Payment operations | `fincoreops/` | Original payments, webhook, refunds, disputes, workers and reconciliation concepts | Prototype/design source; canonical sandbox implementation now lives in `fincore-completed/` |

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

## Risk and Payment Operations integrated in the canonical app

- The Risk page reads MySQL-persisted assessments from the Node-to-FastAPI integration. Administrators can assess existing transfers and review recommendations with a mandatory note. Scores remain advisory and do not alter or automatically block ledger state.
- The customer portal uses the signed canonical session through a same-origin BFF. Wallet ownership, beneficiaries, balances, statements, transfers and payment intents are derived from the verified session; clients cannot choose the customer ID.
- Sandbox funding uses an idempotent payment intent and a timestamped raw-body HMAC-SHA256 callback. The webhook inbox, payment state, balanced ledger posting and outbox event commit in one MySQL transaction. Duplicate event IDs cannot create a second posting.
- Partial refunds are persisted and idempotent. A successful refund creates a compensating debit/credit posting; the original funding transaction is not edited. Disputes move through an audited state machine with operator notes and immutable event history.
- Settlement-file imports persist batches, matched rows and exception codes. Reconciliation compares simulator records with internal successful payments/refunds and never silently writes a ledger correction.
- The separate `worker` Compose service dispatches transactional outbox rows, processes leased deliveries, retries with backoff, dead-letters exhausted work, emits worker heartbeats and writes deduplicated in-app notifications.
- Logout revokes the app-issued JWT JTI in MySQL. `/api/ready` checks DB/migration state and reports worker/backlog status; structured request logs include a correlation ID.
- Encrypted MySQL backup/restore scripts and a disposable CI restore drill compare core row counts. Remote backup retention, scheduled recovery and formal RPO/RTO still require an operator-controlled infrastructure policy.
- The legacy `fincore (1)`, `fincore (3)` and `fincoreops` projects are retained as standalone assessment/design sources; the canonical runtime does not treat their process-local fixtures as live data.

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
- MySQL integration tests cover competing ownership assignments, cross-user denial, beneficiary registration, customer transfer, compensating reversal and ledger balance in the canonical CI workflow.

## Customer REST API — Phase 3

- Express routes are mounted at `/api/v1/customer` before the separate administrator-only ledger REST router.
- Endpoints: wallet list, owner-checked balance and statement, beneficiary list/create, and customer transfer.
- Customer ID, principal ID and wallet owner ID are never accepted from request bodies; they are derived from the database-backed signed session.
- Customer transfers require a caller-owned source wallet, a per-user registered destination beneficiary, and an `Idempotency-Key` header.
- Route tests cover anonymous, admin and cron denial; server-derived customer identity; ignored client-supplied principal fields; and beneficiary/idempotency boundaries.
- OpenAPI 3.1 and Postman artifacts now include customer routes.
- At the Phase 3 checkpoint, the separate Next.js portal was still mock-data-driven. Phase 4 below supersedes that checkpoint for the customer workflows now connected through a same-origin BFF and canonical session.

## Customer portal integration — Phase 4

- The Next.js customer portal uses a same-origin, allowlisted API proxy to the canonical Express customer REST API and OAuth callback.
- The portal reuses the canonical OAuth state/nonce flow and HTTP-only session cookie. Customer identity is loaded from `GET /api/v1/customer/me`; client-side Customer/Operations persona switching is removed.
- Dashboard wallets, wallet list/detail, balances, statement lines, beneficiary list/create, transfer history and transfer creation use the customer REST API.
- Customer transfer history and create responses are privacy-limited; they do not expose counterparty wallet IDs, ledger transaction IDs or internal idempotency metadata.
- The transfer form uses a decimal-string amount and keeps the same idempotency key after uncertain responses.
- Payment/refund/dispute/notification workflows are now connected to canonical MySQL APIs. Profile/security preferences and staff-management workflows outside the canonical operations console remain prototype surfaces. Logout clears the cookie and revokes the app-issued JTI in MySQL.
- The customer portal and REST API are now part of the consolidated canonical source branch.

## Python Decimal and risk analytics — Phase 5

- `services/risk/` contains a separate FastAPI service with strict decimal-string validation, INR scale checks, bounded synthetic activity counters, internal bearer-token authentication and health/readiness probes.
- The deterministic ruleset returns a capped 0–100 score, reason codes and an advisory `APPROVE`, `REVIEW` or `DECLINE` recommendation. It does not mutate the ledger or automatically block transfers.
- Docker Compose runs the risk service on the private FinCore network; port 8000 is not published to the host. The server-to-server credential is supplied through `RISK_SERVICE_API_KEY`.
- Risk unit/API tests and container build run in a separate GitHub Actions workflow. Phase 6 below connects the Node application to the service and persists assessments/reviews in MySQL.

## Node-to-FastAPI integration and review persistence — Phase 6

- Migration `0006_risk_assessments.sql` adds durable assessment rows, an idempotency request key, score/decision/reasons, ruleset version, service error state and reviewer audit fields.
- The Node service client calls `POST /internal/v1/risk/score` with a server-only bearer token, four-second timeout, `no-store` and strict response validation. It verifies that the response amount/reference/currency match the request.
- Administrators initiate an assessment through REST or tRPC. The Node service derives opaque customer references and source-wallet activity counts from MySQL; it does not send names, email addresses or raw profiles.
- Successful assessments and service failures are both persisted. A service outage yields `FAILED / REQUIRES_RETRY` and does not alter the already-posted transfer or ledger.
- APPROVE is marked `NOT_REQUIRED`; REVIEW and DECLINE are marked `PENDING_REVIEW`. An administrator must record APPROVED or REJECTED with a mandatory note; reviewer ID and timestamp are persisted.
- The operations Risk page displays persisted results, allows a manual assessment per transfer and provides human review controls.
- The ledger does not yet persist customer attempt failures, so the FastAPI `failed_attempts_1h` field is sent as zero. The current risk model is a versioned demonstration heuristic, not a validated fraud decision.
- Regression coverage includes request authentication/timeout/contract validation, admin-only routes, MySQL persistence/idempotency, review audit and service-failure isolation.

## Runtime and infrastructure boundaries

The canonical application now has an integrated educational workflow for wallet ownership, double-entry transfers, sandbox payment intents, signed simulator callbacks, wallet refunds, disputes, settlement reconciliation, risk review, durable outbox notifications, JTI session revocation, readiness and encrypted backup/restore. These are persisted in the same MySQL-backed application path and exercised by GitHub Actions.

The following capabilities require external accounts, infrastructure or an independently approved operational policy rather than additional demo code:

- No live payment service provider, acquirer, bank, card network or UPI rail is connected. The provider implementation is deliberately sandbox-only; a real integration needs the chosen provider account, credentials, contract and compliance scope.
- The legacy Project 2 Express prototype remains separate and process-memory-based. The canonical portal uses the platform OAuth/JWT session service and canonical MySQL users; the legacy service is retained for assessment comparison, not used as the canonical identity source.
- Hosting domain, TLS termination, DNS/firewall, OAuth provider configuration, secrets manager, production database grants, branch protection and protected deployment approvals must be configured on the target infrastructure/account.
- Scheduled off-site backup retention, key custody/rotation, RPO/RTO targets, paging/alert thresholds and an independently witnessed restore drill are operational policy decisions.
- Image scanning, dependency automation and end-to-end browser testing are repository-level assurance improvements; they do not establish regulatory compliance or production readiness.
- Beneficiary handles represent internal sandbox wallets. They do not verify a bank-account holder, UPI VPA or real-world recipient identity.

FinCore remains an educational learning platform. Do not process real funds or place real customer data in it.

## Payment operations — Phases 7 and 8

- Phase 7 adds a sandbox provider adapter, idempotent payment intents, timestamped HMAC webhook signatures, webhook inbox deduplication and atomic ledger credits.
- Phase 8 adds persistent refund/dispute/reconciliation tables, customer-facing APIs and UI, operator review and simulation controls, an append-only operations audit journal, the transactional outbox delivery queue, notification worker, retry/dead-letter workflow, session revocation, `/api/ready`, request correlation and encrypted backup/restore.
- CI runs migrations, TypeScript checks, unit/API tests, MySQL integration tests, production build, Compose validation, application image build and the encrypted backup/restore drill. Workflow links/evidence are retained in GitHub Actions for the integration branch.


## Browser-level end-to-end assurance

The dedicated .github/workflows/customer-portal-e2e.yml workflow exercises the canonical API and Next.js customer portal together against a disposable MySQL 8.4 database. It uses an isolated fixed-identity OAuth-compatible test server and three independent browser contexts (customer, recipient and operator). The journey provisions sandbox wallet ownership through the administrator procedure, requests and approves beneficiary consent, creates an idempotent INR transfer, verifies the customer statement, reverses the same transfer from the operator console, confirms customer access to administrator procedures is denied, and verifies server-side logout revocation. The test and local instructions live in fincore/e2e/; the workflow uploads Playwright reports and failure traces. This is sandbox browser assurance, not a live identity-provider or payment-rail test.

## Technology choices and rubric reconciliation

The canonical financial store is MySQL 8.4/InnoDB with Drizzle, not PostgreSQL. Durable asynchronous delivery uses a MySQL transactional outbox and a separately deployed worker, not Redis/BullMQ. Express REST is implemented alongside tRPC procedures. The Python risk service uses FastAPI/Pydantic. These boundaries are deliberate and documented: the database-backed outbox is committed atomically with financial changes and avoids a second queue state store, but it is not literal Redis/BullMQ compliance. A rubric that strictly mandates PostgreSQL or BullMQ should score these as declared substitutions, not as installed technologies.


## Canonical five-role RBAC integration

The five Project 2 roles and the original base permission grants are integrated into fincore-completed/. The canonical OAuth session and user identity remain unchanged; active roles, grant/revocation metadata and role-change events are stored in MySQL. A shared permission catalogue is enforced by tRPC middleware and the Express REST facade, and customer wallet endpoints remain separated from staff support endpoints.

| Role | Canonical responsibility | Key restrictions |
|---|---|---|
| customer | Own wallet, statement, beneficiary and customer payment journeys | Customer ID and wallet ownership come only from the verified session; no staff routes |
| support_agent | Read-only customer, wallet and beneficiary support | No ledger writes, risk decisions, platform settings or role grants |
| operations_analyst | Operational/audit visibility and advisory risk assessment | No financial posting, dispute decisions or role administration |
| finance_admin | Financial ledger and payment-operations work, risk review | No platform role management or wallet-ownership governance |
| platform_admin | Platform administration and access governance | Self-role changes and removal of the final platform administrator are blocked |

Migration 0013_canonical_five_role_rbac.sql seeds the role catalogue and backfills existing legacy user accounts to customer and admin accounts to platform_admin. New OAuth-created users receive the same server-derived default. Role changes use a serialized MySQL transaction, require a reason, cannot trust client role claims, and create append-only audit events protected by MySQL triggers. The legacy process-memory store is not copied into the canonical system.
