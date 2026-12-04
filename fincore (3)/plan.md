# FinCore Risk & Analytics — Implementation Plan

## Product approach

FinCore is a read-only decision-support console for operations and risk teams. The interface is intentionally framed as a derived analytics layer: it can evaluate a transfer, store/display an assessment, and surface alerts, but it never posts, edits, or deletes ledger records. The initial release uses clearly labeled synthetic data so the UX and logic are demonstrable without implying a connected production ledger.

The confirmed Blueprint is implemented as a single responsive React workspace with six operational views: Overview, Assessments, Alerts, Calculators, Reports, and System. The same navigation frame keeps the product usable as a daily console rather than a collection of disconnected demos.

## Implementation

- `client/src/pages/Home.tsx` owns the application shell, view state, interaction states, charts, tables, and workflow panels.
- `client/src/lib/analytics.ts` contains precision-safe decimal-string helpers, the documented fee / interest / statement / reconciliation formulas, risk signal weights and scoring, synthetic analytics fixtures, and explainable reason generation.
- `client/src/index.css` defines the visual system and responsive layout primitives without relying on a component-heavy dashboard template.
- `client/public/manus-routes.json` declares the root app route for the Webdev route manifest.
- Existing Express health and platform routes remain unchanged; the UI is designed to consume controlled views and an internal service later without changing the ledger.

## Design direction

Three candidate styles were considered: (0.07) utilitarian treasury terminal; (0.08) dark trading-room monitor; (0.06) editorial financial command center. The selected direction is **quiet control room**.

### Design Movement

Quiet control room: an editorial operations console with ink-blue navigation, a pale mineral workspace, and small acid-lime signals reserved for system confidence and active controls.

### Core Principles

1. Make state legible before detail: health, exposure, alert load, and unresolved work are visible in the first viewport.
2. Use evidence as the visual hierarchy: charts and tables show the signal trail, while decorative elements stay minimal.
3. Treat precision and boundaries as product features: formulas show their assumptions and every risk surface carries a read-only note.
4. Favor calm, reversible interactions: filters, tabs, status changes, and form evaluation never imply a ledger write.

### Color Philosophy

Ink navy anchors trust and gives the rail a stable operating-room quality. Mineral white and cool gray keep dense data breathable. Acid lime marks healthy service state and the selected path, while amber and coral are reserved for medium/high risk so color stays semantic instead of ornamental.

### Layout Paradigm

A fixed left rail plus a wide asymmetric canvas: the overview uses a strong metric spine and a broad chart field, while working views place a primary table beside a narrow explanation or input panel. This avoids a generic centered card grid and keeps the hierarchy directional.

### Signature Elements

- A narrow lime “signal line” on active nav items and high-confidence status cards.
- Monospace eyebrow labels for rule version, timestamps, and data freshness.
- Score bands rendered as segmented bars with an attached explanation block rather than standalone badges.

### Interaction Philosophy

Every control reports what it changes. Calculate / evaluate actions update derived UI state only, and status changes affect the synthetic review queue with an explicit toast. Filters update immediately. No control uses destructive language for analytics-only actions.

### Animation

Use quick 160–220ms opacity and transform transitions for view swaps, table row emphasis, and chart panels. Avoid looping motion except a very small live pulse in the service-health indicator. Respect reduced-motion preferences.

### Typography System

Use a neutral sans stack for body copy and a compact monospace stack for IDs, formulas, timestamps, and rule versions. Headlines are large but not oversized; labels are uppercase, tracked, and sparse. Numeric values use tabular lining to make comparisons fast.

### Brand Essence

FinCore is a calm evidence layer for financial operations teams who need to make explainable decisions without touching the ledger. Personality: measured, precise, transparent.

### Brand Voice

Headlines are direct and operational. CTAs describe the derived action, not a vague promise.

- “Review the signals behind every decision.”
- “Calculate a result without mutating the ledger.”

### Wordmark & Logo

The wordmark is paired with a compact outlined square mark containing a split diagonal: one half represents ledger truth, the other derived signal. In the UI, the mark is constructed from CSS so the product feels branded without relying on an external image asset.

### Signature Brand Color

Acid lime `#D6F36A` is the ownable FinCore signal color. It is used sparingly for active navigation, healthy state, and verified derived outputs.

## Data and behavior boundaries

- Money values are kept as decimal strings in the UI model and passed through BigInt-backed helpers for multiplication, division, and half-up quantization.
- Risk score uses the documented `0.30V + 0.25A + 0.20B + 0.15F + 0.10T` weights and thresholds: low `< 0.40`, medium `0.40–<0.70`, high `>= 0.70`.
- Medium and high assessments create a local review alert with reasons and `RV-2026.12` rule version.
- The overview, velocity, volume, and reconciliation reports are backed by deterministic fixtures so charts remain stable for evaluation.
- The UI makes the “high score is not proof of fraud” and “analytics never mutates the ledger” boundaries visible at the point of use.
