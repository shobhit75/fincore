# Canonical FinCore API

The canonical application exposes customer and administrator APIs over the same MySQL-backed ledger services:

- **tRPC** at `/api/trpc`, used by the React operator console and customer procedures.
- **REST v1** at `/api/v1`, documented by OpenAPI 3.1 and callable from Swagger UI and Postman.

Both APIs use the canonical signed platform session. REST accepts the session cookie or a bearer token in the Authorization header. Customer routes derive the user ID from the verified server-side session and require a customer-only role. Staff routes resolve active roles and permissions from MySQL on every request; hiding a UI control is never treated as an authorization boundary.

## Swagger and OpenAPI

- Swagger UI: `http://localhost:3000/api/docs/`
- OpenAPI 3.1 JSON: `http://localhost:3000/api/docs/fincore-ledger.openapi.json`
- Spec source: `fincore-completed/openapi/fincore-ledger.openapi.json`

Swagger UI is served from a pinned public CDN; the OpenAPI JSON is served by the application itself.

## Postman

Import:
- `fincore-completed/postman/FinCore-Ledger-Operations.postman_collection.json`
- `fincore-completed/postman/FinCore-Local.postman_environment.json`

Set `baseUrl` to the app base address and `sessionToken` to a valid administrator session token for the administrator folder. The **Customer Wallet API** folder overrides auth with `customerSessionToken`; set this to a real signed-in customer session, then provide that customer's `customerWalletId` and a destination `customerBeneficiaryWalletId`. The collection includes customer wallet, balance, statement and beneficiary operations plus customer transfer. Change `customerIdempotencyKey` before each new customer transfer; reuse the same key and identical body only when retrying the same uncertain request. The admin folder continues to cover ledger, holds, reversal, Risk and Operations.

## REST endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/customer/wallets` | List only the signed-in customer's assigned wallets |
| GET | `/api/v1/customer/transfers` | List transfers involving the signed-in customer's owned wallets |
| GET | `/api/v1/customer/wallets/{walletId}/balance` | Read an owned wallet balance |
| GET | `/api/v1/customer/wallets/{walletId}/statement` | Read an owned wallet statement |
| GET | `/api/v1/customer/beneficiaries` | List beneficiaries with PENDING, ACTIVE or REJECTED consent state |
| POST | `/api/v1/customer/beneficiaries` | Create a PENDING request for an active wallet owned by another customer |
| GET | `/api/v1/customer/beneficiary-requests` | List pending consent requests addressed to the signed-in wallet owner |
| POST | `/api/v1/customer/beneficiary-requests/{requestId}/approve` | Approve a beneficiary request for a wallet owned by the signed-in customer |
| POST | `/api/v1/customer/beneficiary-requests/{requestId}/reject` | Reject a beneficiary request addressed to the signed-in customer |
| GET | `/api/v1/customer/wallet-ownership/recovery-requests` | List recovery offers requiring the signed-in customer's confirmation |
| GET | `/api/v1/customer/wallet-ownership/history` | List ownership audit events involving the signed-in customer |
| POST | `/api/v1/customer/wallet-ownership/recovery-requests/{requestId}/confirm` | Confirm an administrator-approved wallet recovery |
| POST | `/api/v1/customer/wallet-ownership/recovery-requests/{requestId}/decline` | Decline a recovery offer with a reason |
| POST | `/api/v1/customer/wallets/{walletId}/release` | Release only an empty wallet with no active holds or in-flight transfers |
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
| GET | `/api/v1/risk/assessments` | List persisted risk assessments and their review state |
| POST | `/api/v1/ledger/transfers/{id}/risk-assessments` | Run an on-demand FastAPI assessment; requires `Idempotency-Key`; does not change transfer/ledger state |
| POST | `/api/v1/risk/assessments/{id}/review` | Record an administrator approve/reject decision with a mandatory note |
| GET | `/api/v1/operations/snapshot` | Internal Payment Operations snapshot |

Every successful REST response is wrapped in `{ "data": ... }`; errors are wrapped in `{ "error": { "code", "message" } }`.

## Customer REST access rules

