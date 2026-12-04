# ADR 0005: Customer session inventory and revocation

- **Status:** Implemented in Phase 6; pending CI and review
- **Date:** 2026-12-04

## Context

Phase 5 made canonical OAuth sessions persistent and revocable, but customers could revoke only the session used by their current logout request. They could not inspect the other active sessions attached to their account or close a suspicious/forgotten session without ending the current browser session.

## Decision

1. Add a customer-scoped active session inventory at `GET /api/v1/customer/sessions`.
2. Return only session ID, issue time, expiry time and whether the row matches the current request session. Never return token hashes or raw JWTs.
3. List only unrevoked, unexpired rows for the authenticated database user, with a bounded maximum of 25 results.
4. Add `POST /api/v1/customer/sessions/{sessionId}/revoke`. It revokes only a row matching both the authenticated `user_id` and requested `session_id`. Expired, revoked, missing and foreign session IDs all produce a non-revealing false result.
5. Do not allow the current session to be revoked through the individual-session operation. The customer uses the existing logout endpoint to end the current session.
6. Add `POST /api/v1/customer/sessions/revoke-others`. The API extracts and verifies the current session ID from the signed request credential, then revokes every other active row for that user in one parameterized SQL update.
7. Device/IP/location claims are not presented. This phase stores no user-agent, IP address, fingerprint or location telemetry.

## Security properties

- All inventory and revocation operations derive `user_id` from the authenticated server context.
- A caller-supplied user ID or current session ID is ignored.
- Session management never accepts a token hash or raw credential as input.
- Single-session revocation is owner-scoped in SQL.
- Bulk revocation excludes the current signed `jti` and is owner-scoped in SQL.
- The active session is revalidated against MySQL before session management operations.
- Revoked sessions fail authentication on their next API request.

## API and UI

The customer portal's Security & sessions screen consumes the canonical REST endpoints. It displays issue and expiry times, marks the current session, asks for confirmation before revocation, and provides a separate confirmation before revoking all other sessions.

## Scope and limitations

- No account-wide server-side logout including the current session is added; the existing logout endpoint handles the current session.
- Device names, last-seen data, browser fingerprints, network addresses, geographic locations, MFA enrollment and recovery codes are not implemented by this phase.
- No administrator session-management UI or endpoint is added.
- The separate legacy `fincore (1)` identity prototype remains outside the canonical persistent-session implementation.
- This remains educational sandbox work, not production approval or authorization to process real money.
