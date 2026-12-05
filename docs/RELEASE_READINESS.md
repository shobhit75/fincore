# Release readiness and assurance checklist

Status reflects the consolidated canonical implementation. A checked item means code or an automated control exists and has automated evidence where stated; it does not mean a production deployment or real-money provider integration has been independently certified.

## Containers and configuration
- [x] Canonical app Dockerfile exists.
- [x] MySQL Compose topology and environment template added.
- [x] Migrations run as a one-shot container before app startup.
- [x] Run a disposable MySQL backup/restore drill in CI and compare restored user and ledger transaction counts. Fresh-host restart persistence still requires the target deployment environment.
- [x] Run the application container as a non-root user.
- [x] Add Trivy HIGH/CRITICAL vulnerability scans to canonical app and Python risk-service container CI builds; the tag workflow publishes both versioned images. Immutable promotion still depends on release tagging and GHCR policy.

## Git and CI/CD
- [x] Work on a dedicated integration branch; preserve main.
- [x] CI workflow for typecheck, unit tests, build and migration startup.
- [x] Security-audit workflow.
- [x] k6 public health smoke workflow.
- [ ] Configure branch protection: PR required, CI required, one approval, stale review dismissal, no force pushes, no direct main pushes.
- [ ] Add deployment workflow with staging approval, rollback and immutable image tags.
- [x] Add Dependabot weekly update coverage for canonical Node app, customer portal, legacy identity API, Python risk service and GitHub Actions. Signed release tags remain a repository-owner policy.

