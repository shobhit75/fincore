# FinCore incident drills

Run drills only against disposable test data and non-production deployments. Capture the incident timeline, request IDs, database state, operator actions, recovery time and follow-up actions.

| Drill | Injected condition | Expected response | Evidence |
|---|---|---|---|
| Database outage | Stop MySQL or deny app DB connection | Ledger mutations fail closed; no in-memory financial fallback in production; health/readiness distinguishes app liveness from DB readiness | API error, logs, no phantom transfer |
| Duplicate transfer retry | Submit same principal/key/payload twice | One transfer and one ledger posting; retry returns original result | Same transfer ID/reference and one balanced posting |
| Idempotency payload conflict | Reuse key with different amount or destination | Request returns conflict; no second posting | Conflict response and unchanged balances |
| Insufficient funds / transaction rollback | Transfer greater than available after holds, then retry with the same idempotency key and corrected amount | Rejected transaction leaves balances, transfer history and idempotency claim unchanged; corrected retry can commit exactly once | MySQL regression: unchanged balances/history, corrected same-key retry, compensating reversal, balanced ledger (CI run 47395227698) |
| Concurrent customer debits | Submit two concurrent debits of INR 15 against INR 20 available | Wallet account locks serialize the writes; exactly one transfer posts and the other fails with `INSUFFICIENT_FUNDS` | One completed transfer, source INR 5, destination INR 15, balanced ledger; MySQL integration test in `customer-transfer-concurrency.integration.test.ts` |
| Reversal pending | Spend/hold recipient funds before reversal | Transfer enters REVERSAL_PENDING; original posting remains; operator can review and resolve after funds are available | Transfer status, compensating posting after successful resolution |
| Outbox backlog | Disable or stop the opt-in dispatcher while test events are queued | Events remain durable and visible as pending in the Operations/readiness views; resume delivery with receiver-side event-ID deduplication. Alerting on oldest-event age is not yet configured | Pending event state, delivery attempts and receiver deduplication evidence |
| Migration failure | Apply invalid migration to disposable database | Deployment stops before app rollout; roll back schema or restore snapshot | Migration logs and rollback record |
| Encrypted backup and restore | Create a compressed, AES-256 encrypted logical dump, then drop/recreate only the named disposable schema and restore it | Restore must reproduce the deterministic ledger, ownership, outbox and session fixture; restored ownership audit triggers must still reject UPDATE and DELETE | `Encrypted MySQL backup and restore drill` push run [47422480531](https://github.com/shobhit75/fincore/actions/runs/47422480531) and PR run [47422492512](https://github.com/shobhit75/fincore/actions/runs/47422492512); pre/post data snapshot and backup SHA-256 |

## Drill procedure

1. Create disposable wallets and record opening balances.
2. Record the baseline integrity query, outbox count and current migration version.
3. Inject exactly one fault.
4. Confirm the expected API status and that no partial ledger posting occurred.
5. Restore the dependency or correct the state.
6. Re-run integrity checks and confirm balances/references.
7. Save evidence and assign an owner to every follow-up.

## Current limitations

The generic outbound dispatcher exists but is opt-in and disabled by default; it is not a payment-provider adapter. A receiver must independently verify the HMAC signature/timestamp and deduplicate by stable event ID. Metrics and alerting for outbox age/backlog are not yet configured. The pending-reversal state can be set by the ledger service; a dedicated audited case-management queue for resolving pending reversals remains incomplete. Do not mark these drills passed until operators have captured repeatable evidence.
