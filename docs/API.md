# Canonical FinCore API

The canonical application exposes customer and administrator APIs over the same MySQL-backed ledger services:

- **tRPC** at `/api/trpc`, used by the React operator console and customer procedures.
- **REST v1** at `/api/v1`, documented by OpenAPI 3.1 and callable from Swagger UI and Postman.

Both APIs use the canonical signed platform session. REST accepts the session cookie or a bearer token in the `Authorization` header. Customer routes derive the user ID from the verified server-side session and require a customer role. Ledger, Risk and Operations administration routes remain administrator-only.

## Swagger and OpenAPI

- Swagger UI: `http://localhost:3000/api/docs/`
- OpenAPI 3.1 JSON: `http://localhost:3000/api/docs/fincore-ledger.openapi.json`
- Spec source: `fincore-completed/openapi/fincore-ledger.openapi.json`

Swagger UI is served from a pinned public CDN; the OpenAPI JSON is served by the application itself.

## Postman

Import:
- `fincore-completed/postman/FinCore-Ledger-Operations.postman_collection.json`
- `fincore-completed/postman/FinCore-Local.postman_environment.json`

Set `baseUrl` to the app base address and `sessionToken` to a valid administrator session token for the administrator folder. The **Customer Wallet API** folder overrides auth with `customerSessionToken`; set this to a real signed-in customer session, then provide that customer's `customerWalletId` and a destination `customerBeneficiaryWalletId`. For the session-management requests, copy an active `sessionId` from **List my active sessions** into `customerSessionId` before using **Revoke another session**. The collection includes customer wallet, balance, statement and beneficiary operations plus customer transfer. Change `customerIdempotencyKey` before each new customer transfer; reuse the same key and identical body only when retrying the same uncertain request. The admin folder continues to cover ledger, holds, reversal, Risk and Operations.

## REST endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/customer/wallets` | List only the signed-in customer's assigned wallets |
| GET | `/api/v1/customer/transfers` | List transfers involving the signed-in customer's owned wallets |
| GET | `/api/v1/customer/wallets/{walletId}/balance` | Read an owned wallet balance |
| GET | `/api/v1/customer/wallets/{walletId}/statement` | Read an owned wallet statement |
| GET | `/api/v1/customer/beneficiaries` | List the customer's registered internal-wallet beneficiaries |
| POST | `/api/v1/customer/beneficiaries` | Register an active internal wallet as a beneficiary |
| POST | `/api/v1/customer/transfers` | Transfer from an owned wallet to a registered beneficiary; requires `Idempotency-Key` |
| GET | `/api/v1/ledger/wallets/{walletId}/balance` | Administrator wallet ledger, held and available balance |
| GET | `/api/v1/ledger/wallets/{walletId}/statement` | Administrator wallet statement lines |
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

## Customer REST access rules

The following endpoints are served by a separate router from the administrator ledger routes. The signed-in customer ID is taken only from the canonical authenticated session:

| Method | Path | Authorization and invariant |
|---|---|---|
| GET | `/api/v1/customer/me` | Returns the authenticated customer's ID, display name, email and customer role; does not expose OAuth subject/session claims |
| POST | `/api/v1/customer/logout` | Revokes the exact presented session in MySQL, then clears the HTTP-only cookie; replay of that token is rejected |
| GET | `/api/v1/customer/sessions` | Lists only the authenticated customer's active sessions and marks the current session |
| POST | `/api/v1/customer/sessions/{sessionId}/revoke` | Revokes one of the authenticated customer's other sessions; current session is excluded |
| POST | `/api/v1/customer/sessions/revoke-others` | Revokes every other active session while preserving the current request session |
| GET | `/api/v1/customer/wallets` | Lists wallets assigned to the signed-in customer |
| GET | `/api/v1/customer/transfers` | Lists only a minimal transaction summary for transfers involving the signed-in customer's wallet; returns direction and the customer's own wallet handle, not the counterparty wallet ID, ledger transaction ID, free-form reason, or idempotency key |
| GET | `/api/v1/customer/wallets/{walletId}/balance` | Requires a matching persistent wallet owner record |
| GET | `/api/v1/customer/wallets/{walletId}/statement` | Requires a matching persistent wallet owner record |
| GET | `/api/v1/customer/beneficiaries` | Lists only the signed-in customer's beneficiaries |
| POST | `/api/v1/customer/beneficiaries` | Registers an active internal wallet; cannot register one's own wallet |
| POST | `/api/v1/customer/transfers` | Requires source ownership, destination beneficiary registration, and `Idempotency-Key`; responds only with transfer ID, reference, amount and status |

