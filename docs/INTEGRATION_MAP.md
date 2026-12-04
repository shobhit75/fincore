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
- The canonical app includes an opt-in generic outbound dispatcher. The dashboard reports enabled/disabled state, pending/dead-letter counts, attempts and sanitized error codes; a 2xx acknowledgement is not a provider/bank action.
- Production targets are operator-configured HTTPS endpoints. Requests carry a timestamped HMAC-SHA256 signature over timestamp, stable event ID, event type and exact payload. Receivers must verify the signature/timestamp and deduplicate by `X-FinCore-Event-Id`.
- Delivery is at-least-once. MySQL `SKIP LOCKED` claims, random lease tokens, bounded five-request waves, exponential retry, maximum attempts and crash-after-final-lease dead-letter handling protect worker state. Provider adapters, inbound webhook verification and settlement remain separate.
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
- The separate Next.js customer portal is now wired to the canonical customer REST API through an allowlisted same-origin BFF proxy. The customer/operations persona switch and simulated sign-in were removed; the portal uses the canonical HTTP-only session cookie.

## Deliberately not claimed as complete

- Project 1 customer UI is not yet using Project 2 identity plus the canonical ledger API.
- Project 2 identity sessions are not yet shared with the canonical platform OAuth/tRPC service. Project 2's user, role, wallet and audit data remain process-local.
- Customer ownership-based access exists on tRPC and REST, and the Next.js customer portal now consumes the REST contract.
- Risk/Analytics and Payment Operations are not yet reading shared ledger, payment-intent, webhook, settlement, dispute and reconciliation tables.
- There is no real payment-provider adapter, inbound provider-webhook signature verification, settlement worker, refund/dispute processing service or provider reconciliation in the canonical app.
- A production database permission model that prevents direct mutation/deletion of posted ledger entries still needs deployment-specific configuration and verification.

These are release blockers, not cosmetic TODOs.


## Customer portal and persistent session revocation — Phases 4 and 5

- The Next.js customer portal calls the canonical customer endpoints through an allowlisted same-origin BFF; it does not accept browser-supplied customer IDs or bearer tokens in local storage.
- OAuth login now creates a unique JWT `jti` and stores an `auth_sessions` row before setting the HTTP-only session cookie.
- Each non-cron authenticated request checks the exact JWT ID, database user, SHA-256 token hash, unrevoked state and expiry against MySQL. Missing records and database errors fail closed.
- Customer logout revokes the presented session in MySQL before reporting success, then clears the browser cookie. Replaying a copied cookie/bearer token is rejected on the next request.
- Migration `0006_auth_sessions.sql` and ADR 0004 describe the model. Legacy stateless browser JWTs without a persistent `jti` require fresh OAuth login after rollout.
- Cron scheduled-task JWTs retain their separate verification path; they are not stored as customer sessions.
- Phase 6 adds a live customer session inventory, one-session revocation and revoke-other-sessions while retaining the current caller session. The UI exposes only observed issue/expiry timestamps; device fingerprint, IP and location collection are not implemented.
- The existing logout endpoint revokes the current session only. A dedicated account-wide logout operation, administrative session management, cleanup/retention policy and persistence for the separate legacy `fincore (1)` identity prototype remain outstanding.


## Customer session management — Phase 6

- `GET /api/v1/customer/sessions` lists the customer's own active sessions (up to 25) and identifies the exact current session.
- `POST /api/v1/customer/sessions/{sessionId}/revoke` revokes one other session under a `user_id + session_id` predicate. The current session cannot be selected by this operation.
- `POST /api/v1/customer/sessions/revoke-others` bulk-revokes other active sessions while excluding the exact session ID extracted from the verified request JWT.
- Session list responses omit token hashes, raw JWTs, network identifiers and device fingerprints. No device or location labels are inferred from browser assumptions.
- The Next.js security page uses the canonical REST API; mock MFA toggles and fabricated device/location rows are not used for the session inventory.
- Integration tests cover user-scoped listing, one-session revocation, bulk revocation, current-session preservation, expiry and replay denial.


## Runtime health and readiness — Phase 7

- `GET /api/health` remains a liveness probe. It intentionally does not depend on MySQL, so an orchestrator can distinguish a running process from unavailable dependencies.
- `GET /api/ready` performs a live MySQL query, checks the Drizzle migration watermark through migration 0008, and verifies that the outbox and recovery-audit schema can be inspected.
- Readiness returns HTTP 200 only when the database and required schema are available and the outbox query works; it returns HTTP 503 otherwise.
- Outbox state is reported as empty/pending/dead-lettered combinations without exposing payloads. Pending/dead-lettered records do not fail readiness; inability to inspect the outbox does.
- Probe responses are non-cacheable and do not disclose SQL exception details, database identifiers or connection configuration.


## Transactional outbox delivery — Phase 8

- Migration `0007_outbox_delivery.sql` adds attempt count, next retry time, lease expiry/token, a sanitized error code and dead-letter timestamp.
- The generic outbound worker is opt-in and disabled by default. It requires a server-configured endpoint and 32-byte-or-longer signing secret; production requires HTTPS and redirects are not followed.
- Claimed events use `FOR UPDATE SKIP LOCKED` and random lease tokens. Delivery is at-least-once: receivers verify the HMAC signature/timestamp and deduplicate by stable event ID.
- Retries use capped exponential backoff for transient failures. Permanent HTTP failures and exhausted/crashed final attempts become dead letters.
- Operations now exposes enabled/disabled state, pending and dead-letter counts, attempts and sanitized last-error codes. It never claims that a durable outbox event was received by a remote system.
- No real payment-provider adapter, inbound provider-webhook verifier, settlement rail, reconciliation or external refund/dispute workflow is included.


## Audited dead-letter recovery — Phase 9

- The operations UI exposes a requeue action only for rows currently marked `DEAD_LETTER`.
- The tRPC `operations.requeueDeadLetter` mutation is protected by `adminProcedure`. Actor identity is always taken from the authenticated server context; clients cannot supply an actor ID.
- MySQL migration `0008_outbox_recovery_audit.sql` adds an append-only `outbox_delivery_actions` history with event ID, admin user ID, action, reason, prior attempt count, prior sanitized error and timestamp.
- Requeue runs in a transaction with a row lock. It applies only to unpublished dead-lettered events, resets retry/lease fields and attempt count, and preserves the stable event ID for receiver deduplication.
- A repeated request after successful requeue is rejected because the event is no longer dead-lettered. Published events cannot be requeued.
- The readiness migration watermark advances through migration 0008 so the audit schema is present before the app is considered ready.
