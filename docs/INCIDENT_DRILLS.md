# FinCore incident drills

Run drills only against disposable test data and non-production deployments. Capture the incident timeline, request IDs, database state, operator actions, recovery time and follow-up actions.

| Drill | Injected condition | Expected response | Evidence |
|---|---|---|---|
| Database outage | Stop MySQL or deny app DB connection | Ledger mutations fail closed; no in-memory financial fallback in production; health/readiness distinguishes app liveness from DB readiness | API error, logs, no phantom transfer |
| Duplicate transfer retry | Submit same principal/key/payload twice | One transfer and one ledger posting; retry returns original result | Same transfer ID/reference and one balanced posting |
| Idempotency payload conflict | Reuse key with different amount or destination | Request returns conflict; no second posting | Conflict response and unchanged balances |
| Insufficient funds | Transfer greater than available after holds | Transaction rolls back; no transfer or ledger entries | Unchanged balance and integrity check |
| Reversal pending | Spend/hold recipient funds before reversal | Transfer enters REVERSAL_PENDING; original posting remains; operator can review and resolve after funds are available | Transfer status, compensating posting after successful resolution |
| Outbox backlog | Stop the separate `worker` Compose service while creating transfers/top-ups/refunds | `outbox_events` and delivery backlog grow; restart worker; delivery processing resumes with deduplicated in-app notifications | Queue state before/after, worker heartbeat, one notification per user/delivery |
| Migration failure | Apply invalid migration to disposable database | Deployment stops before app rollout; roll back schema or restore snapshot | Migration logs and rollback record |

## Drill procedure

1. Create disposable wallets and record opening balances.
2. Record the baseline integrity query, outbox count and current migration version.
3. Inject exactly one fault.
4. Confirm the expected API status and that no partial ledger posting occurred.
5. Restore the dependency or correct the state.
6. Re-run integrity checks and confirm balances/references.
7. Save evidence and assign an owner to every follow-up.

## Current limitations

The transactional outbox dispatcher/consumer, retry/backoff and dead-letter workflow are implemented. In-app notifications are the consumer target; email/SMS/push delivery is not configured. Pending reversal still requires the existing ledger reversal workflow and available recipient balance before posting. Settlement reconciliation compares sandbox exports only; it is not connected to a live acquirer or bank.


## Additional payment-operations drills

| Drill | Injected condition | Expected response | Evidence |
|---|---|---|---|
| Duplicate sandbox callback | Submit the same signed success payload twice | Same event ID/payload hash is acknowledged; one deposit transaction and one wallet credit | One \`provider_webhook_events\` row, one \`deposit:<paymentReference>\` transaction, unchanged balance after replay |
| Webhook tamper/replay | Modify raw body or submit timestamp older than five minutes | Signature validation fails before payment service invocation | 401 response and no webhook inbox/ledger row |
| Partial refund | Refund part of a successful sandbox top-up, then repeat with same idempotency key | One compensating posting, repeat returns same refund; cumulative amount above original is rejected | Same refund reference, balanced \`WALLET_REFUND\` transaction, remaining refundable amount |
| Insufficient refund liquidity | Create active holds so available balance is below refund amount | Refund is persisted as failed; no ledger posting | \`INSUFFICIENT_AVAILABLE_BALANCE\`, unchanged ledger total |
| Dispute review | Open dispute, move to review, attempt close without note or reopen after close | Required note and state transition rules enforced; each change audited | \`dispute_events\` and \`operations_audit_events\` rows |
| Settlement mismatch | Import wrong amount, duplicate reference, missing provider/internal row | Reconciliation records exception items, no ledger mutation | Exception codes, counts and balanced-ledger check |
| Dead-letter retry | Force a delivery handler failure through max attempts, then retry as administrator | Row enters \`DEAD_LETTER\`; admin retry with note resets it to \`PENDING\`; consumer deduplicates effects | Delivery attempts/status, audit row, one notification per delivery |
| Session revocation | Sign in, logout, replay old token | Logout clears cookie and persists JTI; subsequent request rejects token | \`session_revocations\` row and 401/403 on token replay |
| Backup/restore | Run \`scripts/backup-restore-drill.sh\` on a disposable MySQL schema | Encrypted dump restores to separate empty database and key row counts match | Checksum verification and source/restored user + ledger transaction counts |

Run backup/restore only with a disposable target schema. Never test restore over a live ledger without a separately approved recovery plan.