The following endpoints are served by a separate router from the administrator ledger routes. The signed-in customer ID is taken only from the canonical authenticated session:

| Method | Path | Authorization and invariant |
|---|---|---|
| GET | `/api/v1/customer/me` | Returns the authenticated customer's ID, display name, email and customer role; does not expose OAuth subject/session claims |
| POST | `/api/v1/customer/logout` | Revokes the exact active session row for the authenticated user and token hash before clearing the HTTP-only cookie |
| GET | `/api/v1/customer/sessions` | Lists at most 25 active sessions owned by the authenticated customer; marks the caller's current session and never returns token hashes |
| POST | `/api/v1/customer/sessions/{sessionId}/revoke` | Revokes one other session only when it belongs to the authenticated customer; current session cannot be revoked through this route |
| POST | `/api/v1/customer/sessions/revoke-others` | Revokes every other active session for the authenticated customer while preserving the caller's current session |
| GET | `/api/v1/customer/wallets` | Lists wallets assigned to the signed-in customer |
| GET | `/api/v1/customer/transfers` | Lists only a minimal transaction summary for transfers involving the signed-in customer's wallet; returns direction and the customer's own wallet handle, not the counterparty wallet ID, ledger transaction ID, free-form reason, or idempotency key |
| GET | `/api/v1/customer/wallets/{walletId}/balance` | Requires a matching persistent wallet owner record |
| GET | `/api/v1/customer/wallets/{walletId}/statement` | Requires a matching persistent wallet owner record |
| GET | `/api/v1/customer/beneficiaries` | Lists the signed-in customer's beneficiary requests and consent state |
| POST | `/api/v1/customer/beneficiaries` | Creates a pending request bound to the current owner of another active wallet |
| GET | `/api/v1/customer/beneficiary-requests` | Lists pending requests addressed to wallets owned by the signed-in customer |
| POST | `/api/v1/customer/beneficiary-requests/{requestId}/approve` | Only the current owner of the destination wallet can grant consent |
| POST | `/api/v1/customer/beneficiary-requests/{requestId}/reject` | Only the current owner of the destination wallet can reject consent |
| GET | `/api/v1/customer/wallet-ownership/recovery-requests` | Lists recovery cases approved by a second administrator and awaiting customer confirmation |
| GET | `/api/v1/customer/wallet-ownership/history` | Lists immutable ownership history for the signed-in customer |
| POST | `/api/v1/customer/wallet-ownership/recovery-requests/{requestId}/confirm` | Confirms a recovery after the server rechecks ownership snapshot, holds and in-flight transfers |
| POST | `/api/v1/customer/wallet-ownership/recovery-requests/{requestId}/decline` | Declines a recovery offer with a mandatory reason |
| POST | `/api/v1/customer/wallets/{walletId}/release` | Releases only an empty wallet with no active holds or in-flight transfers |
| POST | `/api/v1/customer/transfers` | Requires source ownership, destination beneficiary registration, and `Idempotency-Key`; responds only with transfer ID, reference, amount and status |

The `/customer/me` endpoint returns only a minimal profile projection. Interactive OAuth logins create a `auth_sessions` row before the HTTP-only cookie is issued. The row binds the random JWT JTI to the owning database user, SHA-256 hash of the exact token, issuance time and expiry. Every customer request validates that tuple against an unrevoked, unexpired row; database failures fail closed. The older `session_revocations` table remains as a compatibility denylist for previously revoked tokens.

The `/customer/sessions` endpoint returns no token or token hash. The current session is identified by comparing the verified request JTI with the user's own active registry rows. Single-session and revoke-others actions are owner-scoped in SQL; the caller cannot revoke its own current request session through these routes. A new browser login is required for legacy stateless sessions that have no matching `auth_sessions` row.

The customer transfer-create response is also privacy-limited: it does not return source/destination wallet IDs, ledger transaction IDs, idempotency keys or the free-form reason.

The customer router rejects anonymous sessions, cron identities and administrator identities before calling wallet services. It does not accept `userId`, `principalId` or `ownerUserId` from request bodies. Customer transfer identity is constructed from the authenticated database user returned by the canonical session validator. Unknown and non-owned wallet reads use the same 404 response.

