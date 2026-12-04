# FinCore assessment completion plan

**Branch:** `work/fincore-assessment-completion`  
**Baseline:** `integration/fincore-full-stack-assurance`  
**Purpose:** turn the Project 02 handbook into a traceable, evidence-led implementation programme.

FinCore is an educational financial-systems simulation. It must not process real funds or store real payment credentials.

## 1. Architecture decisions

| Concern | Current canonical implementation | Decision |
|---|---|---|
| System of record | MySQL + Drizzle; persistent ledger uses MySQL transactions and row locks | Retain MySQL for this delivery. Do not perform a database rewrite solely to match a preference for PostgreSQL. Record the deviation and validate decimal precision, constraints, isolation, locking, migrations and backup/restore. |
| Node API | tRPC plus an Express REST v1 facade | Keep tRPC for the existing operator UI. Treat the REST facade as the handbook-facing API and keep OpenAPI/Postman contracts in sync. |
| Identity | Platform OAuth session and persistent `users` table in canonical app; separate Project 2 identity prototype is process-memory-backed | Do not connect the process-memory prototype to financial operations. Implement durable customer identity/session/role/ownership in the canonical trust boundary before enabling customer endpoints. |
| Ledger | Double-entry postings, holds, reversals, idempotency records and transactional outbox | Preserve the canonical ledger as the sole financial write authority. No UI, risk service or provider callback may write balances directly. |
| Risk and operations | Read-only heuristic risk assessments and operations snapshot derived from ledger history | Keep risk advisory until durable alerts, review decisions and access controls exist. Label heuristic limitations in the UI and API. |
| Async processing | Outbox records exist; dispatcher/provider rail is not implemented | Add a durable worker that claims outbox rows safely, retries with backoff, records terminal failures and deduplicates provider events. |
| Python service | No integrated Decimal/FastAPI service confirmed in the canonical app | Add a separately deployable FastAPI service for deterministic calculations and risk analytics; it must not mutate the ledger. |

## 2. Assessment delivery matrix

Statuses describe the repository inspection baseline, not a passing test run.

| # | Handbook assessment | Baseline | Completion evidence / exit gate |
|---:|---|---|---|
| 01 | Customer frontend | Partial: portal prototype is separate from canonical ledger | Customer UI uses authenticated customer-scoped REST endpoints; Playwright covers sign-in, balance, transfer and statement. |
| 02 | Financial REST APIs | Partial: canonical Express REST v1 facade exists alongside tRPC | Complete documented customer and operations routes, consistent errors, auth/authorization, validation, pagination and contract tests. |
| 03 | Double-entry ledger database | Foundation present | Prove per-transaction/per-currency balance, immutable posted entries, transaction rollback, precision, indexes, DB constraints and least-privilege grants. |
| 04 | Identity and authorization | Partial: canonical OAuth users are persisted; customer ownership and durable customer sessions/roles are incomplete | Persist identity, sessions/revocation, role changes, wallet ownership and audit records; test IDOR and privilege escalation. |
| 05 | Python Decimal calculations | Not integrated | FastAPI service uses `Decimal`, explicit rounding policy and currency scale; pytest covers boundaries and deterministic results. |
| 06 | FastAPI risk analytics | Partial concepts only: Node read-only heuristic exists | FastAPI endpoints, versioned rules, persisted alerts/review outcomes, explainability, synthetic data and HTTPX tests. |
| 07 | Transfer consistency | Foundation present | DB-backed concurrent same-key and different-key races, overspend prevention, rollback/restart tests and exact-once financial effect. |
| 08 | Payment and notifications | Not complete: outbox exists; provider dispatcher is not implemented | Sandbox adapter, signed webhook verification, replay/deduplication, retry policy, notification adapter and failure tests. |
| 09 | Containerized stack | Partial: canonical Docker/Compose scaffolding exists | Clean-host build, health checks, non-root services, persistent volumes, migration ordering and restart-persistence evidence. |
| 10 | Git governance | Partial | Protected base branch, required PR/CI, review policy, migration ownership and documented hotfix process. |
| 11 | Secure CI/CD | Partial | Typecheck/tests/build/security scans, secret-safe configuration, staging approval, immutable artifact promotion and rollback. |
| 12 | Ledger/payment tests | Partial | Unit + MySQL integration + API + Playwright + provider/webhook + k6 tests; failure injection and regression evidence. |
| 13 | API contracts | Partial: canonical REST OpenAPI and Postman artifacts exist | Contracts cover every public route, auth schemes, errors, idempotency and examples; generated/validated in CI. |
| 14 | Deployment/recovery | Partial | HTTPS/TLS, secret rotation, encrypted backups, restore drill, migration compatibility, monitoring, RPO/RTO evidence. |
| 15 | Incident simulation | Not complete | Reproducible duplicate webhook, provider timeout, settlement mismatch, reversal-pending and DB outage drills with root-cause notes and regression tests. |

## 3. Dependency-ordered implementation programme

### Phase A — financial and authorization boundary (P0)

1. Inventory canonical schema, migration history, REST routes, OAuth principal shape and existing tests.
2. Add a persistent wallet ownership model and migration. Define whether a wallet has one owner or multiple authorized members; default to one owner until a multi-member requirement is explicit.
3. Add customer-scoped service methods that derive principal identity from the verified session. Never accept `principalId`, role or owner ID from request JSON.
4. Split customer and operations authorization policies. Customer routes may access only owned wallets; operations permissions must be explicit and audited.
5. Add tests for cross-customer balance, statement, transfer, hold, transfer lookup and reversal attempts. All unauthorized object access must fail without leaking whether another customer's wallet exists.
6. Add ledger invariants and DB-level protection for posted transactions/entries; validate that every mutation is atomic with idempotency and outbox writes.

