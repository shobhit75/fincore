# ADR 0003: Wallet ownership release, recovery and immutable audit

- Status: Implemented and full CI-verified on PR #42; review and integration merge pending
- Date: 2026-12-04
- Scope: Ownership release and recovery for internal FinCore ledger wallets

## Context

The write-once `wallet_owners` relation prevents arbitrary customer reassignment, but it also leaves an operational gap when a customer closes an unused wallet or loses access to an account. A direct administrator update/delete would be difficult to distinguish from an unauthorized reassignment and could leave old beneficiary permissions usable.

Ownership metadata is separate from the ledger. Recovery must never rewrite or delete posted entries, balances, transfers, statements or reversals.

## Decision

1. Keep initial ownership provisioning administrator-only. The initial assignment now writes an `ASSIGNED` event. A wallet with prior ownership events cannot be silently assigned again through the initial provisioning endpoint.
2. Permit voluntary customer release only when the caller is the current owner and the wallet's ledger balance is exactly zero, no active unexpired holds remain, and no transfer is in `PENDING`, `PROCESSING` or `REVERSAL_PENDING`. Release retains the ledger account and every financial posting.
3. Invalidate all `PENDING` and `ACTIVE` beneficiary records involving the released/recovered destination wallet in the same transaction as the ownership change. A sender must submit a new beneficiary request, and the new owner must approve it.
4. Administrator recovery is a maker-checker process:
   - an authenticated administrator creates a request, choosing a current wallet ID, a target customer user ID and a mandatory reason;
   - a different administrator must approve or reject the request with a mandatory reason for rejection;
   - approval does not change ownership. It moves the request to `PENDING_RECIPIENT_CONFIRMATION`;
   - only the proposed target customer, using their own verified session, can confirm or decline;
   - each request stores both the previous owner ID and the latest immutable ownership-transition event ID. Approval and confirmation must match both snapshots, preventing an A→B→A (ABA) ownership change from reviving a stale request;
   - stale requests may still be rejected/declined with an auditable reason, so a changed wallet cannot leave the operations/customer queue blocked.
5. A recovery request can be opened for an unassigned wallet or for a wallet whose previous owner cannot complete voluntary release. Administrator approval is not a substitute for target-customer confirmation.
6. Record `ASSIGNED`, `RELEASED`, `RECOVERY_REQUESTED`, `RECOVERY_APPROVED`, `RECOVERY_REJECTED` and `RECOVERED` events in `wallet_ownership_events`. Events record the wallet, previous/new owner, actor, optional recovery request, reason and timestamp.
7. Enforce append-only audit behavior in MySQL with update/delete triggers on `wallet_ownership_events`. Audit writes share the same transaction as the corresponding ownership or recovery-state transition.
8. Derive administrator actors and customer targets from verified server-side identity/role checks. Request bodies may specify the target customer only when initiating an admin recovery; they cannot specify or override the authenticated actor.

## Locking and transaction boundary

Ownership changes lock the wallet account row first, then lock/validate the current owner and the relevant recovery state. Voluntary release performs current locking reads of ledger entries and active holds after acquiring the account lock. Recovery confirmation changes the owner mapping, invalidates beneficiary consents, completes the request and appends its audit event in one MySQL transaction. If any check or write fails, all state changes roll back together.

The current-owner ID and the latest `ASSIGNED`, `RELEASED` or `RECOVERED` event ID are captured when the request is created, then checked using current locking reads before administrator approval and again before target confirmation. The event ID is a monotonic ownership version: even if a wallet changes from owner A to B and back to A, the event snapshot has advanced and the old request cannot overwrite the intervening change. Beneficiary approval is tied to the recipient user recorded in `wallet_owners`; the transfer service revalidates active consent against the current owner after acquiring wallet account locks.

## API and user experience

- Customer REST/tRPC: list offers awaiting the signed-in customer, confirm or decline an offer, read the customer's ownership history, and request voluntary release of an owned wallet.
- Administrator REST/tRPC: create/list recovery requests, approve/reject requests, and query the immutable ownership event feed.
- Customer portal: incoming recovery offers, explicit confirm/decline actions, release-reason form and ownership history.
- Operations console: recovery initiation, maker-checker queue, rejection reasons and ownership audit viewer.
- OpenAPI 3.1 and Postman describe both administrator and customer workflows.

## Verification requirements

- MySQL integration coverage must test empty-wallet release, refusal for funded/held/in-flight wallets, rejection of self-approval, a distinct administrator approval, target-only confirmation/decline, stale-owner snapshot checks, automatic beneficiary invalidation, new-owner reapproval, and append-only trigger enforcement.
- REST and tRPC tests must prove that actor/target identity is scoped to the verified session and that customers cannot invoke administrator recovery operations.
- GitHub Actions run [47387078954](https://github.com/shobhit75/fincore/actions/runs/47387078954) passed the migration and privileged trigger bootstrap, runtime CRUD-only grant verification, typecheck, full MySQL/Vitest suite, production build, Docker Compose validation and application container build. The identity API build/security suite also passed.
- Migrations and trigger installation use a privileged one-shot database identity; the running application and test suite use the restricted application identity. Production migration credentials must be managed separately from runtime secrets.

## Security limitations

- Maker-checker approval plus customer session confirmation establishes application-level control of the proposed FinCore account. It does not establish legal identity, KYC, ownership of an external bank account/UPI ID or authority over an external payment instrument.
- Operational recovery still needs customer notifications, independent evidence capture, rate limits, enhanced monitoring and a separately tested emergency-access policy before a real financial service could rely on it.
- This is an internal-wallet educational prototype. No real-money or external-provider operation is authorized.
