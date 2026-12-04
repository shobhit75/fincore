# ADR 0001: Persistent wallet ownership mapping

- Status: Accepted for implementation in Phase 1
- Date: 2026-12-04
- Scope: Customer-to-wallet authorization foundation for the canonical MySQL ledger

## Context

The canonical ledger authenticates a platform user, but the current ledger schema does not persist a relationship between that user and a wallet. The REST facade and tRPC ledger procedures are therefore administrator-only. Removing that restriction without a durable ownership lookup would allow an authenticated customer to target a wallet ID supplied in a request.

## Decision

Add a dedicated `wallet_owners` table with:

- one owner record per wallet (`wallet_id` is unique);
- a foreign key to the canonical `users.id`;
- a foreign key to `ledger_accounts.wallet_id`;
- restrictive delete behavior so a user or ledger account cannot be removed while an ownership record refers to it;
- an index on `user_id` for resolving a user's wallets.

The ownership relation is deliberately separate from the ledger account and journal. Ownership is authorization metadata; it must never change posted financial entries or balances.

## Migration and existing wallets

Migration `0004_wallet_ownership.sql` creates the table but does not assign the four demo wallets to arbitrary user IDs. Existing wallets remain unowned until an authenticated onboarding or administrator-controlled provisioning workflow creates an explicit mapping. This avoids silently granting access based on display names, email guesses, or demo fixture order.

## Security rule

Do not enable customer-facing wallet balance, statement, hold, or transfer routes until all of the following are implemented and tested:

1. Resolve the principal from the verified server-side session, never from request JSON.
2. Confirm the authenticated user owns the source wallet inside the same authorization boundary as the ledger operation.
3. Validate any beneficiary/destination policy separately; knowing a wallet ID is not proof of ownership or permission to receive funds.
4. Return a non-enumerating not-found/forbidden response for wallets not owned by the caller.
5. Keep reversals, holds, risk, reconciliation, and operations snapshots behind explicit operations permissions.
6. Add tests for owner access, another user's wallet, unowned wallets, stale sessions, and concurrent transfer attempts.

## Consequences

- The existing administrator-only behavior remains in place; this change does not widen access.
- Customer onboarding and wallet provisioning must create ownership records transactionally before the customer portal can use the wallet.
- The identity and wallet provisioning flows still need to be integrated. This ADR is a data-model foundation, not a claim that customer authorization is complete.
