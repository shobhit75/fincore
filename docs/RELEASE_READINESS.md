# Release readiness and assurance checklist

Status refers to source inspected on the integration branch. A checked item means code or an automated control exists; it does not mean a production deployment has been independently certified.

## Containers and configuration
- [x] Canonical app Dockerfile exists.
- [x] MySQL Compose topology and environment template added.
- [x] Migrations run as a one-shot container before app startup.
- [ ] Verify clean install and restart persistence on a fresh Docker host.
- [x] Run the application container as a non-root user.
- [ ] Add container image scanning and immutable image promotion.

## Git and CI/CD
- [x] Work on a dedicated integration branch; preserve main.
- [x] CI workflow for typecheck, unit tests, build and migration startup.
- [x] Security-audit workflow.
- [x] k6 public health smoke workflow.
- [ ] Configure branch protection: PR required, CI required, one approval, stale review dismissal, no force pushes, no direct main pushes.
- [ ] Add deployment workflow with staging approval, rollback and immutable image tags.
- [ ] Add dependency update automation and signed release tags.

## Testing
- [x] Ledger unit tests for balancing, idempotency, holds, reversals and serialized in-memory concurrency.
- [x] Identity API Supertest security suite.
- [x] Identity API Zod upgrade and lockfile refresh; `npm audit --audit-level high` passes. Moderate advisories remain documented by npm audit and are not treated as high/critical release blockers.
- [x] MySQL-backed integration tests for transfer idempotency races, reversal postings, hold lifecycle, Risk/Operations read models and concurrent customer debits (two INR 15 transfers against INR 20: one succeeds, one fails `INSUFFICIENT_FUNDS`, postings stay balanced; PR #40 CI run [47393489714](https://github.com/shobhit75/fincore/actions/runs/47393489714) passed).
- [x] Add a MySQL insufficient-funds rollback regression that verifies unchanged balances/history and reuse of the same idempotency key after the rejected transaction (CI [47395227698](https://github.com/shobhit75/fincore/actions/runs/47395227698) passed).
- [x] Add process-restart persistence proof and database/network fault-injection cases beyond domain-level rejection tests (MySQL restart, interrupted InnoDB transaction rollback, app process restart, liveness/readiness outage and recovery; CI [47402373782](https://github.com/shobhit75/fincore/actions/runs/47402373782) passed).
- [ ] Add Playwright end-to-end tests for login, new transfer, statement view and operator review.
- [x] Add k6 health smoke harness; load-test authenticated ledger transactions before release.

## Risk and Payment Operations
- [x] Read-only risk assessments are derived from persisted transfer history with an explicit demo rule version and visible telemetry limitations.
- [x] Payment Operations snapshot joins internal transfers, reversals, holds, integrity and outbox metadata.
- [ ] Persist risk assessment decisions/alerts with human-review workflow before any operational action.
- [x] Add opt-in generic signed transactional outbox delivery with leases, bounded concurrency, exponential retry and dead-letter handling.
- [x] Add administrator-only dead-letter recovery with immutable action audit, transaction locking, mandatory reason and stable event ID preservation.
- [ ] Add payment-provider adapters and inbound provider-webhook verification, settlement reconciliation and external refund/dispute lifecycle.

## API documentation
- [x] Canonical tRPC procedures and posting rules documented.
- [x] Existing Project 2 OpenAPI and Postman artifacts retained.
- [x] Publish an authenticated REST v1 facade for the canonical ledger, Risk and Operations read models.
- [x] Add OpenAPI 3.1, Swagger UI and an importable Postman collection/environment for the canonical REST facade.
- [x] Add Supertest coverage for customer REST authentication, role enforcement, server-derived principal IDs and idempotency headers.
- [x] Publish customer wallet, beneficiary and transfer endpoints in OpenAPI 3.1 and Postman.
- [x] Add customer REST/OpenAPI contract coverage for all 20 route operations, auth responses, path parameters, idempotency header and key request schemas; Supertest tests assert server-derived identity and response shapes (CI [47395227698](https://github.com/shobhit75/fincore/actions/runs/47395227698) passed).

## Deployment and incident response
- [x] Incident runbooks for DB outage, duplicate idempotency key, reversal pending and outbox backlog.
- [x] Add live `/api/ready` endpoint with a MySQL query, required migration watermark and outbox delivery/dead-letter observability; retain `/api/health` as dependency-independent liveness.
- [ ] Add metrics/tracing/log correlation, alert thresholds, backups and restore drills.
- [ ] Test RPO/RTO and database restore from an encrypted backup.
- [ ] Verify least-privilege database grants, TLS, secret rotation and audit retention.

## Functional integration
- [x] Canonical operator UI calls ledger procedures for financial reads and mutations.
- [x] Connect the Next.js customer portal to the canonical customer REST API through the allowlisted same-origin BFF and wallet ownership checks.
- [ ] Move Project 2 identities, sessions, roles and audit trail to persistent storage.
- [x] Add the persistent one-owner-per-wallet schema and migration.
- [x] Add explicit administrator-only wallet ownership provisioning.
- [x] Install append-only ownership audit triggers through a privileged one-shot migration identity; keep the running application on restricted database credentials.
- [x] Add authenticated customer tRPC wallet list, balance and statement procedures with owner checks.
- [x] Add per-user beneficiary registry and require destination registration for customer transfers.
- [x] Require authenticated approval from the destination wallet's current owner before a beneficiary can be used; persist pending/active/rejected state and bind approval to the current owner.
- [x] Complete CI, REST contract, portal and MySQL integration verification for recipient-approved beneficiary consent (PR #41; combined post-merge integration CI [47394088964](https://github.com/shobhit75/fincore/actions/runs/47394088964) passed).
- [x] Add customer-scoped REST v1 routes, OpenAPI contract and Postman examples.
- [x] Persist canonical API sessions, enforce revocation/expiry on authenticated requests, and revoke the current session on customer logout.
- [x] Connect the customer frontend to the customer REST API using the canonical signed-session flow and same-origin BFF topology.
- [x] Separate customer Express REST middleware from administrator-only ledger REST middleware.
- [x] Reject administrator and cron identities from customer REST and customer tRPC routes.
- [x] Execute and retain GitHub Actions evidence for the Phase 2 MySQL migration, authorization integration tests, typecheck, production build and container build.
- [x] Serialize canonical ledger seed initialization across independent DB clients with a MySQL advisory lock after CI exposed a real multi-worker race.
- [x] Persist canonical OAuth sessions in MySQL and reject revoked, expired, mismatched and legacy stateless browser JWTs.
- [x] Add MySQL-backed replay-after-logout and expired-session integration coverage.
- [x] Add owner-scoped active-session inventory, individual other-session revocation and revoke-other-sessions while preserving the current session.
- [x] Connect the customer security screen to the canonical active-session API; do not imply device/IP/location identification without collected telemetry.
- [x] Complete CI verification for wallet release/recovery, maker-checker approval, recipient confirmation, ABA snapshot protection, consent invalidation, immutable audit triggers and runtime least-privilege grants (PR #42; combined post-merge integration CI [47394088964](https://github.com/shobhit75/fincore/actions/runs/47394088964) passed).
- [ ] Add independent identity evidence capture, customer notifications, recovery rate limits and enhanced recovery monitoring.
- [x] Add MySQL-backed concurrent customer debit regression coverage and current locking balance reads (PR #40; PR CI [47393489714](https://github.com/shobhit75/fincore/actions/runs/47393489714) and combined post-merge integration CI [47394088964](https://github.com/shobhit75/fincore/actions/runs/47394088964) passed).
- [ ] Complete external-recipient verification and beneficiary removal/change audit.
- [ ] Integrate risk, webhook, refund, dispute, settlement and reconciliation modules on shared persisted data.
- [ ] Add payment-provider adapters, verified inbound provider webhooks, settlement/reconciliation, and external refund/dispute lifecycle.

## Release gate

FinCore remains an educational prototype until every uncompleted item affecting authorization, durable financial state, provider settlement, observability, recovery and data protection is closed and independently tested. Do not process real money.


## Phase 5 session-revocation notes

The canonical OAuth/API session lifecycle now has a persistent MySQL registry and current-session logout revocation. This does not complete the separate legacy identity project's persistence, account-wide logout, device/session management, secret rotation, or operational retention policy. Keep the release gate closed until all other financial, security, recovery and deployment controls are independently verified.


## Phase 6 session-management notes

The canonical customer portal now provides an active-session inventory, single other-session revocation and a revoke-other-sessions action that preserves the current request session. These features are backed by MySQL and tested through the persistent-session integration suite. Device fingerprints, location/IP telemetry, account-wide administrative revocation and the separate legacy identity project's session persistence remain open. This does not close the overall production release gate.


## Phase 7 runtime readiness notes

The canonical API has separate liveness and readiness probes. Readiness confirms a live MySQL query, migration history through migration 0008 and visibility into pending/dead-lettered outbox states. The public probe does not expose payloads or counts.


## Phase 8 transactional outbox delivery notes

The generic outbound dispatcher is implemented behind an explicit opt-in flag and remains disabled until a trusted HTTPS receiver and signing secret are configured. Receivers must verify the timestamped HMAC-SHA256 signature and deduplicate by stable event ID because delivery is at-least-once. Migration 0007 persists leases, attempts, retry scheduling and dead-letter state. Provider rails, inbound provider-webhook verification, settlement, reconciliation, refunds and disputes remain release blockers.


## Phase 9 dead-letter recovery notes

Administrators can requeue one unpublished dead-letter event after providing a recovery reason. The actor and prior delivery state are recorded in the append-only `outbox_delivery_actions` table within the same transaction as the requeue. The stable event ID is preserved for receiver deduplication. This does not retry published events or bypass receiver signature/idempotency requirements.


## Phase 10 customer debit concurrency assurance

The customer transfer balance check now performs current locking reads of ledger postings and active holds after the source and destination wallet rows have been locked. This prevents a transfer that waited behind a competing debit from evaluating an earlier InnoDB REPEATABLE READ snapshot. The MySQL integration test creates isolated customer and recipient identities, provisions both wallets through the administrator workflow, obtains recipient approval for the destination beneficiary, and submits two simultaneous INR 15 transfers against INR 20 available. It asserts one success, one `INSUFFICIENT_FUNDS` rejection, INR 5 remaining at source, INR 15 credited at destination and balanced postings. Ownership audit events and their referenced wallet/user fixtures are retained because the audit log is append-only. PR #40 was merged into the integration branch; combined post-merge CI run [47394088964](https://github.com/shobhit75/fincore/actions/runs/47394088964) passed.


## Phase 11 customer REST contract and rollback verification

The OpenAPI test suite now enumerates all 20 customer REST HTTP operations and checks the documented success/authentication/authorization responses, path parameters, transfer `Idempotency-Key` header and request-body schemas for beneficiary creation, transfer, recovery decline and wallet release. The existing Supertest suite covers response envelopes, authentication-derived customer identity, ignored client-supplied identity fields, and validation failures. A MySQL persistence regression forces an insufficient-funds transfer rejection, confirms no balance or transfer-history change, then reuses the same idempotency key with a corrected amount and reverses the resulting transfer to restore both wallet balances. FinCore CI run [47395227698](https://github.com/shobhit75/fincore/actions/runs/47395227698) and dependency security audit [47395227939](https://github.com/shobhit75/fincore/actions/runs/47395227939) passed on commit `f5317a04249732ca0fb01ec51cda0a2857a2745a`. Process-restart persistence and database/network fault injection remain open.


## Phase 11 database restart and failure-recovery assurance

The CI reliability harness uses the existing MySQL-backed job database and the restricted runtime account. It writes a uniquely named committed customer row, opens a second transaction and leaves a second row uncommitted, then restarts the MySQL service container. The harness verifies the committed row survives, the uncommitted row is rolled back, and the pre-restart connection is no longer usable. It also exercises the live application process across a MySQL outage and an application-process restart: `/api/health` remains available, `/api/ready` returns 503 while MySQL is unavailable, and readiness recovers after MySQL restarts. The test rows are removed during cleanup.

The database retry policy is covered separately: only explicit `SELECT` and `SHOW` reads are eligible for one retry after selected connection-loss errors. Writes and ambiguous statements are not replayed because the client cannot know whether a lost acknowledgement followed a committed write.

This closes the process/container restart and transaction-interruption test item, but it does not replace a clean install on a fresh Docker host, persistent-volume failure testing, encrypted backup/restore drills, measured RPO/RTO, or production deployment validation. The overall release gate remains closed.
