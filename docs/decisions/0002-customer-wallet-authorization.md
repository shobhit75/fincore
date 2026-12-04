# ADR 0002: Customer wallet authorization and internal beneficiaries

- Status: Implemented and CI-verified on PR #41; integration merge and review pending
- Date: 2026-12-04
- Scope: Customer-facing wallet reads and internal transfers in `fincore-completed/`

## Context

The canonical session identifies a user, but a valid session alone does not establish access to every wallet. A customer must not be able to select another user's wallet by changing a wallet ID in the request. The transfer API also needs explicit destination authorization rather than treating knowledge of a wallet ID as permission to send funds.

## Decision

1. Persist a one-owner-per-wallet relation in `wallet_owners` (ADR 0001).
2. Derive the customer ID exclusively from the verified server-side session context.
3. Add customer-scoped `wallet.list`, `wallet.balance` and `wallet.statement` tRPC procedures and corresponding customer REST endpoints.
4. Resolve ownership for wallet-specific reads and transfers in the service layer. Unknown and non-owned wallet reads return the same not-found result.
5. Extend `wallet_beneficiaries` with `recipient_user_id`, a `PENDING` / `ACTIVE` / `REJECTED` status and `verified_at`. A sender can request an active internal wallet as a beneficiary, but cannot activate the request.
6. The authenticated current owner of the destination wallet must approve or reject a pending request. Request listing, approval and rejection are available through customer REST and tRPC operations and are scoped to the verified recipient session. A rejected request may be submitted again for a new decision.
7. At transfer time, require an `ACTIVE` beneficiary row whose `recipient_user_id` still matches the current `wallet_owners` row for the destination. Lock both wallet accounts first, then revalidate current source ownership and recipient consent with locking reads before checking balances and posting.
8. Keep wallet ownership provisioning behind `adminProcedure`. There is no customer-facing ownership reassignment or deletion operation.
9. Fail closed for customer wallet and beneficiary procedures if the persistent database is unavailable; do not substitute in-memory demo balances.

## Transaction boundary

A customer transfer claims its idempotency key, locks both wallet account rows in ascending account-ID order, revalidates source ownership and current-owner-approved beneficiary consent, then reads the latest committed ledger entries and active holds using current locking reads. It atomically writes the transfer, balanced debit/credit entries, idempotency response and outbox event in one MySQL transaction. Reversal remains a compensating posting; it does not rewrite original entries.

Beneficiary registration is a request initiated by the sender. The current recipient wallet owner must approve or reject it using their own authenticated customer session. Approval proves control of the internal FinCore wallet session; it does not verify legal identity, ownership of an external bank account or UPI ID, or authority over an external payment instrument. This workflow is only an internal sandbox consent check. Do not use this prototype for external or real-money payment rails.

## Verification added

- Unit tests check that tRPC customer procedures use the session user ID, reject anonymous access, and keep ownership provisioning administrator-only.
- REST tests verify incoming request listing, approval/rejection scoping and rejection of malformed request IDs.
- MySQL integration tests create isolated users and wallets; exercise competing ownership assignment, owner/non-owner reads, self-beneficiary rejection, pending requests, rejection, resubmission, recipient-only approval, beneficiary-required transfer, reversal and ledger integrity.
- OpenAPI 3.1 and Postman document the request, incoming approval queue, approval and rejection endpoints.
- GitHub Actions run [47377708834](https://github.com/shobhit75/fincore/actions/runs/47377708834) passed migration, typecheck, full Vitest/MySQL integration suite, production build, Docker Compose validation and container build. The identity API security suite and separate customer portal typecheck/production build also passed.

## Consequences and open work

- Customer wallet and beneficiary-consent procedures are available through the canonical API; the portal now includes an incoming beneficiary-approval inbox.
- Recipient IDs remain internal wallet handles. Authenticated owner approval is not legal identity verification or external account ownership verification.
- Production still requires stronger recipient verification where applicable, beneficiary removal/change audit, request throttling, customer notifications, limits, risk review, operational alerting and independent recovery controls.
- There is no external provider integration, signed inbound provider-webhook verification or settlement/refund/dispute lifecycle.
- Continue to keep the system labelled as an educational prototype and do not process real money.