Beneficiary IDs are internal wallet handles. Adding another customer's wallet creates a PENDING request bound to the wallet's current owner; only that current owner can approve or reject it. Transfers require ACTIVE consent and revalidate both source ownership and beneficiary ownership after locking both wallet accounts. A wallet ownership release or recovery invalidates every pending/active beneficiary consent for that wallet, requiring a fresh request and approval. These controls are still an educational internal-wallet simulation, not a real-money payment API.

## tRPC procedures

All canonical `ledger.*`, `risk.*`, `operations.*` and `administration.walletOwnership.*` procedures require an authenticated administrator.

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
| `risk.assessments` | query | none | Returns up to 100 persisted risk assessments, including service failures and human-review state |
| `risk.assessTransfer` | mutation | `{ transferId, idempotencyKey }` | Calls the private FastAPI service and persists an advisory assessment |
| `risk.review` | mutation | `{ assessmentId, decision, note }` | Stores an explicit administrator APPROVED/REJECTED decision, reviewer and timestamp; does not mutate transfer state |
| `operations.snapshot` | query | none | Returns internal transfer, holds, integrity and outbox summary |

| `operations.readiness` | query | none | Returns MySQL/migration readiness, worker heartbeat and queue counts |
| `operations.paymentIntents` | query | none | Lists the safe administrator view of persisted payment intents |
| `operations.refunds` | query | none | Lists persisted customer refund outcomes |
| `operations.disputes` | query | none | Lists persisted disputes for administrator review |
| `operations.reviewDispute` | mutation | `{ disputeId, status, note }` | Moves a dispute through its permitted state machine and records an audit event |
| `operations.reconciliationRuns` | query | none | Lists persisted settlement reconciliation runs |
| `operations.reconciliationRun` | query | `{ id }` | Reads matched and exception rows for one run |
| `operations.reconcileSandbox` | mutation | `{ sourceFileName?, records[] }` | Imports a sandbox settlement batch and stores match/exception results |
| `operations.simulateSandboxPaymentEvent` | mutation | `{ paymentReference, type }` | Records and processes an HMAC-signed sandbox callback |
| `operations.outboxDeliveries` | query | none | Lists persistent in-app notification deliveries |
| `operations.retryDeadLetter` | mutation | `{ deliveryId, note }` | Requeues a dead-letter notification delivery with a mandatory audited reason |
| `operations.outboundWebhookDeliveries` | query | none | Lists signed outbound webhook delivery metadata without exposing event payloads, target URLs or signing secrets |
| `operations.retryOutboundWebhookDeadLetter` | mutation | `{ deliveryId, note }` | Requeues one dead-letter signed webhook delivery and writes an administrator audit event atomically |
| `operations.auditEvents` | query | none | Lists append-only administrator payment-operations audit events |
| `administration.walletOwnership.assign` | mutation | `{ userId, walletId, reason? }` | Assigns an unowned wallet and writes an immutable ownership event |
| `administration.walletOwnership.recoveryRequests` | query | none | Lists wallet ownership recovery cases and maker/checker state |
| `administration.walletOwnership.requestRecovery` | mutation | `{ walletId, targetUserId, reason }` | Opens a recovery case with the latest ownership-event snapshot |
| `administration.walletOwnership.approveRecovery` | mutation | `{ requestId }` | Requires a different administrator from the requester; advances to customer confirmation |
| `administration.walletOwnership.rejectRecovery` | mutation | `{ requestId, reason }` | Rejects a pending recovery with an audit reason |
| `administration.walletOwnership.events` | query | `{ walletId?, limit? }` | Lists immutable ownership audit events |

## Customer wallet procedures (tRPC)

Customer procedures require the canonical authenticated session. The customer ID is always taken from the verified server context; clients cannot supply an owner ID.

