# Runbook: transactional outbox backlog

The ledger writes outbox rows in the same SQL transaction as successful transfers and reversals. A dispatcher is not yet implemented.

Until a dispatcher exists:
- Treat unpublished outbox rows as pending work, not proof of delivery.
- Do not manually mark events published.
- Preserve event IDs and aggregate IDs during investigation.
- Before implementing replay, make consumers idempotent by event ID and aggregate/version.
- Track oldest unpublished event age, attempts, failure reason and dead-letter state.
- Close this runbook only after replay and duplicate-delivery tests pass.