**Exit gate:** customer ownership tests pass against the persistent database; no customer-facing route relies on administrator-only authorization or caller-supplied identity.

### Phase B — API and customer experience (P1)

1. Finalize versioned REST routes and error envelope.
2. Publish OpenAPI 3.1 and Postman collection/environment for customer and operations personas.
3. Connect the customer portal to the canonical REST API; remove mock financial state from live paths.
4. Add Playwright journeys and negative authorization cases.
5. Keep tRPC operator workflows working while REST is the external assessment contract.

**Exit gate:** documented API, frontend and tests agree on the same contracts and persistent source of truth.

### Phase C — Python calculation and risk services (P1)

1. Create isolated FastAPI service with health/readiness endpoints.
2. Implement money parsing and calculations using Python `Decimal`; define scale, rounding and rejection policy.
3. Add versioned, read-only risk scoring endpoints and persisted review/alert records through a controlled data boundary.
4. Add pytest and HTTPX tests for precision, malformed input, thresholds, unavailable dependencies and deterministic output.
5. Do not allow the Python service to post ledger entries or approve transfers.

**Exit gate:** repeatable decimal results and explainable risk decisions with traceable rule versions.

### Phase D — provider lifecycle and durable workers (P1/P2)

1. Define provider adapter interface and sandbox-only implementation.
2. Persist payment intents, provider attempts, webhook event IDs, signature metadata, settlement records and notification attempts.
3. Verify webhook signatures over the exact raw request bytes before parsing; reject invalid signatures and deduplicate provider event IDs.
4. Dispatch transactional outbox events with claim/lease semantics, bounded retries, backoff and dead-letter visibility.
5. Model refunds, disputes, failed settlement and reversal as explicit state machines with compensating ledger postings.
6. Test duplicate, delayed, reordered and invalid webhooks plus provider timeouts.

**Exit gate:** retries and duplicate callbacks cannot create duplicate financial effects; every state transition is auditable.

### Phase E — assurance, deployment and incidents (P2)

1. Complete Docker Compose for Node, MySQL, Redis/worker and Python service with health dependencies and persistent volumes.
2. Enforce branch protection and CI gates; scan dependencies/images and publish immutable artifacts.
3. Add authenticated API load tests, Playwright journeys and database failure injection.
4. Add metrics, structured logs, correlation IDs, readiness checks, encrypted backups and restore automation.
5. Run incident drills and preserve reproduction steps, root cause, corrective change and regression test.

**Exit gate:** clean-environment setup, restart persistence, restore and incident drills are demonstrated from documented commands.

## 4. Non-negotiable financial invariants

- Every posted transaction has at least two positive entries.
- For each transaction and currency, total debits equal total credits exactly.
- Amounts are represented without binary floating-point arithmetic.
- A posted ledger entry is never edited or deleted; corrections use compensating postings.
- A wallet cannot spend more than its ledger balance less active holds.
- Idempotency is scoped to the authenticated principal and key; same key + same request returns the original result, same key + different request conflicts.
- Transfer state, ledger postings, idempotency result and outbox event commit atomically.
- Concurrent operations cannot overspend or create duplicate postings.
- Customer access is checked against persisted ownership on every object-level operation.
- Provider callbacks are authenticated, replay-safe and deduplicated.
- Risk analytics are advisory and cannot mutate financial state.
- Audit records identify the actor, action, target, timestamp, outcome and correlation/reference ID.

## 5. Required capstone demonstration

Use synthetic wallets and a sandbox provider only.

1. Create a transfer and issue concurrent duplicate requests with the same idempotency key.
2. Deliver the same signed provider webhook more than once.
3. Simulate a provider timeout after the provider may have accepted the request.
4. Simulate settlement mismatch and place the affected item into an explicit review/suspense workflow.
5. Reverse a completed transfer using a compensating ledger transaction.
6. Restart the services and prove the ledger, idempotency record, webhook deduplication record and outbox state persist.
7. Run integrity checks and show that no retry double-debited or double-credited.
8. Demonstrate a regression test for every discovered failure.

## 6. Evidence policy

For every assessment, retain:
- implementation paths and migration identifiers;
- commands used to run it;
- test names and actual CI run URL/status;
- API contract or Postman examples;
- screenshots/video only where they add evidence;
- known limitations and unresolved risks.

A source file existing is **implemented evidence**, not proof of runtime correctness. A test file existing is **test coverage authored**, not proof it passed. A green test run is not production certification. Do not mark an assessment complete until its exit gate is demonstrated.

## 7. Session handoff checkpoint

At the end of each work session, update this document with:
- current branch and commit;
- files changed;
- exact checks executed and their results;
- completed assessment IDs;
- next smallest dependency-safe task;
- blockers and decisions requiring user input.

**Current checkpoint:** baseline inspected from `integration/fincore-full-stack-assurance`; work branch created as `work/fincore-assessment-completion`. No code tests have been executed in this session yet. The first implementation milestone is the persistent customer-wallet ownership boundary and its negative authorization tests.
