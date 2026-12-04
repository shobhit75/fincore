# FinCore Web Portal — Implementation Plan

## Product scope
FinCore is an educational digital-wallet simulation frontend, not a banking system and not a source of authoritative balances. This build focuses on the customer experience plus an operations command center using deterministic mock data and API-shaped boundaries. It covers dashboard, wallet detail, beneficiaries, transfers, transactions, statements, disputes, profile, security, operations overview, risk, disputes, reconciliation, settlements, audit, and reports.

## Implementation approach
- Use Next.js App Router with TypeScript and Tailwind CSS.
- Keep a shared application shell with responsive sidebar navigation, route-aware page titles, demo persona switcher, compact state toolbar, and mobile bottom navigation.
- Keep mock data in `lib/mock-data.ts` and formatting/permission helpers in `lib/` so API replacement is isolated.
- Use client-side form behavior with React Hook Form + Zod for beneficiary, transfer, and dispute flows; preserve decimal money as strings in the UI.
- Use local state for the demo transfer journey while keeping the transfer status mapping explicit and API-shaped.
- Use reusable UI primitives for buttons, badges, cards, tables, dialogs, empty/error states, and metric rows.
- Maintain `public/manus-routes.json` as the route manifest required by the managed preview.

## Project structure
- `app/` — App Router pages and global styles.
- `components/` — application shell and reusable visual primitives.
- `lib/mock-data.ts` — deterministic customer and operations fixtures.
- `lib/format.ts` — INR and date formatting helpers.
- `lib/validation.ts` — Zod schemas for core forms.
- `docs/assessments/01-frontend.md` — design rationale and known limitations.
- `public/manus-routes.json` — source route inventory for preview tooling.

## Design

### Style options considered
- **Editorial finance console** (< 0.10): warm paper workspace, ink typography, thin ruled data tables, and restrained signal colors.
- **Midnight fintech cockpit** (< 0.10): dark chrome, luminous metrics, and dense operational dashboards.
- **Soft utility banking** (< 0.10): pastel cards, rounded controls, and friendly consumer-first surfaces.

### Selected direction — editorial finance console

**Design Movement:** A print-inspired operations ledger translated into a modern responsive SaaS console: crisp typography, rule lines, soft paper surfaces, and restrained high-signal color.

**Core Principles:** (1) Every number has context and currency. (2) Status is always written, never color-only. (3) Dense information is balanced by generous spacing and clear hierarchy. (4) Forms feel like guided financial paperwork, not generic admin inputs.

**Color Philosophy:** Deep ink navy establishes trust and orientation; warm canvas tones prevent the experience from feeling cold or over-technical; jade is reserved for healthy money movement; amber and coral are intentionally scarce so operational exceptions feel consequential.

**Layout Paradigm:** A persistent left rail acts as a ledger index while the main canvas uses an asymmetric editorial composition: a large “today” balance panel, narrow signal cards, and full-width activity tables. On mobile the rail collapses into a compact header and bottom action bar.

**Signature Elements:** A small vertical “FC” mark; ruled section labels with tiny uppercase metadata; metric numbers paired with plain-language status lines; a green “available” underline used only for the primary balance.

**Interaction Philosophy:** Actions feel reversible and legible. Primary CTAs expose what will happen next (“Review transfer”), destructive actions use explicit confirmation, and error states provide a safe next step rather than a dead end.

**Animation:** Use short opacity/translate transitions for page content and card hover states only. Avoid financial dashboard motion that could imply live balances or changing money.

**Typography System:** Use `DM Sans` for interface copy and `Space Mono` for amounts, IDs, and timestamps. Headings are semibold with tight tracking; labels use 10–11px uppercase mono; body copy stays at 13–15px for scanability.

**Brand Essence:** FinCore is the clear, calm ledger for simulated money movement — for customers and the people who keep their operations safe. Personality: precise, grounded, quietly confident.

**Brand Voice:** Headlines are direct and situational; CTAs describe the next safe step. Examples: “Your wallet, in plain sight.” and “Review before anything moves.”

**Wordmark & Logo:** A compact square mark with two offset ledger lines forming an F, paired with a lowercase wordmark and a tiny `SIM / 01` descriptor.

**Signature Brand Color:** `#B7F36B`, an acid-lime ledger highlight used as a precise accent against ink navy rather than as a general fill.

## Delivery workflow
1. Create the app shell, styles, route manifest, and mock data.
2. Add customer and operations page states and forms.
3. Add route-aware detail views and interactions for transfer/dispute/beneficiary demos.
4. Run TypeScript/build checks and managed diagnostics.
5. Start the managed dev command and verify key HTTP routes.
6. Save a checkpoint to `origin/main`.

## Explicit limitations
Authentication, server sessions, CSRF, authoritative balance calculation, reconciliation engine, risk scoring, file uploads, and real API calls remain mocked or represented as UI-only states because those capabilities are out of scope for this frontend project.
