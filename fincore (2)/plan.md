# FinCore Ledger & Transfer Engine — Implementation Plan

## Product approach

FinCore is presented as an operator console for a double-entry ledger and safe INR transfer engine. The first complete slice is a focused, responsive dashboard that makes the financial model legible: derived balances, active holds, transfer states, idempotency, reversals, settlements, statements, and accounting integrity are visible as product concepts rather than hidden implementation details. Interactions use an in-memory demo domain model so the preview is immediately usable while mirroring the intended atomic posting rules.

The UI has four connected areas:

- **Overview** — liquidity, available funds, holds, integrity health, a 7-day posting trend, and recent transfer activity.
- **Transfers** — searchable transfer ledger with state badges, references, counterparties, amounts, and guarded actions.
- **Ledger** — account-level balance view, entry counts, debit/credit posture, and a transaction stream.
- **Controls** — explicit operational safeguards: idempotency, holds, reversals, and statement readiness.

The primary action is a quick transfer drawer embedded in the overview. It validates amount, prevents self-transfer, shows the source wallet's available balance, and on success appends an immutable-looking activity record plus a toast. Cancel and reverse actions update the selected transfer state with visible reasons.

## Design direction

Three possible styles were considered:

1. **Financial control room** — 0.06 probability; warm paper surfaces, deep navy rails, acid-lime health accents, and data-dense cards.
2. **Quiet wealth journal** — 0.08 probability; cream, charcoal, serif headlines, restrained tables, and editorial spacing.
3. **Neon settlement grid** — 0.07 probability; black canvas, electric cyan, magenta alerts, and dense monospace instrumentation.

### Chosen style: Financial control room

- **Design Movement:** contemporary treasury operations console with editorial finance reporting and restrained industrial UI.
- **Core Principles:** make the balance equation obvious; use color as state, not decoration; keep actions close to the evidence they change; create a calm sense of operational control.
- **Color Philosophy:** deep navy anchors trust and authority, soft bone white reduces visual fatigue, lime marks healthy movement and confirmed money, and coral is reserved for risk or reversal states.
- **Layout Paradigm:** a fixed left rail and wide, asymmetrical workspace; the overview leads with a horizontal KPI ribbon, then splits into a trend panel and action panel, with the activity table spanning the lower canvas.
- **Signature Elements:** lime “integrity pulse” markers, thin rule dividers with compact monospace metadata, and navy panels with offset lime edge accents.
- **Interaction Philosophy:** every action should show its financial consequence before commit; primary actions are direct and reversible where possible; status transitions are explicit.
- **Animation:** short, low-amplitude transitions for drawer entry, toast confirmation, row status changes, and the pulse marker; no decorative motion that competes with financial data.
- **Typography System:** system sans for UI clarity; compact monospace for references, amounts, and ledger metadata; strong uppercase micro-labels for operational context.
- **Brand Essence:** FinCore is the calm, auditable nerve center for moving money safely — precise, steady, accountable.
- **Brand Voice:** direct, operational, reassuring. Example lines: “Every posted transaction balances.” / “Available balance reflects active holds.”
- **Wordmark & Logo:** a compact FC monogram built from two offset ledger bars, paired with a strong wordmark.
- **Signature Brand Color:** signal lime `#c6f36b`, used only for healthy, settled, or ready states.

## Project structure

- `client/src/pages/Home.tsx` — dashboard state, transfer workflow, and presentational sections.
- `client/src/App.tsx` — route shell and app providers.
- `client/src/index.css` — palette, typography, layout primitives, responsive behavior, and motion.
- `client/public/manus-routes.json` — route manifest for `/`.
- `plan.md` / `TODO.md` — implementation record and acceptance status.

## Material and infrastructure constraints

The initialized React/Express/tRPC/Drizzle template has managed server and database capabilities enabled. This UI slice intentionally avoids destructive writes to the shared managed database while the domain is being demonstrated. The seeded database remains available for the later persistence pass; the current preview uses deterministic demo fixtures and an in-memory state transition layer so the app is safe to exercise repeatedly.

## Frontend/backend serving

The managed `pnpm dev` process serves the React client through the starter Vite/Express runtime on port 3000. The app keeps relative URLs, exposes `/manus-routes.json`, and retains the starter server health endpoint. The next persistence phase can map the same visible model into Drizzle tables and tRPC procedures without changing the primary UI contracts.
