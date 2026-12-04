# ADR 0008: Audited dead-letter recovery

- **Status:** Implemented in Phase 9; pending CI and review
- **Date:** 2026-12-04

## Context

Phase 8 introduced bounded outbound delivery retries and a dead-letter state for permanent/exhausted failures. Operators could see dead-letter counts and sanitized failure codes, but could not safely requeue a corrected event. A manual database update would bypass actor attribution and the recovery reason, and could race a worker or accidentally mutate published events.

## Decision

1. Add `outbox_delivery_actions` through migration `0008_outbox_recovery_audit.sql`.
2. Store an append-only record for each successful recovery action: outbox event ID, authenticated administrator ID, action type, required reason, previous attempt count, previous sanitized error code and creation time.
3. Expose requeue only through administrator-protected `operations.requeueDeadLetter`. The actor is derived from the verified tRPC context; caller-supplied actor IDs are not accepted.
4. Validate the event ID and require a reason between 3 and 255 characters.
5. In one MySQL transaction, lock the target outbox row with `SELECT ... FOR UPDATE`. Requeue only if `published_at IS NULL` and `dead_lettered_at IS NOT NULL`.
6. Append the recovery audit record and reset `attempt_count` to zero, set `next_attempt_at` to now, clear lease fields, clear last error and clear dead-letter state. Preserve the original outbox event ID and payload.
7. Reject missing, already-requeued, pending and published events. A repeated requeue request cannot append a second action unless the event has failed and become dead-lettered again.
8. The customer/operations UI asks for explicit confirmation and a human-readable reason before sending the operation.

## Security and correctness properties

- Only a verified administrator can request requeue.
- The audit actor comes from server-side context, never request input.
- The target event is row-locked and status-checked inside the transaction.
- Event state reset and audit insert commit or roll back together.
- The stable event ID is retained so a receiver can deduplicate an event that may have been accepted before a previous delivery acknowledgement was lost.
- Requeue does not claim receiver health, payment settlement or exactly-once delivery.

## Consequences and limits

- Recovery actions are queryable from the append-only audit table; this phase does not add a full audit-history viewer/export.
- It does not support editing event payloads, requeueing published events, bulk requeue or retrying pending events early.
- Operators must correct receiver/configuration causes before requeue. Repeating a permanent failure will dead-letter again.
- Delivery remains at-least-once and receiver-side signature verification and idempotency are mandatory.
- No payment provider, bank rail, inbound webhook verifier, settlement, refund or dispute workflow is added.
