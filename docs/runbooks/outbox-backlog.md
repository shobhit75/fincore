# Runbook: transactional outbox backlog and signed webhook delivery

FinCore writes canonical `outbox_events` in the same SQL transaction as ledger postings. The existing worker projects those events into two independent durable queues:

- `outbox_deliveries`: in-app customer notifications.
- `outbox_webhook_deliveries`: optional signed external HTTP deliveries.

Both queues are processed by the same `worker` Compose service. Do not add a second dispatcher or manually update `published_at`, queue status, leases or attempt counters.

## First checks

1. Confirm the database is reachable and migrations are current. `/api/ready` reports the internal and webhook pending/dead-letter counts, dispatcher enabled/disabled state and shared worker heartbeat.
2. Confirm the `worker` container is running and inspect its structured batch/error logs. Worker logs intentionally omit payloads, signing secrets, target URLs and raw receiver response bodies.
3. Use administrator-only tRPC `operations.outboundWebhookDeliveries` to inspect webhook delivery metadata. It returns event ID/type, aggregate ID, status, attempts, next attempt, stable error code and timestamps, never the event payload or destination.
4. Inspect the receiver's logs using the stable `X-FinCore-Event-Id`. The delivery attempt header is diagnostic only; it is not an idempotency key.

## Enable signed delivery

Outbound delivery is disabled unless `FINCORE_OUTBOX_ENABLED=true`. Configure these values on the worker via the deployment secret/configuration store:

- `FINCORE_OUTBOX_WEBHOOK_URL`: operator-controlled HTTPS URL in production. URL credentials, query parameters and fragments are rejected. Event payloads cannot select or alter the target. Redirects are not followed.
- `FINCORE_OUTBOX_SIGNING_SECRET`: at least 32 UTF-8 bytes; never put it in the browser or logs.
- Optional bounded controls: `FINCORE_OUTBOX_POLL_INTERVAL_MS`, `FINCORE_OUTBOX_BATCH_SIZE`, `FINCORE_OUTBOX_MAX_ATTEMPTS`, `FINCORE_OUTBOX_LEASE_MS`, `FINCORE_OUTBOX_REQUEST_TIMEOUT_MS`. The lease must cover all bounded concurrent request waves plus a five-second margin.

Events already marked published before the opt-in webhook projection was enabled are not backfilled automatically. Enable it before the event stream that must be forwarded. Do not replay old financial events into a receiver without a reviewed backfill plan.

## Retry and dead-letter policy

The worker retries network/timeout failures and HTTP 408, 425, 429 and 5xx with exponential backoff capped at one hour. Other non-2xx responses, including redirects, are permanent failures. A worker crash during its final allowed attempt is recovered into dead letter after its lease expires. Every state transition is guarded by a fresh per-attempt lease token; an expired worker cannot overwrite a later worker's result.

Dead-letter rows are not retried automatically. An administrator can call tRPC `operations.retryOutboundWebhookDeadLetter({ deliveryId, note })` after confirming the receiver issue is repaired. The note is mandatory. The requeue and audit event commit atomically; the audit record preserves the actor, stable event ID/type/aggregate, previous attempt count and previous error code. Never retry merely to clear a dashboard counter.

## Receiver contract and delivery semantics

The worker signs the exact string `timestamp.eventId.eventType.rawPayload` with HMAC-SHA256. It sends:

- `X-FinCore-Event-Id` — stable event identifier and receiver idempotency key.
- `X-FinCore-Event-Type` — event type.
- `X-FinCore-Timestamp` — Unix timestamp in seconds.
- `X-FinCore-Signature` — `t=<timestamp>,v1=<hex HMAC-SHA256>`.
- `X-FinCore-Delivery-Attempt` — attempt number for diagnostics.

Delivery is at-least-once, not exactly-once. The receiver must verify the HMAC using a constant-time comparison, reject timestamps outside its replay window, deduplicate the stable event ID durably before applying side effects, and return 2xx only after acceptance is durable. The same event may be delivered again after a worker crash or lost acknowledgement.

## Test-only receiver integration fixture

The canonical app does not currently ship a production receiver. The isolated fixture at `fincore-completed/server/test-support/signed-webhook-receiver.ts` exists only to verify the outbound contract in automated tests; it is not imported by the API or worker and must not be deployed or used as a live endpoint.

Run it from the repository root after applying the normal test migrations:

```sh
cd fincore-completed
pnpm test -- server/outbox-webhook.receiver.integration.test.ts
```

The integration suite creates a uniquely named disposable InnoDB receiver table and removes it in teardown. It covers valid HMAC acceptance, replay-window rejection, altered payloads, same-ID duplicate delivery, conflicting reuse of an event ID, and sender retry after receiver HTTP 503. The passing test demonstrates the sender/receiver contract in this controlled fixture; it does not certify a third-party receiver or replace a production receiver's security review.

## Recovery rules

- Preserve event IDs, aggregate IDs and raw payload bytes.
- Never manually clear a lease or change attempt counts to force a retry.
- Do not mark a delivery succeeded based on a receiver log screenshot; use the receiver's durable event-ID record and the delivery's lease-protected status.
- Keep the in-app notification queue and signed webhook queue separate during investigation. A notification success does not imply external delivery success.
- Escalate repeated dead letters, signature failures, receiver-side duplicate side effects or unexpected destination changes before further replay.
