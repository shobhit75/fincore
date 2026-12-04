# Runbook: database outage

1. Confirm the outage using the application logs and MySQL health check. The current `/api/health` endpoint is liveness only; do not infer database readiness from it.
2. Stop traffic to ledger mutations or put the operator console into maintenance mode.
3. Check MySQL availability, connection limits, storage, credentials, TLS and network policy.
4. Do not switch production traffic to the in-memory demo adapter. Production code is expected to fail closed when `DATABASE_URL` is absent.
5. Restore service or fail over to a verified replica. Check transaction log recovery and migration version.
6. Re-run ledger integrity and inspect idempotency records before reopening writes.
7. Reconcile external provider statements before retrying any transfer whose commit outcome was unknown.
8. Record incident ID, timeline, affected request IDs, data-loss assessment and preventive action.
