# Assessment 02 — REST API foundation

FinCore Project 2 delivers the identity and core API slice under `/api/v1`. The runnable service exposes registration, login, refresh, logout, MFA simulation, profile management, wallet listing/details/balance boundary, beneficiary CRUD, and paginated audit search. Responses use `{ success, data }` on success and the specified `{ success: false, error: { code, message, requestId } }` shape on failure.

The API is intentionally modular. Authentication and authorization are kept separate from resource ownership checks, and every resource controller resolves the owner before returning data. A customer opening another customer’s wallet or beneficiary receives `404`, while a customer calling the operations audit surface receives `403` because `audit:read` is missing.

Assessment 02 is not fully complete until Project 3 and Project 4 add the transfer, payment, refund, reversal, dispute, reconciliation, and statement APIs. The wallet balance endpoint already marks its read-only ledger boundary with `source: ledger-project-3`; no editable balance is stored in this project.

## Evidence

`openapi/openapi.yaml` describes the HTTP contract. `postman/FinCore.postman_collection.json` provides a replayable collection. `tests/security.test.ts` demonstrates conflict, lockout, refresh reuse, logout, ownership, permission, CSRF, and MFA behaviors. `database/migrations/001_identity_core.sql`, the Prisma schema, and seeds document the PostgreSQL production contract.

## Known limitations

Preview uses a seeded in-memory repository to keep the project runnable without a provisioned external DSN. The repository boundary and Prisma schema are ready for a PostgreSQL adapter. Redis rate limiting is represented by a process-local throttling bucket in Preview; production should move that bucket to the managed Redis instance. The ledger, holds, transfers, and real balances are intentionally out of scope.
