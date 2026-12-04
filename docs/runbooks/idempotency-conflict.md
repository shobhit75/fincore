# Runbook: duplicate or conflicting transfer request

- Same principal + same idempotency key + same normalized payload: return the original response; do not post again.
- Same principal + same key + different normalized payload: reject with conflict; do not overwrite the original request record.
- If a client times out, retry with the original key and identical body. Do not mint a new key until the original request's outcome is known.
- Verify one transfer row, one original ledger transaction, balanced entries and one durable outbox event.
- Escalate duplicate postings or mismatched idempotency responses as financial-integrity incidents.
