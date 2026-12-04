# FinCore incident drills

Run drills only against disposable test data and non-production deployments. Capture the incident timeline, request IDs, database state, operator actions, recovery time and follow-up actions.

| Drill | Injected condition | Expected response | Evidence |
|---|---|---|---|
| Database outage | Stop MySQL or deny app DB connection | Ledger mutations fail closed; no in-memory financial fallback in production; health/readiness distinguishes app liveness from DB readiness | API error, logs, no phantom transfer |
| Duplicate transfer retry | Submit same principal/key/payload twice | One transfer and one ledger posting; retry returns original result | Same transfer ID/reference and one balanced posting |
| Idempotency payload conflict | Reuse key with different amount or destination | Request returns conflict; no second posting | Conflict response and unchanged balances |
| Insufficient funds | Transfer greater than available after holds | Transaction rolls back; no transfer or ledger entries | Unchanged balance and integrity check |
| Reversal pending | Spend/hold recipient funds before reversal | Transfer enters REVERSAL_PENDING; original posting remains; operator can review and resolve after funds are available | Transfer status, compensating posting after successful resolution |
| Outbox backlog | Stop event dispatcher (not implemented in current app) | Alert on oldest unpublished event; resume dispatcher without duplicate side effects | Outbox age/count and consumer idempotency |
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

The outbox writer exists, but a dispatcher/consumer is not implemented. The pending-reversal state can be set by the ledger service; operational queue resolution needs an explicit, audited workflow. Do not mark those drills passed until those components are implemented.
