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
2. All canonical ledger procedures use `adminProcedure`; the authenticated principal ID is supplied by server context, not by a caller-controlled field.
3. The SQL ledger service commits the ledger transaction, debit/credit entries, transfer, idempotency response and outbox event in the same SQL transaction.
4. MySQL row locks are acquired in ascending ledger-account ID order for two-wallet operations. The process-local in-memory adapter is retained for non-production tests only.
5. MySQL migrations and the first CI/container scaffolding are registered under `fincore-completed/`.
6. Migration `0004_wallet_ownership.sql` and the Drizzle `walletOwners` model now provide a persistent, one-owner-per-wallet relation. No demo wallet is auto-assigned; customer routes remain disabled until ownership-aware service checks and provisioning are implemented.

## Risk and Payment Operations now surfaced in the canonical app

- The Risk page queries `risk.assessments` and calculates explainable, read-only heuristic scores from persisted transfer history; it does not mutate the ledger or automatically block transfers.
- The Payment Operations page queries `operations.snapshot` and shows internal transfer records, reversal states, active holds, ledger integrity and transactional outbox events.
- The dashboard distinguishes an event written to the transactional outbox from actual webhook delivery. There is no dispatcher/provider adapter yet.
- The old `fincore (3)` and `fincoreops` screens are preserved as design/prototype sources; their synthetic fixtures are not presented as live operational facts.

## Ownership foundation added in Phase 1

- The new `wallet_owners` table references canonical users and ledger accounts, enforces one owner per wallet, and indexes ownership lookups.
- The migration intentionally leaves existing demo wallets unowned. Ownership must be established by an explicit, authenticated provisioning workflow.
- This is only the persistence foundation. It does not yet provide customer access or replace the administrator-only route guards.
- See [ADR 0001](decisions/0001-wallet-ownership.md) for the security rules and rollout gate.

## Deliberately not claimed as complete

- Project 1 customer UI is not yet using Project 2 identity plus the canonical ledger API.
- Project 2 identity sessions are not yet shared with the canonical platform OAuth/tRPC service. Project 2's user, role, wallet and audit data remain process-local.
- Ledger endpoints are currently administrator-only. Customer ownership-based access must be implemented before customer transfers are enabled.
- Risk/Analytics and Payment Operations are not yet reading shared ledger, payment-intent, webhook, settlement, dispute and reconciliation tables.
- There is no real payment-provider adapter, webhook signature verification flow, settlement worker, refund/dispute processing service or outbox dispatcher in the canonical app.
- A production database permission model that prevents direct mutation/deletion of posted ledger entries still needs deployment-specific configuration and verification.

These are release blockers, not cosmetic TODOs.