The `/customer/me` endpoint returns only a minimal profile projection. OAuth login issues a signed JWT with a unique `jti` and persists its session ID, user ID, SHA-256 token hash, issue time and expiry in `auth_sessions` before setting the cookie. Authenticated non-cron requests require a matching, unrevoked and unexpired row; database failures fail closed. `POST /customer/logout` marks only the presented session revoked before reporting success and clears the browser cookie even if persistence fails. A copied token is rejected on its next request after logout. Legacy stateless browser JWTs without a persistent `jti` are rejected and require the user to sign in again after this migration is deployed.

The customer transfer-create response is also privacy-limited: it does not return source/destination wallet IDs, ledger transaction IDs, idempotency keys or the free-form reason.

The customer router rejects anonymous sessions, cron identities and administrator identities before calling wallet services. It does not accept `userId`, `principalId` or `ownerUserId` from request bodies. Customer transfer identity is constructed from the authenticated database user returned by the canonical session validator. Unknown and non-owned wallet reads use the same 404 response.

Beneficiary IDs are internal wallet handles; registering a handle does not independently verify the real-world recipient identity. Beneficiary identity verification, change/removal audit, transfer limits and risk review remain pending. These endpoints are still an educational internal-wallet simulation, not a real-money payment API.

## tRPC procedures

All canonical `ledger.*`, `risk.assessments` and `operations.*` operator procedures require an authenticated administrator. `wallet.*` customer procedures require a customer session.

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
| `operations.snapshot` | query | none | Returns internal transfer, holds, integrity and outbox delivery/dead-letter summary |
| `operations.requeueDeadLetter` | mutation | `{ eventId, reason }` | Requeues one unpublished dead-letter event; actor ID is derived from the authenticated administrator and an immutable recovery action is recorded |

## Customer wallet procedures (tRPC)

Customer procedures require the canonical authenticated session. The customer ID is always taken from the verified server context; clients cannot supply an owner ID.

| Procedure | Type | Input | Purpose |
|---|---|---|---|
| `wallet.list` | query | none | Lists only the current user's explicitly assigned wallets with balances |
| `wallet.transfers` | query | none | Lists transfers where the current user owns the source or destination wallet |
| `wallet.balance` | query | `{ walletId }` | Reads a wallet only after checking ownership |
| `wallet.statement` | query | `{ walletId }` | Reads statement lines only after checking ownership |
| `wallet.beneficiaries` | query | none | Lists the current user's registered internal-wallet beneficiaries |
| `wallet.addBeneficiary` | mutation | `{ walletId, alias }` | Registers an active internal wallet as a beneficiary; duplicate registration is idempotent |
| `wallet.transfer` | mutation | `{ idempotencyKey, sourceWalletId, destinationWalletId, amount, reason? }` | Creates a transfer only when the caller owns the source and has registered the destination as a beneficiary |

Wallet ownership is write-once in the application layer: there is no customer-facing ownership reassignment or deletion operation. Unknown and non-owned wallet reads return the same not-found result. A customer cannot register their own wallet as a beneficiary. Beneficiary registration is an explicit customer action; internal destination IDs are treated as recipient handles, not as proof of recipient identity verification.

The separate `administration.walletOwnership.assign` mutation requires the administrator role and explicitly assigns an existing wallet to an existing user. It never auto-assigns demo wallets. Operator-only ledger, risk and operations procedures remain administrator-only.

