# Runbook — Payment failure

## Signal

A payment intent shows `Failed`, the provider event is rejected, or the `payment-events` worker is delayed beyond its normal latency.

## Safe response

1. Open the payment intent and confirm the provider reference, amount, currency, and current internal status.
2. Open the webhook inbox and verify the event signature and event age. Do not replay an event with an invalid signature.
3. If the event is valid but the worker failed, retry the job once. The handler must remain idempotent and must not post twice.
4. If the provider and internal states disagree, raise a reconciliation exception. Correct the ledger only through a new approved posting; never edit history in place.
5. Record the provider response, operator decision, and retry result in the audit log.

## Escalate when

The provider reports success while no internal record exists, the amount/currency differs, retries enter the dead-letter queue, or the failure repeats after an idempotent retry.
