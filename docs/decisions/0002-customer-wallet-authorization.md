# ADR 0002: Customer wallet authorization and internal beneficiaries

- Status: Implemented and CI-verified on PR #41; integration merge and review pending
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

A customer transfer checks source-wallet ownership and current-owner-approved beneficiary consent before claiming/returning the idempotency result. The existing ledger service then locks both account rows in ascending account-ID order and atomically writes the transfer, balanced debit/credit entries, idempotency response and outbox event in one MySQL transaction. Reversal remains a compensating posting; it does not rewrite original entries.

Beneficiary registration is a request initiated by the sender. The current recipient wallet owner must approve or reject it using their own authenticated customer session. Approval proves control of the internal FinCore wallet session; it does not verify legal identity, ownership of an external bank account/UPI ID, or authority over an external payment instrument. This workflow is only an internal sandbox consent check. Do not use this prototype for external or real-money payment rails.

## Verification added

- Unit tests check that tRPC customer procedures use the session user ID, reject anonymous access, and keep provisioning administrator-only.
- Service tests check parameterized owner lookup and non-enumerating failure.
- MySQL integration tests create isolated users and wallets; exercise competing ownership assignment, owner/non-owner reads, self-beneficiary rejection, pending beneficiary request, rejection, resubmission, recipient-only approval, beneficiary-required transfer, a successful transfer, reversal and ledger integrity.\n- REST and tRPC tests verify beneficiary-request review is scoped to the authenticated recipient owner; OpenAPI and Postman document the approval workflow.
- CI now includes `integration/**` as pull-request base branches, so the existing assurance PR targeting the integration branch is eligible for the CI workflow.

GitHub Actions run [47377708834](https://github.com/shobhit75/fincore/actions/runs/47377708834) passed migration, typecheck, full Vitest/MySQL integration suite, production build, Docker Compose validation and container build. The identity API security suite and separate customer portal typecheck/production build also passed. Review and integration merge remain pending.

## Consequences and open work

- Customer wallet procedures exist on tRPC; the existing REST v1 facade remains administrator-facing.
- The Project 1 customer portal is not yet connected to these procedures.
- Recipient IDs are internal wallet handles. Authenticated owner approval is not legal identity verification or external account ownership verification. Production still requires stronger recipient KYC/verification where applicable, beneficiary removal/change audit, request throttling, limits, notifications and risk review.
- There is no external provider integration, signed webhook dispatcher or settlement reconciliation.
- Continue to keep the system labelled as an educational prototype and do not process real money.