**Frontend integration:** the separate Next.js customer portal now calls the customer REST API through an allowlisted same-origin BFF proxy. The client-side customer/operations persona switch and simulated sign-in were removed; the portal derives its customer profile from the canonical signed session.

## Risk model boundary

Risk score uses five explainable features: recent source-wallet velocity, amount relative to the source wallet's recent median, first-observed destination, recent cancelled/reversal activity, and UTC off-hours. Rule version is `RV-2026.12-demo`. A score is a review signal only; it does not authorize, block, or declare a transfer fraudulent. The current dataset does not contain customer identity, device/IP, external beneficiary, provider decline, or chargeback telemetry.

## Payment Operations boundary

Payment Operations maps the internal wallet ledger and durable outbox. The canonical app now includes an opt-in generic outbound webhook dispatcher with HMAC signatures, leases, bounded retry and dead-letter tracking. This is not a payment-provider adapter: bank/payment rails, inbound provider webhook verification, settlement, external refunds and disputes remain unconnected.

## Posting rules

- Money is accepted as decimal text with at most four fractional digits; database storage is `DECIMAL(20,4)`.
- Source and destination must differ and both accounts must be active.
- A posting requires at least two positive entries and equal debit/credit totals.
- Wallet available balance is ledger balance minus active holds.
- A successful internal transfer writes the transfer, balanced ledger entries, idempotency result and outbox event in one SQL transaction.
- An idempotency key is unique within an authenticated principal. The same key and same normalized payload returns the original response; a changed payload conflicts.
- Reversals create a new compensating posting. They never rewrite original ledger entries.

## Operational endpoints

- `GET /api/health` — liveness response; process health only, independent of database availability.
- `GET /api/ready` — readiness response; returns HTTP 200 only when MySQL is reachable, the schema has reached migration 0008, and the outbox plus recovery-audit tables can be inspected. Returns HTTP 503 when a required database/schema check is unavailable.
- The readiness response reports outbox as `empty`, `pending`, `dead_lettered`, `pending_and_dead_lettered`, or `unavailable`. Pending/dead-lettered state is operational information, not a readiness outage; inability to query the outbox is not healthy.
- Both probe endpoints set `Cache-Control: no-store`. Neither endpoint is a settlement guarantee.


## Persistent session lifecycle — Phase 5

- Migration: `fincore-completed/drizzle/0006_auth_sessions.sql`.
- Each interactive OAuth session has a random JWT `jti`; MySQL stores its owner, SHA-256 hash of the complete signed token, issue/expiry timestamps and optional revocation timestamp/reason.
- The database row is inserted before the session cookie is issued. If persistence is unavailable, OAuth login fails rather than creating an untracked browser session.
- Every authenticated non-cron request must match the JWT ID, authenticated database user and exact token hash, and the row must be unrevoked and unexpired.
- Customer logout revokes only the current cookie/bearer session. It does not revoke other devices or sessions for the same user.
- Existing browser JWTs without a persistent session record are intentionally rejected after rollout; users must complete OAuth login again.
- This is session revocation for the canonical FinCore API. The separate legacy identity prototype still has its own outstanding persistence work.


## Customer session management — Phase 6

- `GET /api/v1/customer/sessions` returns at most 25 active sessions for the authenticated user. The current request session is marked with `isCurrent`. The API never returns token hashes or signed credentials.
- `POST /api/v1/customer/sessions/{sessionId}/revoke` revokes one other active session only when its `user_id` matches the caller. The current session is deliberately excluded; use `POST /customer/logout` to end it.
- `POST /api/v1/customer/sessions/revoke-others` revokes all other active sessions but preserves the exact request session. Devices are denied on their next authenticated API request.
- Unknown, expired, already-revoked and foreign session IDs do not reveal another customer's session state.
- The security screen displays issue and expiry times only. Device fingerprints, IP addresses and location are not collected by this feature, so the UI does not pretend to identify a device or geographic location.
- MySQL mutations are user-scoped and use parameterized SQL. Missing database access fails closed.


