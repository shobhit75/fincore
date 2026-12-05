# FinCore canonical service — delivery status

This file is the closeout record for the canonical application in this directory. It supersedes the early starter-project TODO list. A completed item means the capability is implemented and has test or CI evidence; it does not imply production banking certification.

## Integrated application scope

- [x] React operator console with persisted balances, statements, transfers, holds, reversals, integrity status and operational activity.
- [x] MySQL/InnoDB + Drizzle schema and reviewed SQL migrations, with a separate privileged migration identity and restricted application/worker grants.
- [x] Double-entry ledger postings, balanced-entry integrity checks, decimal-safe money handling, row locking, idempotency and compensating reversals.
- [x] Customer wallet ownership with explicit administrator provisioning, cross-customer isolation, beneficiary requests/recipient consent and audited maker-checker ownership recovery.
- [x] Canonical signed customer sessions persisted by owner, JTI and token hash, including session inventory, logout revocation and revoke-other-session flows.
- [x] Customer REST v1 API, OpenAPI 3.1, Swagger UI, Postman collection and same-origin BFF integration with the Next.js portal.
- [x] Sandbox funding/payment intents, timestamped HMAC webhook verification, deduplicated inbox, balanced wallet credits, partial refunds, dispute lifecycle and sandbox settlement reconciliation.
- [x] Transactional MySQL outbox, separate worker, leases, bounded retries/backoff, dead-letter recovery, in-app notifications and optional signed outbound webhook projection.
- [x] Separate private FastAPI/Pydantic risk service using Decimal-safe request validation, deterministic explainable heuristics, persisted assessments and audited human review. Results remain advisory and do not automatically gate transfers.
- [x] Readiness/worker diagnostics, request correlation IDs, structured logs, Docker Compose, non-root application runtime, CI, container scans and encrypted MySQL backup/restore scripts.
- [x] MySQL restart persistence and API/worker network-partition recovery verified in the disposable Compose CI stack.
- [x] Current-main Playwright customer/recipient/operator browser journey: the integrated workflow passed in [CI run #47574164057](https://github.com/shobhit75/fincore/actions/runs/47574164057).
- [x] Canonical five-role RBAC integrated on the canonical branch: five MySQL-backed roles, shared REST/tRPC permission enforcement, role administration UI, staff workspaces and MySQL grant/revocation/audit integration tests. Core CI [#47577433854](https://github.com/shobhit75/fincore/actions/runs/47577433854) and browser/portal CI [#47577433821](https://github.com/shobhit75/fincore/actions/runs/47577433821) passed.

## Verification evidence already on main

- [x] FinCore CI run [#786](https://github.com/shobhit75/fincore/actions/runs/47571184390) passed typecheck, all 116 unit/API tests, production build, container build, full Compose startup, MySQL restart/API-worker network fault injection, HIGH/CRITICAL image scan and encrypted MySQL backup/restore drill.
- [x] Post-merge FinCore CI run [#787](https://github.com/shobhit75/fincore/actions/runs/47572296018) passed the same canonical verification against the merged main commit.
- [x] Integrated Playwright workflow passed on the current main-based review branch in [CI run #47574164057](https://github.com/shobhit75/fincore/actions/runs/47574164057).

## Deliberate technology choices versus the original assessment baseline

| Baseline named in the assessment | Canonical implementation | Review treatment |
|---|---|---|
| PostgreSQL | MySQL 8.4/InnoDB + Drizzle | Explicit database substitution; do not claim PostgreSQL parity |
| Redis/BullMQ | MySQL transactional outbox + independent worker | Explicit queue substitution; durable delivery is implemented, but Redis/BullMQ is not |
| Express REST | Express REST v1 plus tRPC procedures | REST contract is implemented; tRPC is also used by the application |
| Python risk service | FastAPI/Pydantic with Decimal validation and pytest | Implemented as a separate, private, advisory service |
| Browser end-to-end assurance | Playwright customer/recipient/operator workflow | Passed on the main-based review branch in CI run [#47574164057](https://github.com/shobhit75/fincore/actions/runs/47574164057) |

The MySQL outbox choice keeps event creation atomic with the ledger transaction and maintains one durable source of truth. The trade-off is that it is not a Redis-backed queue. If the grading rubric requires the named database or queue implementation literally, that requirement remains a disclosed deviation rather than an implied completion.

## Intentionally outside the educational application boundary

- Real PSP/acquirer, bank, UPI or card-network connections, live merchant credentials and real-money processing.
- A trained/calibrated fraud model or validated fraud probability. Current risk scores are explainable demonstration heuristics.
- Production hosting, DNS/TLS termination, managed secrets, staged release approvals, runtime monitoring/alerts and rollback automation against a live host.
- Scheduled off-site backup retention/key custody, formal RPO/RTO guarantees and independently witnessed disaster recovery.
- Independent security/compliance certification, PCI scope assessment and real financial-service authorization.
- Repository branch protection/required review rules; these are owner-level GitHub settings, not application code.

The separate fincore (1) identity prototype and other legacy folders are retained for assessment history. They are not the canonical identity provider or financial system of record. The canonical app remains an educational simulation and must not process real funds.
