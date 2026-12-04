# Main / Integration Reconciliation Plan

Status: verified architecture note. This document prevents duplicate infrastructure from being ported into `main`.

## Verified: main already has outbox delivery leases and audited recovery

The prior proposal to add retry/lease columns to `outbox_events` and create an `outbox_delivery_actions` table is **not applicable to main**.

Main already has two distinct durable delivery projections:

- `outbox_deliveries`: internal customer-notification delivery, with status, attempt count, availability time, worker lease and dead-letter state.
- `outbox_webhook_deliveries`: signed external webhook delivery, with status, attempt count, next-attempt time, lease token and dead-letter state.

The canonical worker claims these projections independently. Signed webhook delivery stays opt-in and separate from customer notifications. The main API already exposes `operations.retryDeadLetter` and `operations.retryOutboundWebhookDeadLetter`; both use administrator authentication, require an explicit reason and write the retry audit in `operations_audit_events` atomically with the state transition.

Therefore:
- Do not add `attempt_count`, `next_attempt_at`, `locked_until`, `lease_token`, `last_error` or dead-letter columns to main `outbox_events`.
- Do not create a parallel `outbox_delivery_actions` table.
- Preserve both existing delivery lanes and their existing migration history.

Relevant main source: `fincore-completed/server/outbox-worker.ts`, `fincore-completed/server/outbox-webhook.ts`, `fincore-completed/server/payment-operations.ts` (where applicable), `fincore-completed/server/routers.ts`, and migrations `0008`–`0010`.

## Migration history that must remain intact

Main's Drizzle journal currently ends at:

| Index | Migration | Responsibility |
|---:|---|---|
| 0006 | `0006_risk_assessments` | Risk assessment records and review fields |
| 0007 | `0007_sandbox_payment_webhooks` | Payment intents and provider webhook events |
| 0008 | `0008_payment_operations_and_workers` | Session revocations, refunds, disputes, settlement/reconciliation, worker and operations records |
| 0009 | `0009_auth_sessions` | Hashed browser session records |
| 0010 | `0010_signed_webhook_outbox` | Separate signed webhook delivery queue |

Integration uses the same numeric migration slots for different features. Those files must not be copied into main, and already-applied main migrations must never be rewritten.

## Remaining integration features to port

| Integration feature | Main-branch treatment |
|---|---|
| Beneficiary recipient consent | Add a forward-only migration after main `0010` that adds recipient identity, consent status and verification timestamp to `wallet_beneficiaries`. Backfill existing beneficiaries to `PENDING` only when a current wallet owner exists; otherwise mark them `REJECTED`. Do not silently grant consent. |
| Wallet ownership recovery | Add forward-only recovery-request and ownership-event tables after main `0010`. Preserve maker-checker approval, current-owner snapshot protection, target-customer confirmation, active-hold checks and immutable event history. |

The proposed migration numbers are `0011_beneficiary_recipient_consent.sql` and `0012_wallet_ownership_recovery_audit.sql`, subject to rechecking the main journal immediately before creation.

## Required implementation gates

- [ ] Preserve all current payment, settlement, notification and signed-webhook functionality.
- [ ] Diff main and integration beneficiary/ownership logic, porting only the relevant changes rather than replacing main's payment implementation.
- [ ] Verify data backfill against owned and unowned existing beneficiary rows.
- [ ] Ensure beneficiary approval is performed only by the current wallet owner and only while the wallet is active.
- [ ] Revoke stale beneficiary consent when ownership is released or recovered.
- [ ] Require a distinct administrator checker for maker-checker recovery approval.
- [ ] Bind each recovery request to the latest immutable ownership transition to prevent stale/A→B→A approvals.
- [ ] Require target-customer confirmation before ownership changes.
- [ ] Block ownership transitions while active holds, funds or in-flight transfers make the wallet unsafe to release.
- [ ] Install and verify append-only UPDATE/DELETE protections for ownership events.
- [ ] Test clean migrations and upgrade migrations against disposable MySQL 8.4 databases.
- [ ] Run typecheck, unit/API/integration tests, production build, Docker Compose validation and container build.
- [ ] Keep the implementation on a branch and reviewable PR. Do not modify `main` directly.

## Safety boundary

FinCore is an educational prototype, **not production-safe by default**. Never use real customer or production financial databases for migration experiments.
