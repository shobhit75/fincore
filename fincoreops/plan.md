# FinCore Operations Console

## Implementation

Build the first release as a responsive React operations cockpit backed by synthetic data and local UI state, preserving the platform starter's Express/tRPC/Drizzle structure for future persistence. The primary surface is a single operator workspace with switchable views for Overview, Payments, Webhooks, Refunds, Disputes, Workers, and Reconciliation. Data models mirror the project brief: payment intents, provider events, refunds, disputes, queue executions, and reconciliation exceptions. Actions are intentionally safe and auditable: simulate events, retry a worker, open a detail drawer, review a dispute, and resolve a reconciliation mismatch all update the local activity feed and visible state.

The initial delivery prioritizes the operator experience and believable workflows over provider connectivity. The UI uses a calm graphite base, glassy layered panels, ultraviolet navigation accents, acid-lime success states, and vermilion exception states. Dense tables remain readable through strong column hierarchy, compact status chips, and contextual detail panels.

## Project structure

- `client/src/pages/Home.tsx`: main console shell, view routing, synthetic data, filters, drawers, and interactions.
- `client/src/index.css`: Signal Glass design tokens, typography, surfaces, tables, animations, and responsive layout.
- `public/manus-routes.json`: source route manifest for the preview/runtime.
- `server/`: retained starter API/auth/database infrastructure for subsequent persistent integrations.

## Design direction: Signal Glass

- **Design Movement:** high-contrast control-room interface with restrained glassmorphism and technical editorial typography.
- **Core Principles:** state is always visible; exceptions are actionable; dense information has generous rhythm; motion confirms, never distracts.
- **Color Philosophy:** graphite and smoke create a neutral analytical field. Ultraviolet marks active context, acid lime signals completed financial movement, and vermilion is reserved for risk and mismatch.
- **Layout Paradigm:** a persistent left rail anchors navigation while a wide asymmetric workspace pairs a live operational canvas with a narrow “now” rail for queues and activity.
- **Signature Elements:** thin violet edge lights on active cards, monospaced reference IDs, and miniature signal bars that encode system health.
- **Interaction Philosophy:** every click reveals consequence in-place through toast feedback, state changes, or a detail drawer; destructive-looking actions are explicit and reversible in this synthetic console.
- **Animation:** 160–240ms lift/fade on panels, subtle pulse only on live indicators, and a short highlight sweep when simulated events arrive.
- **Typography System:** Manrope for primary UI and headings; IBM Plex Mono/system monospace for IDs, event types, and financial values.
- **Brand Essence:** the calm command layer for payment operations teams; precise, alert, composed.
- **Brand Voice:** concise and operational. Example lines: “Settlement is clean. Keep moving.” and “Mismatch found. Review the new posting before release.”
- **Wordmark & Logo:** a split-ring “F” mark made from two offset signal bars, paired with FinCore in a compact wordmark.
- **Signature Brand Color:** ultraviolet `#8B5CF6`.

## Todo

- Build the responsive operations shell with the approved Signal Glass visual system.
- Add executive dashboard metrics for payment volume, success rate, refund exposure, open disputes, queue health, and reconciliation status.
- Add searchable payment intent records with amount, currency, status, and provider reference details.
- Add webhook inbox with signature validation, duplicate detection, processing state, attempts, and payload inspection.
- Add refund flow with remaining balance, idempotency state, provider processing state, and audit history.
- Add dispute workspace with OPEN, UNDER_REVIEW, RESOLVED, and REJECTED states, evidence metadata, timeline history, and review decisions.
- Add worker/outbox monitor for payment-events, notifications, risk-analysis, reconciliation, statements, and webhooks with retries, backoff, dead letters, and safe manual retry actions.
- Add reconciliation workspace for missing records, amount/currency/status mismatches, duplicates, and exception resolution.
- Add synthetic sandbox controls for successful payments, duplicate webhooks, refunds, settlements, worker failures, and reconciliation mismatches.
- Add route manifest, diagnostics, production build verification, and a Git checkpoint.