## Testing
- [x] Ledger unit tests for balancing, idempotency, holds, reversals and serialized in-memory concurrency.
- [x] Identity API Supertest security suite.
- [x] Identity API Zod upgrade and lockfile refresh; `npm audit --audit-level high` passes. Moderate advisories remain documented by npm audit and are not treated as high/critical release blockers.
- [x] MySQL-backed integration tests for transfer idempotency races, reversal postings, hold lifecycle and Risk/Operations read models.
- [x] Add MySQL integration cases for duplicate callbacks, refund rollback/over-refund, dispute state constraints, reconciliation exceptions, outbox delivery and session revocation; host-level crash/restart testing remains deployment-specific.
- [x] Verify MySQL container restart persistence plus API and worker database-network recovery in the disposable Compose CI stack (FinCore CI run #786, 2026-12-05).
- [x] Run the integrated Playwright customer/recipient/operator browser journey on the current main-based branch (portal CI run [#47574164057](https://github.com/shobhit75/fincore/actions/runs/47574164057) passed). Coverage includes login, beneficiary consent, transfer, statement, operator reversal, role denial and persistent logout revocation.
- [x] Add k6 health smoke harness; load-test authenticated ledger transactions before release.

## Risk and Payment Operations
- [x] Read-only risk assessments are derived from persisted transfer history with an explicit demo rule version and visible telemetry limitations.
- [x] Payment Operations snapshot joins internal transfers, reversals, holds, integrity and outbox metadata.
- [x] Persist advisory risk assessments, failure states and mandatory-note administrator reviews; risk decisions remain advisory and do not gate ledger state.
- [x] Add a sandbox-only provider adapter, timestamped raw-body HMAC webhooks, deduplicated inbox, durable transactional outbox worker, retry/backoff/dead-letter handling, sandbox settlement reconciliation, wallet refund and dispute lifecycle. No external PSP/acquirer or bank rail is connected.

## API documentation
- [x] Canonical tRPC procedures and posting rules documented.
- [x] Existing Project 2 OpenAPI and Postman artifacts retained.
- [x] Publish an authenticated REST v1 facade for the canonical ledger, Risk and Operations read models.
- [x] Add OpenAPI 3.1, Swagger UI and an importable Postman collection/environment for the canonical REST facade.
- [x] Add Supertest coverage for customer REST authentication, role enforcement, server-derived principal IDs and idempotency headers.
- [x] Publish customer wallet, beneficiary and transfer endpoints in OpenAPI 3.1 and Postman.
- [x] Add customer REST tests for identity, idempotency, payment, refund, dispute, notification, webhook and admin operations behavior; OpenAPI paths and Postman collection/environment cover the public REST facade.

## Deployment and incident response
- [x] Incident runbooks for DB outage, duplicate idempotency key, reversal pending, outbox backlog, sandbox webhook replay, refunds/disputes, reconciliation exceptions, session revocation and backup/restore.
- [x] Add `/api/ready` database/migration readiness endpoint and worker/backlog diagnostics.
- [x] Add request correlation IDs, structured request logs, worker heartbeats, encrypted MySQL backup/restore scripts and a disposable CI restore drill. Alert thresholds, remote retention and external monitoring still require deployment configuration.
- [x] Exercise encrypted MySQL backup/restore in a disposable CI database and compare critical row counts; formal RPO/RTO targets and off-site retention remain deployment-specific.
- [ ] Verify least-privilege database grants, TLS, secret rotation and audit retention.

## Functional integration
- [x] Integrate and validate canonical five-role RBAC: MySQL role/assignment/audit migrations, REST + tRPC permission enforcement, staff workspaces, role-administration UI and MySQL-backed grant/revocation tests. Verified by core CI run [#47577433854](https://github.com/shobhit75/fincore/actions/runs/47577433854) and portal/Playwright CI run [#47577433821](https://github.com/shobhit75/fincore/actions/runs/47577433821), both passed on the final RBAC application head.
- [x] Canonical operator UI calls ledger procedures for financial reads and mutations.
- [x] Connect the customer portal to the canonical customer session and wallet REST APIs through its same-origin BFF and ownership checks.
- [x] Canonical customer sessions are bound to MySQL registry rows by owner, JTI and SHA-256 token hash; customer session inventory, single-session revocation and revoke-others preserve the current request session. Administrator operations and dispute actions are audit-persisted. The separate legacy Project 2 prototype still has its own process-memory store and is not the canonical identity provider.
- [x] Add the persistent one-owner-per-wallet schema and migration.
- [x] Add explicit administrator-only wallet ownership provisioning.
- [x] Add authenticated customer tRPC wallet list, balance and statement procedures with owner checks.
- [x] Add per-user beneficiary registry and require destination registration for customer tRPC transfers.
- [x] Add customer-scoped REST v1 routes, OpenAPI contract and Postman examples.
- [x] Connect Project 1 customer frontend to the customer REST API with canonical signed sessions and same-origin BFF.
- [x] Separate customer Express REST middleware from administrator-only ledger REST middleware.
- [x] Reject administrator and cron identities from customer REST and customer tRPC routes.
- [x] Execute and retain GitHub Actions evidence for the Phase 2 MySQL migration, authorization integration tests, typecheck, production build and container build.
- [x] Serialize canonical ledger seed initialization across independent DB clients with a MySQL advisory lock after CI exposed a real multi-worker race.
- [x] Add persistent-session replay, token-hash, ownership-isolation, single-session and revoke-others integration tests, plus customer REST coverage for session inventory and revocation. Real-world recipient verification and ownership recovery workflows are intentionally not simulated as bank-grade identity proof.
- [x] Integrate risk, sandbox webhook, refund, dispute, settlement reconciliation, notifications and outbox lifecycle on shared persisted MySQL data.
- [x] Add sandbox provider adapter, verified inbound webhook, persistent inbox, transactional outbox dispatcher and standalone worker.

## Release gate

The canonical educational application now has persistent customer/operations workflows, a double-entry ledger, sandbox payment lifecycle, signed webhook processing, refund/dispute records, reconciliation exceptions, a durable notification outbox, session revocation, readiness, and an encrypted backup/restore drill. It is **not a production financial service**: real PSP/acquirer and bank integration, merchant settlement credentials, PCI scope, independent security review, off-site backup custody/retention, formal RPO/RTO, deployment monitoring/alerts, and repository branch-protection controls require external configuration and verification. Do not process real money.


## Phase 10 persistent customer session registry

Migration `0009_auth_sessions.sql` adds a persistent session registry without reusing the main branch's existing payment and operations migration numbers. Interactive OAuth login now stores a SHA-256 hash of the exact signed JWT, the owning user, JTI, issue time and expiry before setting the cookie. The API rejects browser sessions absent from this registry. Customers can list their own active sessions, revoke one other session, or revoke all other sessions while preserving the current request session. The registry intentionally does not infer device, IP or location identity.


## Phase 11 signed outbound webhook projection

- [x] Preserve the canonical `outbox_deliveries` customer notification path and add a separate `outbox_webhook_deliveries` projection from the same source event.
- [x] Process both projections in the existing worker; no second dispatcher process or shared queue-state mutation.
- [x] Keep outbound HTTP disabled by default; validate operator target, production HTTPS, signing-secret length, bounded concurrency/timeout and lease-window compatibility.
- [x] Add timestamped HMAC-SHA256 signatures over the stable event ID, event type and exact stored payload; do not follow redirects or persist remote response text.
- [x] Add SKIP LOCKED claim, lease-token guarded success/failure, capped retry backoff, final-attempt crash recovery and permanent-failure dead letter handling.
- [x] Add administrator-only metadata listing and audited dead-letter requeue; requeue state change and operations audit event commit atomically.
- [x] Add configuration/signature/HTTP behavior tests, MySQL claim/retry/stale-lease/crash tests, dual-projection tests and audited recovery coverage.
- [x] Add a test-only loopback HTTP receiver backed by a disposable MySQL idempotency table; integration tests cover HMAC verification, replay-window rejection, tampered bodies, duplicate delivery, conflicting event-ID reuse and retry after receiver HTTP 503.
- [ ] Implement, deploy and independently security-review a real receiver that verifies timestamp/HMAC and durably deduplicates event IDs before enabling any production endpoint. The test fixture is not a production receiver.
