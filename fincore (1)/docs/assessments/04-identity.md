# Assessment 04 — Identity and access control

FinCore treats identity as a control plane rather than a single login screen. Passwords, refresh tokens, and one-time MFA codes are stored only as scrypt-derived hashes. Access credentials are short-lived signed tokens carried in HTTP-only cookies; refresh cookies rotate on use. If a used refresh token is presented again, the whole session is revoked and the event is audited.

Login failures increment a per-user counter and temporarily lock the account after five incorrect passwords. Login and logout, MFA challenge and verification, registration, beneficiary changes, and profile updates create audit entries with request IDs. The audit endpoint is protected by `audit:read` and supports pagination and action/actor filters.

Customer resources are resolved with both permission and ownership checks. Another customer’s wallet or beneficiary returns `404` without data. Operations routes require `operations:read`; a customer receives `403`. State-changing authenticated routes require a double-submit CSRF token. The beneficiary delete route additionally requires `X-Action-Confirmation: confirm` as a sensitive-action confirmation.

## Synthetic identities

The Preview seed includes `jane.park@fincore.test` / `DemoPass123!`, `marcus.lee@fincore.test` / `DemoPass123!`, `ops@fincore.test` / `OpsConsole#42`, and `admin@fincore.test` / `AdminConsole#42`. These are educational simulation identities only.

## Known limitations

The MFA code is returned as `simulationCode` outside production to make automated teaching and assessment straightforward; production must deliver the challenge through a verified channel and never return the code in the API response. Session state and throttling are process-local in Preview, while the PostgreSQL/Redis production topology is documented in the schema and migration artifacts. CSRF cookies use `SameSite=None; Secure` for cross-site HTTPS Preview; plain local HTTP development may require an environment-specific cookie policy.