| Procedure | Type | Input | Purpose |
|---|---|---|---|
| `wallet.list` | query | none | Lists only the current user's explicitly assigned wallets with balances |
| `wallet.transfers` | query | none | Lists transfers where the current user owns the source or destination wallet |
| `wallet.balance` | query | `{ walletId }` | Reads a wallet only after checking ownership |
| `wallet.statement` | query | `{ walletId }` | Reads statement lines only after checking ownership |
| `wallet.beneficiaries` | query | none | Lists the current user's beneficiaries, including PENDING/ACTIVE/REJECTED consent state |
| `wallet.addBeneficiary` | mutation | `{ walletId, alias }` | Creates or refreshes a PENDING request for an active wallet owned by another customer |
| `wallet.beneficiaryRequests` | query | none | Lists pending requests addressed to the signed-in wallet owner |
| `wallet.approveBeneficiaryRequest` | mutation | `{ requestId }` | Allows only the current wallet owner to grant consent |
| `wallet.rejectBeneficiaryRequest` | mutation | `{ requestId }` | Allows only the current wallet owner to reject consent |
| `wallet.ownershipRecoveryRequests` | query | none | Lists wallet recovery offers requiring this customer’s confirmation |
| `wallet.ownershipHistory` | query | none | Lists ownership events involving this customer |
| `wallet.confirmOwnershipRecovery` | mutation | `{ requestId }` | Confirms a maker-checker-approved recovery after wallet/hold/transfer checks |
| `wallet.declineOwnershipRecovery` | mutation | `{ requestId, reason }` | Declines a recovery offer with a reason |
| `wallet.releaseOwnership` | mutation | `{ walletId, reason }` | Releases only an active, zero-balance wallet with no active holds or in-flight transfers |
| `wallet.transfer` | mutation | `{ idempotencyKey, sourceWalletId, destinationWalletId, amount, reason? }` | Creates a transfer only when caller owns the source and holds ACTIVE recipient consent |

Wallet ownership changes are recorded in `wallet_ownership_events`. Events are protected by MySQL BEFORE UPDATE/DELETE triggers. Initial assignment requires an administrator; recovery requires a maker-checker pair, a current ownership-history snapshot, target-customer confirmation, and no active holds or in-flight transfers. The snapshot also rejects stale A→B→A transitions. A customer may release only a zero-balance wallet with no active holds or in-flight transfers. Every release/recovery invalidates old beneficiary consent.

Migrations `0011_beneficiary_recipient_consent.sql` and `0012_wallet_ownership_recovery_audit.sql` are append-only additions after main's existing `0010_signed_webhook_outbox.sql`; earlier main migration identities remain unchanged. The migration service uses a privileged identity to apply DDL and install audit triggers, then restricts the runtime DB account to CRUD. Ownership events start recording from rollout: existing wallet-owner rows are not assigned a fabricated historical actor or timestamp during migration. Operator-only ledger, risk and operations procedures remain administrator-only.

**Frontend scope limitation:** core customer workflows in the separate Next.js portal now use the canonical customer REST API. Disputes, profile/security and operations screens remain prototypes; the canonical operator console uses the administrator tRPC API.

## Risk service and human-review boundary

- The canonical Node API calls the private FastAPI service at `RISK_SERVICE_URL` using the server-only `RISK_SERVICE_API_KEY`. Requests contain opaque customer/transfer references, exact INR decimal strings and aggregate transfer counts only.
- Calls have a four-second timeout and strict response validation. A timeout, unavailable service, invalid response or unsupported currency is persisted as `assessmentStatus=FAILED` and `reviewStatus=REQUIRES_RETRY`; it is not silently treated as APPROVE.
- An assessment is created on demand by an administrator for a persisted transfer. `Idempotency-Key` is scoped to that transfer; repeating a successful request returns the stored result.
- The MySQL `risk_assessments` table stores score, decision, reason codes, ruleset version, error code and review history. Re-assessments are separate records unless retrying a failed request with the same key.
- APPROVE maps to `NOT_REQUIRED`; REVIEW and DECLINE map to `PENDING_REVIEW`. An administrator records APPROVED or REJECTED with a mandatory note and authenticated reviewer ID.
- The score is advisory only. Assessment and review endpoints never change the transfer status, wallet balance, ledger postings or outbox events.
- Current ledger telemetry provides source-wallet transaction velocity and first-observed destination only. `failed_attempts_1h` is sent as zero because customer attempt failures are not yet persisted; device/IP, provider failures and chargeback signals are also unavailable.
- Ruleset versioning is explicit. These deterministic thresholds are demonstration heuristics, not calibrated fraud probabilities or production AML/fraud controls.

