# Canonical FinCore API

The canonical application exposes two authenticated administrator interfaces over the same MySQL-backed ledger services:

- **tRPC** at `/api/trpc`, used by the React operator console.
- **REST v1** at `/api/v1`, documented by OpenAPI 3.1 and callable from Swagger UI and Postman.

Both interfaces use the canonical signed platform session. The REST facade accepts the session cookie or a bearer token in the `Authorization` header. All ledger/risk/operations routes require the administrator role.

## Swagger and OpenAPI

- Swagger UI: `http://localhost:3000/api/docs/`
- OpenAPI 3.1 JSON: `http://localhost:3000/api/docs/fincore-ledger.openapi.json`
- Spec source: `fincore-completed/openapi/fincore-ledger.openapi.json`

Swagger UI is served from a pinned public CDN; the OpenAPI JSON is served by the application itself.

## Postman

Import:
- `fincore-completed/postman/FinCore-Ledger-Operations.postman_collection.json`
- `fincore-completed/postman/FinCore-Local.postman_environment.json`

Set `baseUrl` to the app base address and `sessionToken` to a valid administrator session token. The collection includes wallet balance/statement/hold operations, transfer creation and reversal, Risk assessments and the Operations snapshot. Change `idempotencyKey` before each new transfer; reuse the same key and identical body only when retrying the same uncertain request.

## REST endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/ledger/wallets/{walletId}/balance` | Wallet ledger, held and available balance |
| GET | `/api/v1/ledger/wallets/{walletId}/statement` | Posted statement lines |
| GET | `/api/v1/ledger/transfers` | List internal transfers |
| POST | `/api/v1/ledger/transfers` | Create a transfer; requires `Idempotency-Key` header |
| GET | `/api/v1/ledger/transfers/{id}` | Get transfer by ID or reference |
| POST | `/api/v1/ledger/transfers/{id}/reversals` | Create a compensating reversal |
| GET | `/api/v1/ledger/holds` | List holds |
| POST | `/api/v1/ledger/wallets/{walletId}/holds` | Place a hold |
| DELETE | `/api/v1/ledger/holds/{id}` | Release an active hold |
| GET | `/api/v1/risk/assessments` | Read-only derived risk assessments |
| GET | `/api/v1/operations/snapshot` | Internal Payment Operations snapshot |

Every successful REST response is wrapped in `{ "data": ... }`; errors are wrapped in `{ "error": { "code", "message" } }`.

## tRPC procedures

All canonical `ledger.*`, `risk.assessments` and `operations.snapshot` procedures require an authenticated administrator.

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
| `ledger.holds` | query | none | Lists wallet holds |
| `ledger.releaseHold` | mutation | `{ id }` | Releases an active hold |
| `risk.assessments` | query | none | Returns up to 100 read-only risk assessments |
| `operations.snapshot` | query | none | Returns internal transfer, holds, integrity and outbox summary |

## Risk model boundary

Risk score uses five explainable features: recent source-wallet velocity, amount relative to the source wallet's recent median, first-observed destination, recent cancelled/reversal activity, and UTC off-hours. Rule version is `RV-2026.12-demo`. A score is a review signal only; it does not authorize, block, or declare a transfer fraudulent. The current dataset does not contain customer identity, device/IP, external beneficiary, provider decline, or chargeback telemetry.

## Payment Operations boundary

Payment Operations maps only the internal wallet ledger. Outbox rows are durable events awaiting a dispatcher; they are not evidence of webhook delivery. Provider rails, signature verification, settlement and external refunds/disputes are not connected.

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
- The app's health endpoint is not a readiness or settlement guarantee.
