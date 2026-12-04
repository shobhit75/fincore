# Assessment 08 — Payments and Reconciliation Integrations

## Scope

FinCore Project 4 connects the payment domain to sandbox providers and keeps provider events consistent with the internal ledger. The console in this project is an operator-facing synthetic sandbox: it demonstrates the control surfaces, state transitions, audit context, and failure handling expected before wiring the Express/TypeScript services to a real approved test provider.

## Integration boundaries

Payment intents, provider webhooks, refunds, disputes, reconciliation, sandbox notifications, outgoing webhooks, the outbox publisher, and queue workers belong to this project. Ledger posting rules remain in Project 3. Identity and permissions remain in Project 2. Risk scoring remains in Project 5. The application uses synthetic records in Preview and does not move real money.

## Event invariants

Provider webhook signatures are validated before processing. A duplicate event is acknowledged but does not create a second financial effect. Payment events are idempotent and are safe to replay after a worker crash. Refund totals cannot exceed the original payment and each refund request carries an idempotency key. Disputes preserve every transition through OPEN, UNDER_REVIEW, RESOLVED, or REJECTED. Reconciliation treats missing records, amount/currency/status mismatches, and duplicate provider records as explicit exceptions rather than silently correcting history.

## Queue and outbox behavior

The planned queues are `payment-events`, `notifications`, `risk-analysis`, `reconciliation`, `statements`, and `webhooks`. An outbox event becomes delivered only after the queue accepts it. Workers use exponential backoff, dead-letter handling, graceful shutdown, and idempotent handlers. Manual retry is permissioned and audited. Provider credentials remain environment-only and must be redacted from logs.

## Operator evidence

The console provides synthetic controls for successful payments, duplicate webhooks, refunds, worker failures, provider settlement, and reconciliation mismatches. It displays verification status, provider references, attempts, queue latency, retry counts, dispute evidence counts, and reconciliation comparison values. Detail drawers surface the record's audit context and the next safe workflow action.

## Production follow-up

Replace the synthetic state layer with Drizzle-backed records for `payment_intents`, `refunds`, `disputes`, `dispute_events`, `dispute_evidence`, `providers`, `provider_events`, `webhook_deliveries`, `reconciliation_runs`, `reconciliation_items`, and `job_executions`. Add signed webhook HTTP handlers under `/api/v1/webhooks/:provider`, provider adapters, posting-service calls, BullMQ processors, and Jest/Supertest coverage for duplicate events, invalid signatures, out-of-order events, Redis outage after commit, mid-job worker failure, over-refund rejection, and settlement mismatch.