## Payment Operations boundary

Payment Operations maps the internal wallet ledger and a sandbox-only provider simulator. Timestamped HMAC callback verification, a deduplicated webhook inbox, compensating wallet refunds, dispute review, sandbox settlement reconciliation and a durable outbox worker are implemented. Outbox delivery is at-least-once into the in-app notification store; it is not evidence of a live PSP/bank settlement. No external provider rail or real-money refund/dispute network is connected.

## Posting rules

- Money is accepted as decimal text with at most four fractional digits; database storage is `DECIMAL(20,4)`.
- Source and destination must differ and both accounts must be active.
- A posting requires at least two positive entries and equal debit/credit totals.
- Wallet available balance is ledger balance minus active holds.
- A successful internal transfer writes the transfer, balanced ledger entries, idempotency result and outbox event in one SQL transaction.
- An idempotency key is unique within an authenticated principal. The same key and same normalized payload returns the original response; a changed payload conflicts.
- Reversals create a new compensating posting. They never rewrite original ledger entries.

## Operational endpoints

- `GET /api/health` — liveness response; it does not query the database.
- `GET /api/ready` — checks MySQL connectivity and migration level and reports outbox worker heartbeat plus pending/dead-letter counts. A healthy readiness response is not a settlement guarantee.


## Sandbox wallet funding

Create a customer-owned sandbox payment intent with:

`POST /api/v1/customer/wallets/{walletId}/payment-intents`

The signed customer session determines the owner. The JSON body contains an INR decimal **string** (`{"amount":"25.00"}`) and the request must include an `Idempotency-Key` header. Reusing the key with a different wallet or amount returns a conflict. The response contains a sandbox checkout reference only; it cannot collect real funds.

List the current customer's payment intents for an owned wallet with:

`GET /api/v1/customer/wallets/{walletId}/payment-intents`

The sandbox provider callback is:

`POST /api/v1/webhooks/sandbox`

It is intentionally unauthenticated by the FinCore session cookie and instead requires the raw request body plus `X-Sandbox-Timestamp` (Unix seconds) and `X-Sandbox-Signature` (`v1=<hex HMAC-SHA256>`). The signed message is `<timestamp>.<raw-body>`. Timestamps outside a five-minute window are rejected. Configure a random `SANDBOX_WEBHOOK_SECRET` on the application server and never expose it to the browser.

A `payment.succeeded` event is checked against the stored provider payment ID, payment reference, amount and currency. The event receipt, payment state, double-entry posting and transactional outbox record commit together. Duplicate event IDs are acknowledged without a second ledger credit. A mismatch is recorded as a failed inbox event and does not credit the wallet.

**Scope:** this adapter is a local educational simulator. It is not connected to a real provider, does not create a real checkout session, and is not production payment infrastructure.


## Sandbox payment operations

