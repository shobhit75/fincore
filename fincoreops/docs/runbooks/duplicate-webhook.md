# Runbook — Duplicate webhook

## Signal

The webhook inbox marks an event `Duplicate` or the provider delivers the same provider event ID more than once.

## Safe response

Acknowledge the duplicate delivery without creating a second posting. Confirm the provider-scoped event ID is the same, inspect the original processing result, and verify that the associated payment/refund/dispute has only one financial effect. Replay only when the original attempt failed before the idempotent state was recorded; replay must pass signature and timestamp checks. Leave an audit note with the original event ID and operator identity.

## Escalate when

Two different provider event IDs describe the same financial movement, payloads differ for one event ID, or the duplicate appears to have created a second ledger transaction.
