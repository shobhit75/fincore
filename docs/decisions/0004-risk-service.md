# ADR 0004: Separate Python risk analytics service

- **Status:** Accepted for the educational sandbox
- **Date:** 2026-12-04
- **Decision owners:** FinCore project

## Context

The handbook requires Python Decimal calculations and a FastAPI risk analytics service. The canonical financial ledger is implemented in the Node.js/TypeScript application using MySQL/InnoDB and Drizzle. Risk analytics must not become a second financial system of record or gain an uncontrolled path to post journal entries.

## Decision

1. Implement a separate Python 3.12+ FastAPI service under `services/risk/`.
2. Accept only synthetic, privacy-minimized references and aggregate activity counters. Do not send names, email addresses, bank details, card details or raw customer profiles.
3. Require decimal strings at the HTTP boundary. Validate them with a strict schema and convert to `decimal.Decimal` for comparisons and arithmetic. Reject JSON floating-point amounts, non-finite values, non-positive amounts and values with more than four fractional digits.
4. Protect the score endpoint with a server-to-server bearer token. The secret is supplied through `RISK_SERVICE_API_KEY`, stays inside the Docker network and is never exposed to the customer portal.
5. Return deterministic, explainable heuristic reasons, a capped score and a ruleset version. Results are explicitly advisory.
6. Keep the service read-only. It does not connect to the ledger database, create/modify transfers, post journal entries, reserve balances or automatically block customer transactions.
7. Run the service on the internal Compose network; do not publish its port to the host by default.
8. Test the service independently with pytest/HTTPX and build its non-root Docker image in GitHub Actions.

## Initial decision rules

- Repeated transfer velocity.
- Elevated daily transaction counts.
- Repeated recent failed attempts.
- New beneficiary indicator.
- High-value transfer threshold.

These rules are transparent demonstration heuristics. The score is not a calibrated probability, a validated fraud model, or a regulatory risk decision.

## Consequences

- Assessment 05 (Decimal) and the initial foundation of Assessment 06 (FastAPI risk analytics) have an independently testable implementation.
- The canonical Node API now calls the service with a server-only bearer token, four-second timeout and strict response validation. Successful and failed results are persisted in MySQL; service failures are visible as retry-required and do not affect the completed transfer.
- Administrators can explicitly review REVIEW/DECLINE results with APPROVED/REJECTED decisions, reviewer ID, timestamp and mandatory note. This review state does not currently alter transfer or ledger state.
- Assessments are requested on demand by an administrator; automatic assessment at transfer creation is not yet implemented.
- Model/ruleset changes must be versioned and tested. Do not change thresholds silently.
- A risk outage is stored as FAILED/REQUIRES_RETRY rather than an implicit approval. The financial ledger remains unchanged because the risk service is advisory and called after the transfer has already been persisted.

## Rejected alternatives

- **Put risk rules in the Node ledger service:** rejected because the handbook calls for a separate Python service and the service boundary gives an independently testable contract.
- **Let the Python service write ledger rows:** rejected because it would create a second writer for financial state and weaken authorization/invariant boundaries.
- **Train an opaque ML model immediately:** rejected because there is no validated dataset, labels, calibration or model governance in this synthetic project.
