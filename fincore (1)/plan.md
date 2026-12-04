# FinCore Identity & Core API — Implementation Plan

## Product shape
FinCore is an educational banking simulation focused on the secure backend foundation: registration, login, sessions, MFA simulation, role and ownership checks, customer profiles, wallets, beneficiaries, audit trails, validation, pagination, and operational documentation. The app ships as a runnable Express/TypeScript service with a polished operations console so the API behavior is visible without a separate client project.

## Implementation approach
- **Runtime:** Node.js + TypeScript + Express. A small typed application layer owns request IDs, security headers, CORS, CSRF checks, cookie sessions, rate limiting, Zod validation, error envelopes, and route composition.
- **Persistence boundary:** A repository interface is backed by an in-memory seeded store for zero-config Preview and can be swapped to PostgreSQL through `DATABASE_URL`. Prisma schema, SQL migrations, seed data, and transaction notes document the production persistence contract. The UI never relies on balance mutation; wallet balances are explicitly read-only placeholders until Project 3 ledger integration.
- **Security:** Passwords, refresh tokens, and MFA codes are hashed with Node `crypto.scrypt`; access and refresh cookies are HTTP-only, short-lived/rotated, and use `SameSite=None; Secure` for the public Preview. Refresh-token reuse revokes the session. Failed logins throttle and temporarily lock accounts. State-changing requests require a double-submit CSRF token. Sensitive mutations accept a recent confirmation header.
- **Authorization:** Role-permission matrix plus resource ownership checks are applied in every protected controller. Cross-customer resources resolve to 404 to avoid disclosure. Audit logs are append-only from the application perspective.
- **Testing and evidence:** Jest + Supertest exercises the required conflict, lockout/throttle, refresh reuse, logout, MFA expiry/reuse, ownership, permission, CSRF, and sensitive-confirmation cases. OpenAPI and Postman artifacts mirror the routes. Assessment docs record known limitations and Project 3/4 dependencies.

## Design direction
Three possible styles considered: **Night-shift operations console** (0.78), **Paper ledger laboratory** (0.06), **Soft fintech cockpit** (0.04). Chosen: Night-shift operations console.

### Design Movement
A cinematic control-room aesthetic inspired by late-night SRE consoles and premium treasury dashboards: dark, calm, legible, with small bursts of signal color where attention matters.

### Core Principles
1. **Signal before decoration:** status, counts, and audit evidence lead; chrome stays quiet.
2. **Tactile depth:** hairline borders, soft shadows, glassy panels, and compact tags create hierarchy without card-grid sameness.
3. **Operational rhythm:** the left rail anchors navigation while the main canvas alternates between overview, evidence, and action lanes.
4. **Confidence by transparency:** security posture and “simulation” boundaries are visible, never hidden behind marketing language.

### Color Philosophy
Graphite and ink let dense financial data recede into a calm work surface. Luminous mint is the ownable signature color for healthy state and trust. Amber indicates investigation, while coral is reserved for blocked or dangerous transitions.

### Layout Paradigm
A fixed, narrow rail opens into a two-column workspace: a wide evidence canvas and a slim live-signal column. Tables and activity streams break the centered dashboard pattern by running edge-to-edge within the workspace.

### Signature Elements
- The **FinCore orbit mark**: an offset mint ring around a dark center, used in the wordmark and empty states.
- **Signal strips**: thin colored rails at the edge of metrics and activity entries.
- **Threat ribbon**: a compact, amber-tinted banner that keeps the educational simulation boundary in view.

### Interaction Philosophy
Every action communicates consequence: buttons state the operation, destructive controls are coral, and access/security context is shown beside the action. Filters and tabs change content without losing the current workspace position.

### Animation
Use short 160–220ms opacity/translate transitions for rail selection, tabs, and panel reveal. Avoid looping motion except a subtle pulse on “live” indicators. Respect `prefers-reduced-motion`.

### Typography System
Use system UI for body text and `ui-monospace` for API paths, request IDs, and event metadata. Headlines are compact and slightly tracked; tabular numbers use `font-variant-numeric: tabular-nums`.

### Brand Essence
**A transparent security foundation for simulated money movement teams.** Precise, calm, accountable.

### Brand Voice
Headlines are direct and operational; CTAs name the action and its impact. Example lines: “Identity is the control plane.” and “Open the audit trail before you open the next door.”

### Wordmark & Logo
The logo is a custom orbit glyph: a mint ring broken at the upper-right, paired with a small coral status dot. It signals a system that is always watching without feeling alarmist.

### Signature Brand Color
`#9AF6C8` — FinCore mint.

## Project structure
```text
apps/api/src/
  app.ts, server.ts                 Express composition and server entry
  common/                           request IDs, errors, middleware, security, validation
  modules/auth/                     registration, login, sessions, MFA, permissions
  modules/customers/                profile ownership and updates
  modules/wallets/                  wallet listing, details, read-only balance boundary
  modules/beneficiaries/            beneficiary CRUD with ownership checks
  modules/audit/                    append-only audit logging and paginated search
apps/web/                           dashboard HTML/CSS/JS source
public/                             route manifest and static browser assets
database/                            migrations, seeds, ER diagram notes
prisma/schema.prisma                 production data contract
openapi/openapi.yaml                 OpenAPI 3.1 contract
postman/FinCore.postman_collection.json
 docs/assessments/                   Assessment 02 and 04 evidence
 tests/                              Jest + Supertest security tests
```

## Frontend/backend serving
Express serves `/` and the compiled dashboard assets, exposes `/api/v1/*`, and keeps API errors in the specified `{success:false,error:{...}}` shape. A public `/health` is available for deployment health checks. The dashboard uses a small fetch client and a demo overview endpoint so it can render seeded operational telemetry before a user signs in; actual mutation endpoints remain protected by the same security layer.
