# Security policy and operating boundary

FinCore is an educational simulation. Do not use it to process real money or store real customer, bank, card, identity-document or authentication data.

## Reporting

Report suspected vulnerabilities privately to the repository owner. Do not publish exploit details or real personal data in issues.

## Required controls

- Production startup for the Project 2 identity API requires an `APP_SECRET` of at least 32 bytes. Development fallback secrets are not suitable for production.
- Canonical ledger operations require an authenticated administrator. The principal used for idempotency is assigned server-side.
- The canonical ledger requires `DATABASE_URL` in production and refuses to silently use process memory.
- Ledger writes use decimal arithmetic, balanced-entry validation, transaction-scoped idempotency and SQL row locks.
- Do not commit `.env`, private credentials, tokens, database dumps, production logs or customer data.
- Rotate any secret that has ever been committed to Git; deleting it from the latest commit does not invalidate historical exposure.
- Restrict production database grants. The application role should not be able to update or delete entries belonging to posted ledger transactions; use compensating postings instead.
- Use TLS for the app-to-database connection and keep backups encrypted and access-controlled.

## Known release blockers

Identity and ledger are still separate applications and stores. Canonical ledger access is admin-only. Provider callbacks, signature verification, outbox dispatch, settlements, risk integrations and customer ownership enforcement need further implementation. See [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md).
