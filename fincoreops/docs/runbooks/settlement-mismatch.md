# Runbook — Settlement mismatch

## Signal

A reconciliation item reports a missing record, duplicate provider record, or an amount, currency, or status mismatch.

## Safe response

1. Open the reconciliation exception and compare internal and provider references.
2. Confirm whether the provider event is present in the webhook inbox. Fetch or replay a valid missing event; do not fabricate a posting.
3. For amount, currency, or status differences, hold the exception for investigation and attach provider evidence.
4. If a correction is approved, create a new posting through the Project 3 posting service. Do not mutate the original transaction.
5. Resolve the exception only after a fresh reconciliation run matches both sides.

## Escalate when

A provider record is missing internally, a duplicate provider record could affect settlement, or the settlement amount differs from the approved transaction amount.
