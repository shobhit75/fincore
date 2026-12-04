# FinCore Web Portal — TODO

## Responsive customer and operations shell
- [ ] Provide customer and operations layouts with responsive navigation on mobile and desktop.
- [ ] Keep operations actions role-aware in the UI and expose a clear access-denied state for customer personas.
- [ ] Ensure all primary actions are reachable by keyboard and status is shown with text, not color alone.

## Customer dashboard and wallet views
- [ ] Show ledger, held, and available balance; recent activity; and quick actions on `/dashboard`.
- [ ] Show wallet list and wallet detail with balance details, holds, transaction history, and clear currency formatting.
- [ ] Preserve amounts as decimal strings in UI state and always show INR with two decimals.

## Beneficiaries, transfer, and transaction flows
- [ ] Let customers add, view, edit, and remove beneficiaries; beneficiary name and account reference are required.
- [ ] Let customers enter, review, confirm, and see the result of a transfer.
- [ ] Reject zero or negative amounts, amounts over two decimal places for INR, and same source/destination.
- [ ] Disable transfer confirmation while the request is in progress, create one idempotency key per request, and reuse it when retrying.
- [ ] Never show a transfer as completed until the API-shaped mock result says so; render CREATED/PENDING_CONFIRMATION, PROCESSING, COMPLETED, FAILED, CANCELLED, REVERSAL_PENDING, and REVERSED text states.
- [ ] Provide searchable transaction history with filters and visible empty/loading/error states.

## Statements, disputes, profile, and security
- [ ] Let customers choose a statement period, view a statement summary, and access a download affordance.
- [ ] Let customers raise a dispute against a linked transaction, select a reason, and see progress/evidence requirements.
- [ ] Provide profile editing and security/session/MFA UI with friendly validation and safe error messaging.

## Operations portal
- [ ] Show operations summary for alerts, disputes, and exceptions.
- [ ] Provide customer search and transaction investigation with timelines.
- [ ] Provide risk alert review with reasons and resolve action; dispute review with evidence and decision states.
- [ ] Provide reconciliation run controls, mismatch inspection, settlement status, read-only audit filters, and volume/reconciliation report cards.

## UI states, documentation, and evidence
- [ ] Include loading, empty, validation-error, network-error, authorization-failure, and success states for important screens.
- [ ] Document the design explanation and known limitations in `docs/assessments/01-frontend.md`.
- [ ] Maintain `public/manus-routes.json` for all implemented source routes.
- [ ] Run diagnostics/build checks and save a managed checkpoint.
