# ADR 0002: Customer wallet authorization and internal beneficiaries

- Status: Implemented in the canonical tRPC service; verification and UI/REST integration pending
- Date: 2026-12-04
- Scope: Customer-facing wallet reads and internal transfers in `fincore-completed/`

## Context

The canonical session identifies a user, but a valid session alone does not establish access to every wallet. A customer must not be able to select another user's wallet by changing a wallet ID in the request. The transfer API also needs an explicit recipient model rather than treating any syntactically valid destination ID as an approved beneficiary.

## Decision

1. Persist a one-owner-per-wallet relation in `wallet_owners` (ADR 0001).
2. Derive the customer ID exclusively from the verified server-side session context.
3. Add customer-scoped `wallet.list`, `wallet.balance` and `wallet.statement` tRPC procedures.
4. Resolve ownership for wallet-specific reads and transfers in the service layer. Unknown and non-owned wallets return the same not-found result.
5. Add `wallet_beneficiaries`, scoped by user and destination wallet. A customer must explicitly register an active internal wallet as a beneficiary before transferring to it.
6. Add `wallet.beneficiaries` and `wallet.addBeneficiary`; reject self-beneficiary registration and make duplicate registration idempotent.
7. Keep wallet ownership assignment behind `adminProcedure`. There is no customer-facing owner reassignment or deletion operation.
8. Fail closed for customer wallet and beneficiary procedures if the persistent database is unavailable; do not substitute in-memory demo balances.

## Transaction boundary

A customer transfer checks source-wallet ownership and beneficiary registration before claiming/returning the idempotency result. The existing ledger service then locks both account rows in ascending account-ID order and atomically writes the transfer, balanced debit/credit entries, idempotency response and outbox event in one MySQL transaction. Reversal remains a compensating posting; it does not rewrite original entries.

Beneficiary registration is a separate explicit customer action. The beneficiary row authorizes the destination handle for that user; it is not a claim that the recipient's identity or ownership has been independently verified. Do not use this prototype for external or real-money payment rails.

## Verification added

- Unit tests check that tRPC customer procedures use the session user ID, reject anonymous access, and keep provisioning administrator-only.
- Service tests check parameterized owner lookup and non-enumerating failure.
- MySQL integration tests create isolated users and wallets; exercise competing ownership assignment, owner/non-owner reads, self-beneficiary rejection, beneficiary-required transfer, duplicate beneficiary registration, a successful transfer, reversal and ledger integrity.
- CI now includes `integration/**` as pull-request base branches, so the existing assurance PR targeting the integration branch is eligible for the CI workflow.

These tests and migrations have been added to the repository, but have not yet been executed in this environment. A green CI run and disposable MySQL migration run remain merge gates.

## Consequences and open work

- Customer wallet procedures exist on tRPC; the existing REST v1 facade remains administrator-facing.
- The Project 1 customer portal is not yet connected to these procedures.
- Recipient IDs are internal wallet handles. A production-grade verified recipient onboarding/challenge, beneficiary removal/change audit, limits, and risk decision workflow are still required.
- There is no external provider integration, signed webhook dispatcher or settlement reconciliation.
- Continue to keep the system labelled as an educational prototype and do not process real money.
