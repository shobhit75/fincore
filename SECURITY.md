# Security policy and operating boundary

FinCore is an educational simulation. Do not use it to process real money or store real customer, bank, card, identity-document or production authentication data.

## Reporting

Report suspected vulnerabilities privately to the repository owner. Do not publish exploit details or real personal data in issues.

## Implemented controls in the canonical application

- Customer REST/tRPC procedures derive the customer identity and idempotency principal from verified server context; client-supplied actor/owner identifiers are not trusted.
- Administrator-only procedures guard provisioning, operations and ownership-recovery controls; customer procedures separately enforce wallet ownership.
- Canonical browser/API sessions are persisted in MySQL and checked for exact token ID, user, token hash, revocation state and expiry. Logout revokes the current session; customers can list/revoke other sessions while preserving the current one.
- Wallet ownership is persisted as a one-owner-per-wallet relation. Initial provisioning is administrator-authorized; recovery requires a different administrator to approve and the proposed customer to confirm from their authenticated session.
- Wallet ownership transition events are protected against update/delete by MySQL triggers installed with a privileged one-shot migration identity. The runtime database identity is kept separate and restricted for the audit-triggered deployment path.
- Customer beneficiary approval is bound to the destination wallet's current owner. Customer transfers revalidate ownership and consent after locking wallet accounts.
- Transfer postings use decimal arithmetic, balanced-entry validation, SQL transactions, idempotency records and ordered account-row locks. The concurrent-debit integration test verifies that competing debits cannot overspend the source wallet.
- The canonical ledger requires `DATABASE_URL` in production and refuses to silently use volatile in-memory balances.
- The generic outbound outbox dispatcher is disabled by default, requires a configured HTTPS receiver and signing secret, uses timestamped HMAC-SHA256 signatures, and delivers at-least-once. Receivers must verify signatures and deduplicate by stable event ID.

## Required operating safeguards

- Keep all secrets in a secret manager or protected environment; never commit `.env`, tokens, database dumps or real customer data.
- Rotate any secret ever committed to Git. Deleting it from the latest commit does not invalidate historical exposure.
- Apply reviewed SQL migrations with a privileged one-shot identity. Keep runtime credentials separate and least-privileged.
- Before any real deployment, independently verify database permissions, TLS, secret rotation, audit retention, encrypted backups, restore procedures, monitoring and incident response.
- Posted ledger entries should be corrected with compensating postings, not application-level edits or deletion. Deployment-specific database grants that enforce this rule still require verification.

## Known limitations and release blockers

- The separate `fincore (1)/` identity prototype still has process-memory user/session storage and is not the canonical ledger identity provider.
- Maker-checker recovery plus an authenticated target-customer confirmation establishes control of a FinCore account session; it does not establish legal identity, KYC, or ownership of an external bank account/UPI identifier. Independent identity evidence, notifications, rate limits and enhanced recovery monitoring remain open.
- External-recipient verification, real payment-provider adapters, inbound provider-webhook signature verification, settlement/reconciliation, external refunds and disputes are not implemented.
- Risk assessments are read-only demo heuristics from internal transfer history, not fraud verdicts or automated payment controls.
- Broader Playwright journeys, authenticated ledger load tests, rollback/restart fault injection, deployment-host verification, observability/alerting and backup/restore drills remain incomplete.
- The repository has not been independently certified or approved for handling regulated financial data or real funds.

See [Release Readiness](docs/RELEASE_READINESS.md) for the tracked completion gates. FinCore must remain an educational prototype and must not process real money.