These routes use only the sandbox adapter. They do not connect to a payment service provider, generate a real checkout page, or collect real money.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/customer/wallets/{walletId}/payment-intents` | Create an idempotent sandbox wallet top-up intent |
| GET | `/api/v1/customer/wallets/{walletId}/payment-intents` | List the current customer's payment intents for an owned wallet |
| POST | `/api/v1/webhooks/sandbox` | Receive a raw-body, timestamped HMAC-SHA256 simulator callback |
| POST | `/api/v1/customer/payment-intents/{reference}/refunds` | Request a partial refund against a successful wallet funding |
| POST | `/api/v1/customer/payment-intents/{reference}/disputes` | Open one dispute for a successful payment |
| GET | `/api/v1/customer/refunds` | List the current customer's refund records |
| GET | `/api/v1/customer/disputes` | List the current customer's dispute history |
| GET | `/api/v1/customer/notifications` | List transactional-outbox notifications |
| POST | `/api/v1/customer/notifications/{id}/read` | Mark an owned notification as read |

The top-up request uses an INR decimal string and `Idempotency-Key`. The API derives user identity from the verified session. A successful webhook credits the wallet by debiting platform cash and crediting the wallet liability in one transaction; the webhook inbox row, payment state, balanced entries and outbox event commit together. Duplicate provider event IDs with identical bytes are acknowledged without a second posting; a duplicate event ID with different bytes conflicts.

Webhook signature headers are `X-Sandbox-Timestamp` (Unix seconds) and `X-Sandbox-Signature` (`v1=<hex HMAC-SHA256>`). The signed message is `<timestamp>.<raw-body>`. A timestamp more than five minutes from server time is rejected. Configure a random `SANDBOX_WEBHOOK_SECRET` (minimum 32 characters) on the server only.

## Refunds, disputes and operational audit

Refunds are idempotent and partial: the total successful refunds cannot exceed the original successful payment amount. A refund posts a new compensating ledger transaction (debit wallet liability, credit platform cash); it never edits the original top-up entry. If the wallet's available balance after active holds is insufficient, the refund result is persisted as failed and no posting occurs.

Customer disputes move through `OPEN → UNDER_REVIEW → RESOLVED|REJECTED`. Operators must provide a review note. Each state transition has an immutable dispute event row and an administrator audit event. A closed dispute cannot be reopened or rewritten.

Administrator-only operations endpoints include:

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/operations/payment-intents` | List safe payment intent inventory for operations |\n| GET | `/api/v1/operations/refunds` | List persisted refund outcomes |
| GET | `/api/v1/operations/disputes` | List all dispute cases |
| GET | `/api/v1/operations/disputes/{id}/events` | Read immutable dispute history |
| POST | `/api/v1/operations/disputes/{id}/review` | Record an administrator state transition and required note |
| POST | `/api/v1/operations/sandbox/payments/{reference}/events` | Generate a signed sandbox success/failure callback for testing |
| POST | `/api/v1/operations/reconciliation` | Import a bounded settlement JSON batch and compare it with internal sandbox payments/refunds |
| GET | `/api/v1/operations/reconciliation` | List reconciliation runs |
| GET | `/api/v1/operations/reconciliation/{id}` | Inspect matched rows and exceptions |
| GET | `/api/v1/operations/outbox/deliveries` | Inspect pending, processing, succeeded and dead-letter deliveries |
| POST | `/api/v1/operations/outbox/deliveries/{id}/retry` | Retry a dead-letter delivery with mandatory audit note |
| GET | `/api/v1/operations/outbox/webhook-deliveries` | Inspect safe metadata for signed external webhook delivery attempts |
| POST | `/api/v1/operations/outbox/webhook-deliveries/{id}/retry` | Retry a dead-letter signed webhook delivery with mandatory atomic audit note |
| GET | `/api/v1/operations/audit` | List append-only administrator operations events |

Settlement imports produce `MATCHED` or `EXCEPTIONS` results. Exception codes include duplicate provider records, missing internal record, missing provider record, status mismatch, amount mismatch and currency mismatch. Reconciliation never silently creates or mutates ledger postings.

## Durable outbox worker

The `worker` Compose service is independent of the web API and is the single dispatcher for both outbox lanes. It dispatches unpublished `outbox_events` into the internal `outbox_deliveries` queue, claims rows with MySQL row locks and worker leases, creates deduplicated customer notifications and records heartbeats. Internal notification failures back off and retry; after the attempt limit they enter `DEAD_LETTER`.

Optional signed external delivery is a second durable projection in `outbox_webhook_deliveries`; it does not create a second process or alter the internal notification queue. It is disabled by default. Set `FINCORE_OUTBOX_ENABLED=true`, `FINCORE_OUTBOX_WEBHOOK_URL` and a 32-byte-or-longer `FINCORE_OUTBOX_SIGNING_SECRET` on the worker. Production targets must use HTTPS. The receiver gets the exact stored JSON payload with a timestamped HMAC-SHA256 signature and stable event ID. Redirects are not followed; 408, 425, 429, 5xx, network failures and timeouts retry with capped exponential backoff; permanent responses and exhausted attempts dead-letter. Only stable error codes are persisted.

