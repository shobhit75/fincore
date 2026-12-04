# Assessment 01 — FinCore frontend

## What was delivered

This frontend implements the first FinCore portal slice as a responsive Next.js App Router experience. It includes a customer dashboard with available, ledger, and held balances; wallet list and detail screens; transfer list and a validated two-step new-transfer flow; beneficiary add/edit/remove; searchable activity; statement selection; disputes with a linked transaction and evidence affordance; profile; security/session UI; and an operations console for customers, transaction investigation, risk alerts, disputes, reconciliation, settlements, audit, and reports.

The application uses one shared responsive shell. Desktop has a persistent navy rail with customer and operations navigation. Mobile collapses the rail to a menu and keeps the context in a compact header. Status labels are textual and use color only as a secondary signal. The console’s layout is intentionally editorial: an asymmetric workspace, ruled section labels, mono metadata, generous canvas space, and a dark balance surface for the primary money context.

## Interaction decisions

Transfers are deliberately staged: enter details, validate them with Zod, review the exact values, then confirm. Confirmation switches to processing before it can show a successful result. A stable demo idempotency key is shown on the review surface to make retry semantics visible. The app also has a Demo state control on customer screens for live, loading, empty, and network-error states. Operations pages show an explicit role boundary rather than silently hiding the route.

## Known limitations

The data layer is deterministic mock data. There is no authoritative ledger, server session, authentication provider, database, real API client, CSRF token, file upload service, reconciliation engine, risk scoring engine, or production statement download. The auth and MFA views are UI-only demonstrations. Profile and security actions are presented but do not persist to a backend. The UI uses browser-local component state for demo mutations such as adding a beneficiary, resolving a risk alert, or recording a dispute decision.

The next project should introduce secure HTTP-only cookie sessions and the `/api/v1` contracts. The API should remain the source of truth for balances, permissions, transfer completion, reconciliation outcomes, and request IDs. Playwright and React Testing Library suites should then cover the journeys described in the project brief, especially double-submit idempotency, insufficient funds, network retry, customer access to operations routes, mobile widths, and keyboard-only reachability.
