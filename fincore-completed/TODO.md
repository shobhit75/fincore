# FinCore Delivery Checklist

## Dashboard and operator workflow

- [x] Present an operator dashboard for a single INR ledger with derived wallet balances, active holds, transfer activity, integrity health, and recent posting volume.
- [x] Provide a transfer action that collects source wallet, destination wallet, amount, and reason; prevents invalid amounts and self-transfers; shows available balance before submission; and returns visible success/error feedback.
- [x] List transfers with reference, counterparties, amount, status, created time, and guarded cancel/reverse actions.
- [x] Make lifecycle states visible for pending, processing, completed, cancelled, reversed, and reversal pending.
- [x] Show account-level ledger balances and a transaction stream with debit/credit direction and immutable-looking references.
- [x] Show operational safeguards for idempotency, holds, reversals, statements, settlements, and outbox events.

## Ledger and transfer-engine contracts represented in the product

- [x] Keep the accounting model explicit: wallet balances increase with credits, platform cash is an asset, fee revenue is a revenue account, settlement clearing is an asset, and suspense is a liability.
- [x] Present every posted transaction as balanced with equal debits and credits and expose the integrity status in the dashboard.
- [x] Treat available balance as ledger balance minus active holds.
- [x] Model corrections as new compensating transactions through reversal state rather than rewriting history.
- [x] Model idempotency as process once for the same key and conflict for a same key with a different payload.
- [x] Keep the UI ready for atomic locking, ownership checks, limits, and rollback semantics in the later database-backed service layer.

## Delivery evidence

- [x] Include route manifest for the `/` dashboard.
- [ ] Add persistent Drizzle schema, reviewed SQL migrations, and tRPC procedures for ledger accounts, transactions, entries, holds, transfers, reversals, settlements, statements, idempotency records, and outbox events.
- [ ] Add real PostgreSQL-style concurrency tests and docs/assessments/03-ledger.md and 07-transfer-engine.md when the persistence layer is connected.
- [ ] Run typecheck and production build; fix actionable diagnostics before checkpoint.
