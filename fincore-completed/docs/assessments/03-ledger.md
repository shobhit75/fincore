# Assessment 03 — Double-entry ledger

## Scope

FinCore uses INR as its initial currency. Wallet accounts are liability accounts: credits increase a wallet balance and debits reduce it. The system accounts are platform cash (asset), settlement clearing (asset), fee revenue (revenue), and suspense (liability).

## Posting contract

`LedgerEngine.post` is the single posting boundary. It requires at least two positive entries, verifies that debit and credit totals are identical, verifies that every account is active, and creates a new immutable transaction. Money is represented internally in four-decimal minor units using `bigint`; API and database values remain decimal strings with `NUMERIC(20,4)`/`DECIMAL(20,4)` precision.

A wallet's ledger balance is `sum(CREDIT) - sum(DEBIT)`. Available balance is ledger balance less active holds. Holds reserve money without adding entries. Releasing or expiring a hold changes hold state only.

## Database safeguards

`drizzle/0001_ledger_transfer_engine.sql` creates the account, transaction, entry, hold, transfer, reversal, settlement, statement, idempotency, and outbox tables. The posted-entry triggers reject update and delete attempts for entries belonging to a posted transaction. Corrections are compensating transactions, never edits.

## Evidence

- `server/ledger.test.ts` verifies rejected unbalanced postings, parity after concurrent transfers, holds, and reversal compensation.
- `ledger.integrity` reports balanced transaction status, posted transaction count, and pending outbox count.
- The outbox event is written in the same service operation as a successful transfer; a production DB adapter should insert both in the same SQL transaction.

## Production transaction review checklist

1. Begin transaction and claim the principal/idempotency key.
2. Lock both wallet accounts with `FOR UPDATE` in ascending account-id order.
3. Validate ownership, status, currency, limits, and available balance.
4. Insert the transfer, balanced entries, audit/outbox rows, and idempotency response.
5. Commit; retry only serialization/deadlock failures with a bounded retry count.
