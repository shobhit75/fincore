# FinCore Ledger & Transfer Engine

React / Express / tRPC / Drizzle starter, adapted from the Sandbox web-db-user template.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply reviewed, checked-in MySQL migrations. Do not use schema push against an existing financial database.
- `pnpm check` / `pnpm test`: types and application tests.
- `GET /api/health`: liveness only. `GET /api/ready`: MySQL, migration-watermark and outbox-observability readiness; returns 503 when required dependencies/schema are unavailable.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.


## Optional transactional outbox delivery

The generic webhook dispatcher is disabled by default. To enable it, configure these server-only environment values:

- `FINCORE_OUTBOX_ENABLED=true`
- `FINCORE_OUTBOX_WEBHOOK_URL=https://your-receiver.example/events`
- `FINCORE_OUTBOX_SIGNING_SECRET` with at least 32 random bytes

Tune `FINCORE_OUTBOX_POLL_INTERVAL_MS`, `FINCORE_OUTBOX_BATCH_SIZE`, `FINCORE_OUTBOX_MAX_ATTEMPTS`, `FINCORE_OUTBOX_LEASE_MS` and `FINCORE_OUTBOX_REQUEST_TIMEOUT_MS` only after considering the bounded five-request delivery waves and lease validation. Run `pnpm db:migrate` to apply migration 0007 before enabling the worker.

The dispatcher signs the timestamp, event ID, event type and exact payload with HMAC-SHA256. Delivery is at-least-once: receiver implementations must verify signature/timestamp and deduplicate by `X-FinCore-Event-Id`. Permanent HTTP errors are dead-lettered; transient errors retry with exponential backoff. The worker is a generic outbound transport, not a payment-provider integration. Keep the system disabled until a receiver has been independently implemented and tested.
