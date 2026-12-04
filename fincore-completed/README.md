# FinCore Ledger & Transfer Engine

React / Express / tRPC / Drizzle starter, adapted from the Sandbox web-db-user template.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply reviewed, checked-in MySQL migrations and install immutable wallet-ownership audit triggers. Use the privileged migration identity; the application/worker account should retain CRUD-only grants. Do not use schema push against an existing financial database.
- `pnpm check` / `pnpm test`: types and application tests.
- The admin Risk & Analytics page runs the private FastAPI service on demand and stores each result in MySQL. Review/decline recommendations require a human decision; an unavailable service produces a persisted retry-required status and does not alter the transfer.
- Customer wallet top-ups use a **sandbox-only** payment adapter. Payment intents are customer/wallet scoped and idempotent; a valid timestamped HMAC webhook credits the wallet through a balanced ledger posting and records a deduplicated webhook inbox event. This does not connect to a real payment provider or collect money.
- Configure `SANDBOX_WEBHOOK_SECRET` to a fresh random secret before sending a sandbox callback. `POST /api/v1/webhooks/sandbox` accepts raw JSON signed with `X-Sandbox-Timestamp` and `X-Sandbox-Signature` (`v1=<hex HMAC-SHA256>`); timestamps older than five minutes are rejected. The callback is intentionally a test integration, not a production PSP contract.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.


## Customer session security

Interactive OAuth login writes a row to `auth_sessions` before the HTTP-only cookie is issued. Migration `0009_auth_sessions.sql` stores the session JTI, database owner, SHA-256 hash of the exact signed token, issue/expiry timestamps and revocation state. The token itself is never stored. Customer API requests fail closed when the matching registry row is missing, expired, revoked, owned by a different user or bound to a different token hash.

The customer portal's Security & sessions screen lists up to 25 active sessions for the signed-in account, lets the customer revoke one other session, and can revoke all other sessions while preserving the current request. It does not claim to identify a device, IP address or location because this application does not collect that telemetry. Existing stateless browser sessions from before migration 0009 must sign in again to obtain a registered session.


## Durable outbox and optional signed webhook lane

The canonical worker remains a single process for both outbox projections. It first materializes the event into the existing in-app notification queue; when signed delivery is explicitly enabled, the same transaction also creates an independent `outbox_webhook_deliveries` record. Internal notifications and external HTTP delivery therefore share the source event and worker, but have separate leases, attempts, results and dead-letter states.

External delivery is disabled by default. Set `FINCORE_OUTBOX_ENABLED=true`, `FINCORE_OUTBOX_WEBHOOK_URL` and `FINCORE_OUTBOX_SIGNING_SECRET` on the worker only. The secret must contain at least 32 UTF-8 bytes. Production requires HTTPS; the target is operator-configured, redirects are not followed, and event fields cannot change the destination. The worker signs timestamp + stable event ID + event type + exact stored payload using HMAC-SHA256. Delivery is at-least-once; a receiver must validate the signature and replay window and deduplicate by stable event ID.

Transient network errors/timeouts and HTTP 408, 425, 429 and 5xx retry with capped exponential backoff. Permanent responses or exhausted attempts enter dead letter. Administrator tRPC procedures list safe webhook delivery metadata and requeue one dead-letter row with a mandatory reason and an append-only audit event. The signed queue never exposes payloads, target URLs or signing secrets through the operations view.

Migration `0010_signed_webhook_outbox.sql` creates the independent queue. The optional projection is created for events dispatched while the feature is enabled; previously published events are not automatically backfilled when enabling it later. See `docs/runbooks/outbox-backlog.md` before configuring a receiver or retrying dead letters.


## Recipient consent and wallet ownership recovery

A beneficiary request is bound to the wallet's current owner and starts in `PENDING`. Only that current owner can approve or reject it. Customer transfers require an `ACTIVE` consent row that still matches the current wallet owner after the source and destination account rows are locked. Releasing or recovering a wallet invalidates the old pending/active consents.

Wallet ownership transitions are recorded in `wallet_ownership_events`; database triggers reject UPDATE and DELETE. New recovery cases require a maker-checker pair (the requester cannot approve/reject their own case), an unchanged ownership-history snapshot, customer confirmation, and a wallet with no active holds or in-flight transfers. The snapshot prevents stale A→B→A recovery approvals. Voluntary release is allowed only for a zero-balance wallet with no active holds or in-flight transfers.

Migrations `0011_beneficiary_recipient_consent.sql` and `0012_wallet_ownership_recovery_audit.sql` extend the existing main migration history without renaming/replaying migrations `0006`–`0010`. The migration identity must be privileged to apply schema DDL and install triggers. The trigger installer then revokes all privileges from the runtime principal and grants CRUD only. Docker Compose and CI run migrations using a separate migration identity; see `docs/API.md` and `.env.example` for local setup.
