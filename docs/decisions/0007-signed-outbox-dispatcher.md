# ADR 0007: Opt-in signed transactional outbox dispatcher

- **Status:** Implemented in Phase 8; pending CI and review
- **Date:** 2026-12-04

## Context

The canonical ledger writes outbox events in the same SQL transaction as internal ledger postings. Before this phase, those rows were durable records only: no worker claimed them, delivered them, retried transient failures or marked permanent failures for operator review. A durable outbox row is not evidence that a receiver got the event.

## Decision

1. Extend `outbox_events` through migration `0007_outbox_delivery.sql` with:
   - `attempt_count`
   - `next_attempt_at`
   - `locked_until`
   - `lease_token`
   - `last_error`
   - `dead_lettered_at`
   - an index over delivery due-state fields.
2. Add an opt-in worker. It does not make outbound requests unless `FINCORE_OUTBOX_ENABLED=true`.
3. The worker uses one operator-configured `FINCORE_OUTBOX_WEBHOOK_URL`. Event payloads cannot change the destination. Production requires HTTPS. URL credentials, query strings and fragments are rejected; redirects are not followed.
4. The worker uses `FINCORE_OUTBOX_SIGNING_SECRET` (minimum 32 UTF-8 bytes) to HMAC-SHA256 sign the exact string `timestamp.eventId.eventType.rawPayload`. It sends the event ID/type, timestamp, signature and attempt number as request headers.
5. Claim due events with a MySQL transaction, `FOR UPDATE SKIP LOCKED`, and a fresh random lease token per event. Complete/fail updates must match that lease token so an expired worker cannot overwrite a newer worker's state.
6. Deliver bounded batches in waves of at most five concurrent requests. The configured lease must cover the worst-case request timeout of all waves plus a margin.
7. Retry network errors/timeouts and HTTP 408, 425, 429 and 5xx with exponential backoff capped at one hour. Permanent non-2xx responses (including redirects) are dead-lettered immediately.
8. Apply a maximum attempt budget. If a worker crashes during its final permitted attempt, the event is dead-lettered when its lease expires rather than remaining permanently ineligible.
9. Persist only stable error codes, not arbitrary remote response text. Never log event payloads, HMAC secrets or target URLs.
10. Update the operations read model and UI to show pending/dead-letter counts, attempt counts, sanitized last errors and enabled/disabled worker configuration.
11. Make readiness require migration 0007 and report pending/dead-lettered outbox states without exposing payloads or counts in the public readiness response.

## Delivery semantics

Delivery is **at-least-once**. A remote receiver can accept a request and the worker can crash or lose its database lease before it records `published_at`. The worker may therefore send the same event again. Consumers must:
- verify the HMAC signature and timestamp using the shared secret,
- reject stale timestamps under their replay policy,
- deduplicate by the stable `X-FinCore-Event-Id` before performing side effects,
- return a successful 2xx only after the event has been durably accepted.

This design does not claim exactly-once delivery.

## Operational controls

The worker is disabled by default. Operators must configure the endpoint and signing secret through their deployment's secret management system. The worker should be enabled only after a receiver has been implemented and its signature validation, replay handling and idempotency behavior have been independently tested.

Readiness can be `ready` while the outbox has pending or dead-lettered rows: these are observable queue states, not proof that the external service is healthy. An unqueryable outbox or unavailable database makes readiness fail.

## Scope boundaries

- This is generic outbound event transport, not a payment-provider adapter or bank rail.
- No inbound webhook endpoint, provider signature verification, payment authorization, settlement, refunds, disputes or external reconciliation is added.
- No automatic dead-letter replay endpoint or operator repair UI is included in this phase.
- Event retention, encryption at rest, secret rotation, outbound network allowlisting and external receiver SLOs remain deployment/operations responsibilities.
- The project remains an educational internal-wallet sandbox, not production-safe by default and not approved for real-money processing.
