# FinCore Ledger & Transfer Engine

React / Express / tRPC / Drizzle starter, adapted from the Sandbox web-db-user template.

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply reviewed, checked-in MySQL migrations. Do not use schema push against an existing financial database.
- `pnpm check` / `pnpm test`: types and application tests.
- The admin Risk & Analytics page runs the private FastAPI service on demand and stores each result in MySQL. Review/decline recommendations require a human decision; an unavailable service produces a persisted retry-required status and does not alter the transfer.
- Customer wallet top-ups use a **sandbox-only** payment adapter. Payment intents are customer/wallet scoped and idempotent; a valid timestamped HMAC webhook credits the wallet through a balanced ledger posting and records a deduplicated webhook inbox event. This does not connect to a real payment provider or collect money.
- Configure `SANDBOX_WEBHOOK_SECRET` to a fresh random secret before sending a sandbox callback. `POST /api/v1/webhooks/sandbox` accepts raw JSON signed with `X-Sandbox-Timestamp` and `X-Sandbox-Signature` (`v1=<hex HMAC-SHA256>`); timestamps older than five minutes are rejected. The callback is intentionally a test integration, not a production PSP contract.

Start with the Webdev skill's default-template guide. Platform login, storage, payments and service contracts live in its shared references; read the relevant capability before extending its helper.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.
