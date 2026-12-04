# ADR 0006: Separate runtime liveness from dependency readiness

- **Status:** Implemented in Phase 7; pending CI and review
- **Date:** 2026-12-04

## Context

The canonical API previously exposed `GET /api/health`, which always returned success while the process was running. This was useful as a liveness probe but could not tell an orchestrator whether MySQL or the required schema was available. The transactional outbox also had no separate visibility in the process health contract.

## Decision

1. Keep `GET /api/health` as a dependency-independent liveness probe. It must not call MySQL.
2. Add `GET /api/ready` as a dependency readiness probe.
3. Readiness must execute `SELECT 1` against the configured MySQL pool.
4. Readiness must inspect the Drizzle `__drizzle_migrations` ledger and require at least migration 0006 (`auth_sessions`).
5. Readiness must query whether unpublished rows exist in `outbox_events`.
6. Pending outbox rows are reported as `pending` but do not by themselves make the service unready. The outbox is a durable queue; its dispatcher is a separate, not-yet-implemented capability.
7. A missing/unreachable database, migration ledger behind the required schema, or unreadable outbox makes readiness fail with HTTP 503.
8. Return only safe enum-like check states. Do not return SQL error messages, connection strings, hostnames, internal event counts, payloads or migration hashes.
9. Set `Cache-Control: no-store` on both probe endpoints.

## Response contract

The readiness response uses a top-level `status` of `ready` or `not_ready`, and checks:
- `database`: `ok` or `unavailable`
- `migrations`: `current`, `behind` or `unavailable`
- `outbox`: `empty`, `pending` or `unavailable`

HTTP 200 is returned only for `ready`; all other reports return HTTP 503.

## Consequences and limits

- Liveness can remain green while readiness is red, allowing orchestrators to avoid restart loops during database outages.
- A pending outbox does not claim webhook delivery or provider settlement. This implementation checks only that the durable queue can be queried and indicates whether unpublished rows exist.
- The migration watermark is a minimum schema gate, not a complete schema-drift detector. It does not verify every column, index, constraint, grant or deployed database role.
- The probe is not a financial settlement or transaction-processing guarantee. Deployment-specific network exposure, alerts and orchestration policy remain operational responsibilities.
