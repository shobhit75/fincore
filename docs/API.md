# Canonical operator API

The canonical application currently exposes a tRPC API at `/api/trpc` in `fincore-completed/`. This page documents the implemented procedures; it is not a claim that a REST gateway exists.

All `ledger.*` procedures require an authenticated administrator session. Unauthenticated requests are rejected; non-admin users are forbidden. The transfer principal is derived from the authenticated server context.

| Procedure | Type | Input | Purpose |
|---|---|---|---|
| `ledger.integrity` | query | none | Recomputes posted-entry debit/credit integrity and pending outbox count |
| `ledger.balance` | query | `{ walletId }` | Returns ledger, held and available balances |
| `ledger.statement` | query | `{ walletId }` | Returns wallet posting lines and current balances |
| `ledger.transfers` | query | none | Lists persisted transfers |
| `ledger.transfer` | mutation | `{ idempotencyKey, sourceWalletId, destinationWalletId, amount, reason? }` | Creates a balanced internal wallet transfer |
| `ledger.getTransfer` | query | `{ id }` | Reads by transfer ID or reference |
| `ledger.cancel` | mutation | `{ id }` | Cancels only PENDING/PROCESSING transfers |
| `ledger.reverse` | mutation | `{ id, reason }` | Posts a compensating reversal or marks reversal pending |
| `ledger.hold` | mutation | `{ walletId, amount, reason? }` | Places an available-balance hold |
| `ledger.releaseHold` | mutation | `{ id }` | Releases an active hold |

## Read-only Risk and Payment Operations procedures

These procedures are available only to authenticated administrators:

| Procedure | Type | Input | Purpose |
|---|---|---|---|
| `risk.assessments` | query | none | Returns up to 100 rule-versioned heuristic assessments derived from persisted internal transfers |
| `operations.snapshot` | query | none | Returns internal transfer summary, reversals, active holds, integrity status and recent transactional outbox metadata |

Risk score uses five explainable features: recent source-wallet velocity, amount relative to the source wallet's recent median, first-observed destination, recent cancelled/reversal activity, and UTC off-hours. Rule version is `RV-2026.12-demo`. A score is a review signal only; it does not authorize, block, or declare a transfer fraudulent. The current dataset does not contain customer identity, device/IP, external beneficiary, provider decline, or chargeback telemetry.

Payment Operations maps only the internal wallet ledger. The outbox rows are durable events waiting for a dispatcher. They are not evidence of a webhook being delivered. Provider rails, signature verification, settlement and external refunds/disputes are not connected.

## Posting rules

- Money is accepted as decimal text with at most four fractional digits; database storage is `DECIMAL(20,4)`.
- Source and destination must differ and both accounts must be active.
- A posting requires at least two positive entries and equal debit/credit totals.
- Wallet available balance is ledger balance minus active holds.
- A successful internal transfer writes the transfer, balanced ledger entries, idempotency result and outbox event in one SQL transaction.
- An idempotency key is unique within an authenticated principal. The same key and same normalized payload returns the original response; a changed payload conflicts.
- Reversals create a new compensating posting. They never rewrite original ledger entries.

## Operational endpoints

- `GET /api/health` — liveness response. It does not currently prove database readiness.
- tRPC ledger queries — administrator-only readiness and accounting evidence.

## OpenAPI / Swagger / Postman status

The identity/core REST prototype has an [OpenAPI 3.1 specification](../fincore%20(1)/openapi/openapi.yaml) and a [Postman collection](../fincore%20(1)/postman/FinCore.postman_collection.json). Run that API separately on port 3001 and open `http://localhost:3001/openapi/openapi.yaml`; import the YAML into Swagger UI / Swagger Editor for interactive endpoint exploration, or import the Postman collection for request execution. The Postman collection's default base URL is `http://localhost:3001/api/v1`.

Those artifacts describe Project 2's REST prototype, not the canonical tRPC ledger interface. A versioned REST gateway plus generated OpenAPI/Swagger UI and an end-to-end Postman collection for the canonical ledger are still integration work. Do not use the Project 2 collection as evidence that ledger procedures are REST endpoints.
