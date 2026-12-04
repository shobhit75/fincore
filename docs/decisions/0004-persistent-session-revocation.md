# ADR 0004: Persistent canonical session revocation

- **Status:** Implemented in the Phase 5 branch; pending CI and review
- **Date:** 2026-12-04
- **Decision owners:** FinCore maintainers

## Context

The canonical Express API previously validated a stateless HS256 JWT and relied on browser cookie deletion for logout. A copied token remained valid until its JWT expiry. Cookie deletion alone is not server-side revocation.

## Decision

1. Introduce the MySQL `auth_sessions` table through migration `0006_auth_sessions.sql`.
2. Every interactive OAuth login receives a random JWT `jti`. Before a cookie is issued, the API persists the session ID, database user ID, SHA-256 hash of the full signed token, issue time and expiry.
3. Every authenticated non-cron request must match all of: JWT `jti`, authenticated user ID, token hash, `revoked_at IS NULL`, and `expires_at > now`.
4. A database error or missing session record denies authentication. The API must not fall back to an in-memory session registry.
5. Customer logout revokes only the exact presented session, then clears the browser cookie. A database failure clears the local cookie but returns an error instead of claiming revocation succeeded.
6. Legacy browser JWTs without a persistent `jti` are rejected after rollout. Users must authenticate again. Cron identities retain their separate scheduled-task verification path and are not customer sessions.

## Security properties

- Revocation takes effect on the next authenticated request, including replay of a copied cookie or bearer token.
- A JWT ID alone is insufficient: the database row must also match the user and SHA-256 token hash.
- Expiry is checked both by JWT verification and the persistent session query.
- No session token or raw bearer credential is stored in MySQL.
- Session records are retained after revocation/expiry for auditability; cleanup/retention policy is a separate operational decision.

## Scope and limitations

- Logout revokes the current session only; account-wide logout, device/session listing, administrator revocation, secret rotation and anomaly telemetry are not included.
- The legacy `fincore (1)` identity prototype remains a separate process-memory implementation.
- This does not establish production readiness or authorize real-money processing. Apply the migration and pass the MySQL CI/integration suite before deployment.