The admin tRPC procedures `operations.outboundWebhookDeliveries` and `operations.retryOutboundWebhookDeadLetter` list safe delivery metadata and retry one dead-letter item. A retry requires a reason and records the administrator, prior attempts and prior error in `operations_audit_events` in the same transaction as the state change. Delivery is at-least-once: receiver-side HMAC timestamp verification and deduplication by event ID are mandatory. No event payload, signing key or target URL is exposed in the operations read model.

The opt-in webhook projection is created when unpublished events are dispatched while the feature is enabled. Events already marked published before enabling are not backfilled automatically; enable the feature before the event stream that should be forwarded.

The worker uses at-least-once delivery semantics with idempotent notification inserts. It is not an exactly-once distributed message broker. Notification delivery in this release is to the in-app notifications table; email/SMS/push provider delivery is not configured.

## Readiness, backup and restore

The canonical app exposes `/api/health` for liveness and `/api/ready` for readiness. Readiness checks MySQL connectivity and migration level and reports internal and optional webhook pending/dead-letter queue counts, whether the webhook dispatcher is enabled, and the shared worker heartbeat status.

The canonical app provides `scripts/backup-mysql.sh` and `scripts/restore-mysql.sh`. The backup script uses `mysqldump --single-transaction`, OpenSSL AES-256-CBC with PBKDF2 (200,000 iterations), a SHA-256 checksum and a passphrase-derived HMAC-SHA256 sidecar; restores verify both checksum and HMAC before decrypting. Keep the passphrase in a separate protected secret store from the backup files. Restore requires `RESTORE_CONFIRM=YES` and should target a newly created, empty database. `scripts/backup-restore-drill.sh` restores into a separate empty database, compares row counts across customer, ledger, payment, risk, webhook, refund/dispute, reconciliation, outbox and audit tables, and rechecks double-entry integrity. This is an operator-run backup/restore tool and test; off-site retention, scheduled backups, key custody and RPO/RTO certification remain deployment responsibilities.


## Five-role RBAC and access-control administration

The canonical MySQL-backed identity layer supports five roles: customer, support_agent, operations_analyst, finance_admin and platform_admin. The shared permission matrix is enforced by both Express REST middleware and tRPC procedures. Role changes are available only to a current platform_admin, require a reason between 5 and 500 characters, are serialized under a database guard row, and generate immutable audit events.

| Role | Access boundary |
|---|---|
| customer | Own customer REST/tRPC wallet journeys only |
| support_agent | Read-only customer, wallet and beneficiary support views |
| operations_analyst | Operations/readiness/audit read and advisory risk assessment; no financial mutations or risk approvals |
| finance_admin | Ledger and payment operations plus risk review; no platform access management or wallet ownership governance |
| platform_admin | All permissions, including role assignment/revocation and wallet ownership governance |

The REST role-management endpoints below require platform:write. The support endpoints require the matching read permission. Role lists and audit history are returned without session tokens or password material.

| Method | Path | Purpose / permission |
|---|---|---|
| GET | /api/v1/access-control/roles | Read the five-role permission catalogue — platform_admin |
| GET | /api/v1/access-control/users | List users and active role assignments — platform_admin |
| GET | /api/v1/access-control/events | Read append-only role-change audit history — platform_admin |
| POST | /api/v1/access-control/users/{userId}/roles | Assign a role with a mandatory reason — platform_admin |
| DELETE | /api/v1/access-control/users/{userId}/roles/{roleName} | Revoke a role with a mandatory reason — platform_admin |
| GET | /api/v1/support/customers | Search customer accounts — customer:read |
| GET | /api/v1/support/customers/{userId}/wallets | Read one customer's wallet metadata — wallet:read |
| GET | /api/v1/support/customers/{userId}/beneficiaries | Read one customer's beneficiary metadata — beneficiary:read |

The corresponding tRPC procedures are accessControl.roles/users/events/assignRole/revokeRole and support.customers/customerWallets/customerBeneficiaries. The MySQL role-change transaction prevents self-role changes, customer/staff overlap, demotion of the configured OAuth bootstrap owner, and revocation of the last active platform administrator. Removing the final staff role from a normal account restores its customer role.