## Runtime readiness probe

`GET /api/ready` reports three checks without returning SQL errors, connection strings, table contents or internal event counts:

- `database`: `ok` only after `SELECT 1` succeeds.
- `migrations`: `current` only when the Drizzle migration ledger has reached migration 0008 (outbox recovery audit schema); otherwise `behind` or `unavailable`.
- `outbox`: `empty`, `pending`, `dead_lettered` or `pending_and_dead_lettered`; `unavailable` if the query cannot be completed.

The top-level status is `ready` (HTTP 200) only when database and migration checks pass and the outbox can be inspected; otherwise it is `not_ready` (HTTP 503). Pending or dead-lettered events do not fail readiness because they are durable queue/operations states. The probe does not claim remote webhook delivery.


## Transactional outbox delivery — Phase 8

- Migration: `fincore-completed/drizzle/0007_outbox_delivery.sql`. It adds delivery attempt count, next-attempt time, lease expiry/token, sanitized last-error code and dead-letter timestamp.
- The worker is disabled by default. Enable it only by setting `FINCORE_OUTBOX_ENABLED=true` and configuring `FINCORE_OUTBOX_WEBHOOK_URL` and `FINCORE_OUTBOX_SIGNING_SECRET` as server-only environment values. Do not expose the secret to a frontend or commit a populated environment file.
- Production targets must use HTTPS. The target is operator-configured, is not derived from event payloads, and may not include URL credentials/query/fragment. Redirects are not followed. HTTP loopback is allowed only outside production for local tests.
- Each outbound request carries `X-FinCore-Event-Id`, `X-FinCore-Event-Type`, `X-FinCore-Timestamp`, `X-FinCore-Signature` and `X-FinCore-Delivery-Attempt`. The signature is HMAC-SHA256 over `timestamp.eventId.eventType.rawPayload`; consumers must verify the signature and timestamp with the shared secret.
- Delivery is **at-least-once**, not exactly-once. A worker can lose its lease or crash after a receiver accepted a message but before MySQL records publication. Consumers must deduplicate on the stable `X-FinCore-Event-Id` before applying side effects.
- The worker claims rows with MySQL row locks and `SKIP LOCKED`, assigns a random lease token, and uses that token on completion/failure updates so an expired worker cannot overwrite newer state. Batches run in waves of at most five requests and the configured lease must cover the bounded request timeout window.
- Network errors, timeouts, HTTP 408/425/429 and 5xx responses use exponential backoff (capped at one hour). Permanent non-2xx responses, including unexpected redirects, dead-letter the event immediately. Exhausted attempt budgets dead-letter events, including a worker crash after the final claim expires.
- Only stable error codes such as `HTTP_503` or `NETWORK_ERROR` are persisted; raw remote response text, payloads, signing secret and target URL are not logged by the worker.
- This is a generic outbound webhook transport for internal events. No receiver endpoint, external payment provider, inbound signature verification, settlement, refund/dispute workflow or provider reconciliation is implemented by this phase.


## Dead-letter recovery — Phase 9

The administrator-only `operations.requeueDeadLetter` mutation accepts an outbox event ID and a required recovery reason. It does not accept an actor ID: the action is attributed to the verified administrator in server context.

The operation succeeds only for an unpublished event currently in `DEAD_LETTER`. Within one MySQL transaction it locks the event row, records an immutable `outbox_delivery_actions` entry with actor, reason, prior attempt count and prior sanitized error code, then clears the dead-letter/lease state and resets the attempt budget. It preserves the original outbox event ID so downstream receivers can deduplicate repeated delivery.

Published, pending, missing or otherwise ineligible events cannot be requeued. Requeue is an operator action, not a guarantee that the receiver is healthy. Delivery remains at-least-once and receiver-side idempotency is mandatory.
