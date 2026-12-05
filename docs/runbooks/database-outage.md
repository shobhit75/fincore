# Runbook: database outage

1. Confirm the outage using the application logs and MySQL health check. The current `/api/health` endpoint is liveness only; do not infer database readiness from it.
2. Stop traffic to ledger mutations or put the operator console into maintenance mode.
3. Check MySQL availability, connection limits, storage, credentials, TLS and network policy.
4. Do not switch production traffic to the in-memory demo adapter. Production code is expected to fail closed when `DATABASE_URL` is absent.
5. Restore service or fail over to a verified replica. Check transaction log recovery and migration version.
6. Re-run ledger integrity and inspect idempotency records before reopening writes.
7. Reconcile external provider statements before retrying any transfer whose commit outcome was unknown.
8. Record incident ID, timeline, affected request IDs, data-loss assessment and preventive action.


## Recovery verification

The canonical CI stack runs a disposable fault-injection drill after the initial `/api/ready` and worker-heartbeat check:

1. It inserts a uniquely named canary row into the disposable `users` table.
2. It stops and starts the MySQL Compose service without deleting its named volume. `/api/ready` must return HTTP 503 with `database: UNAVAILABLE` during the outage, then return HTTP 200 after recovery.
3. It verifies that the same application and worker containers remain running, that the canary row survived the database restart, and that the outbox worker publishes a newer heartbeat.
4. It disconnects the API container from the database network, checks readiness from inside the still-running API container, reconnects it and verifies readiness recovers.
5. It repeats the network partition for the separate outbox worker and verifies its heartbeat advances after reconnection.

This verifies service/container-level restart and network recovery on one disposable Docker host. It is not a multi-host failover, storage-loss, replica-promotion or formal RPO/RTO test. A lost database connection during a write has an unknown commit outcome: do not blindly replay it with a new idempotency key. Check the original idempotency record and transfer state before deciding whether to retry.
