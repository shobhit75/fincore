# ADR 0003: Customer-scoped Express REST API

- Status: Implemented; CI verification pending for this branch
- Date: 2026-12-04
- Scope: Customer REST routes in the canonical FinCore Express server

## Context

Project 02 explicitly requires Node/Express REST APIs and customer/resource-level authorization. The original REST router protected every route as administrator-only, while the customer portal is a separate Next.js prototype backed by mock data. Reusing that administrator router for customer endpoints would either deny customers or weaken operator protections.

## Decision

1. Keep administrator endpoints in `ledgerRestRouter`, which requires the canonical session and administrator role.
2. Add a separate `customerRestRouter` mounted at `/api/v1/customer` before the administrator router.
3. Authenticate using the existing `sdk.authenticateRequest` implementation, including the same signed session cookie and bearer token compatibility.
4. Accept only database-backed `role=user` sessions with a positive persistent user ID. Reject anonymous, cron and administrator identities.
5. Derive all customer/user/principal/owner IDs from the validated session. Do not accept these fields from request payloads.
6. Call the same persistent ledger services already used by customer tRPC procedures.
7. Require source ownership, destination beneficiary registration, and an `Idempotency-Key` header for customer transfers.
8. Publish the route contract in OpenAPI 3.1 and Postman, using a separate customer token variable.

## Routes

- `GET /api/v1/customer/wallets`
- `GET /api/v1/customer/transfers`
- `GET /api/v1/customer/wallets/{walletId}/balance`
- `GET /api/v1/customer/wallets/{walletId}/statement`
- `GET /api/v1/customer/beneficiaries`
- `POST /api/v1/customer/beneficiaries`
- `POST /api/v1/customer/transfers`

## Verification

Route-level tests cover customer context propagation, customer transfer history, ignoring client-supplied principal fields, required idempotency header, anonymous denial, administrator denial and cron denial. Typecheck, migrations, the full Vitest suite, production build and container build are required before this PR can be marked ready.

## Consequences and open work

- The Project 1 portal is not connected yet. It currently uses mock data and a visual persona switch, neither of which provides real authentication.
- Deployment must choose either a same-origin portal/API topology or a deliberately configured trusted cross-origin setup. Do not enable permissive CORS or expose bearer tokens to localStorage.
- Customer REST/OpenAPI endpoints still represent an educational internal-wallet simulation, not an external payment provider or real-money rail.
- Beneficiary registration is not real-world identity verification; verification, audit on removal/change, limits and risk review remain pending.
