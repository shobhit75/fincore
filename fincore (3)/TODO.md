# FinCore Risk & Analytics — Delivery Outcomes

## 1. Precision-safe financial calculations

- [ ] Fee calculation multiplies amount by rate, rounds only at the final step to 2 decimals using half-up behavior, and renders money values as strings.
- [ ] Simple interest uses the assumed rule `principal × annual rate × days / 365` and communicates that assumption in the UI.
- [ ] Statement calculation uses `closing = opening + credits − debits`.
- [ ] Reconciliation calculation uses `difference = internal amount − provider amount`.
- [ ] Calculation inputs visibly reject malformed values and negative amounts where the product rule requires non-negative monetary inputs.
- [ ] Calculator copy calls out boundary coverage expectations: half-paisa values, zero, negatives, very large values, maximum precision, and invalid input.

## 2. Explainable risk assessment

- [ ] Every assessment uses five signals scaled from 0 to 1: velocity, amount anomaly, beneficiary risk, failure frequency, and timing anomaly.
- [ ] Score uses `R = 0.30V + 0.25A + 0.20B + 0.15F + 0.10T`.
- [ ] Bands are low below 0.40, medium from 0.40 to below 0.70, and high at 0.70 and above.
- [ ] Reasons are listed next to each score and identify the strongest contributing signals.
- [ ] Medium and high scores create a review alert carrying severity, reasons, status, and rule version.
- [ ] The worked example `V=0.8, A=0.6, B=0.5, F=0.2, T=0` is represented as score 0.52 / medium.

## 3. Alerts and assessment review

- [ ] Operators can inspect assessment IDs, transfer IDs, severity, score, signal mix, reasons, rule version, status, and created time.
- [ ] Alert workspace supports severity and status filters.
- [ ] Alert rows can be marked reviewed/resolved in the local review queue without changing ledger records.
- [ ] UI states that a high score is not proof of fraud and that resolution is an operations workflow outside the ledger.

## 4. Analytics and reports

- [ ] Overview exposes score distribution, alert counts, reconciliation status, recent assessment activity, service readiness, and data freshness.
- [ ] Velocity report shows transfers over time with customer/time-window context.
- [ ] Volume report shows transaction volume with status/type filtering and summarized totals.
- [ ] Reconciliation report shows matched / review / exception rows, differences, totals, and a batch benchmark indicator.
- [ ] Synthetic fixtures are labeled so no screen implies the app is reading a real ledger in this demo.

## 5. Read-only boundary and service state

- [ ] The application visibly says analytics never posts, edits, or deletes ledger records.
- [ ] Health and readiness indicators show analytics availability, data freshness, evaluation retry state, and report generation readiness.
- [ ] Internal service rule version and source view metadata are visible where an operator needs provenance.

## 6. Delivery hygiene

- [ ] Root route is listed in `public/manus-routes.json`.
- [ ] TypeScript diagnostics are clean and `pnpm check` passes.
- [ ] Production build passes with the starter Docker / Express runtime intact.
