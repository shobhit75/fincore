# Main / Integration Migration Reconciliation Plan

Status: investigation note; proposed sequence only. No production or shared database has been changed by this document.

## Why a direct merge is unsafe

The `main` and `integration/fincore-full-stack-assurance` branches have diverged. Their Drizzle migration journals both use migration numbers `0006` through `0010`, but those numbers describe different schema changes. Copying the integration migration files into `main` would create duplicate migration identities and an invalid or misleading migration history.

The integration branch must be ported onto the current main schema. Do not merge the integration branch wholesale, renumber files mechanically, or rewrite migrations already recorded by a database.

## Verified main migration sequence

The current `main` journal records:

| Index | Migration | Main responsibility |
|---:|---|---|
| 0006 | `0006_risk_assessments` | Risk assessment records and review fields |
| 0007 | `0007_sandbox_payment_webhooks` | Payment intents and provider webhook events |
| 0008 | `0008_payment_operations_and_workers` | Session revocations, refunds, disputes, settlement/reconciliation, worker and operational records |
| 0009 | `0009_auth_sessions` | Hashed browser session records |
| 0010 | `0010_signed_webhook_outbox` | Separate signed webhook delivery queue |

These are existing main-branch migration identities and must remain unchanged.

## Integration changes requiring reconciliation

| Integration migration | Change | Proposed treatment on main |
|---|---|---|
| `0006_auth_sessions` | Creates `auth_sessions` | Do not replay: main already creates this table in `0009_auth_sessions`. Compare constraints and indexes; add a forward-only additive migration only if a real schema difference is found. |
| `0007_outbox_delivery` | Adds lease, retry, error and dead-letter fields plus a due index to `outbox_events` | Port as a new migration after `0010`, after checking the current main `outbox_events` definition and any existing indexes. Preserve `outbox_webhook_deliveries`; it is a separate main table and must not be replaced or dropped. |
| `0008_outbox_recovery_audit` | Creates `outbox_delivery_actions` | Port as a new migration after the outbox-event columns exist. Preserve foreign keys and append-only audit behavior. |
| `0009_beneficiary_recipient_consent` | Adds recipient identity, consent status and verification fields to `wallet_beneficiaries` | Port as a new migration after checking existing beneficiary data. Backfill must be deterministic and must not silently activate a beneficiary without recipient consent. |
| `0010_wallet_ownership_recovery_audit` | Creates recovery request and ownership event tables | Port as a new migration after verifying the main ownership tables and foreign-key target uniqueness. Preserve audit immutability and maker-checker/recipient-confirmation semantics. |

## Proposed new migration slots

The following is a proposed sequence, not a committed migration contract. Confirm the final main journal immediately before implementation.

1. `0011_outbox_event_delivery_leases.sql` — add retry/lease/dead-letter fields to the existing `outbox_events` table, with an index designed against the current main schema.
2. `0012_outbox_delivery_recovery_audit.sql` — create the append-only delivery action audit table.
3. `0013_beneficiary_recipient_consent.sql` — add consent state and a reviewed, safe data backfill.
4. `0014_wallet_ownership_recovery_audit.sql` — create recovery request and ownership event tables.

Do not create a duplicate `auth_sessions` table or duplicate migration entry.

## Required implementation gates

- [ ] Diff the main and integration Drizzle schemas table-by-table; distinguish equivalent tables from genuinely different models.
- [ ] Verify the existing main `outbox_events` table and signed webhook queue are not conflated.
- [ ] Verify all referenced foreign-key columns are indexed and have compatible types/collations.
- [ ] Make each new migration forward-only, idempotent where supported, and safe against existing data.
- [ ] Test a clean database migration from the full main journal plus the proposed new migrations.
- [ ] Test an upgrade fixture representing a database already migrated through main `0010`.
- [ ] Test beneficiary backfill with owned wallets, unowned wallets, duplicate beneficiary records and already-existing consent state.
- [ ] Test immutable ownership and recovery audit triggers, including rejection of UPDATE and DELETE.
- [ ] Run typecheck, unit/API/integration tests, production build, Docker Compose validation and container build.
- [ ] Keep the migration work on a branch and reviewable PR. Do not modify `main` directly.

## Safety boundary

FinCore is an educational prototype, **not production-safe by default**. Do not connect these migration experiments to real-money, customer, or production databases. The migration test environment must be disposable and isolated.
