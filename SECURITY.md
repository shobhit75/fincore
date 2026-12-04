# Security policy and operating boundary

FinCore is an educational financial-workflow simulation. It is not a regulated banking/payment platform. Do not process real money or store real customer, bank, card, identity-document or authentication data.

## Reporting

Report suspected vulnerabilities privately to the repository owner. Do not publish exploit details or real personal data in issues.

## Implemented application controls

- The canonical ledger and operations APIs require an authenticated administrator. Customer wallet/payment APIs use customer-role sessions and derive user identity from the verified server-side session; request bodies cannot choose a customer, owner or principal ID.
- Customer wallet access requires a persistent wallet-owner mapping. Beneficiary registration is per customer; transfers require an owned source and registered internal-wallet destination.
- App-issued JWTs carry a JTI. Logout stores the JTI in MySQL, and verification fails closed if the revocation store cannot be checked.
- The canonical ledger requires `DATABASE_URL` in production and refuses to silently use process memory.
- Financial amounts are decimal strings/decimal database values; the ledger enforces balanced postings, transactional idempotency and SQL row locks. Refunds are compensating postings rather than edits to prior entries.
- Sandbox provider callbacks verify raw-body HMAC-SHA256 signatures and a bounded timestamp window before the webhook service is invoked. Duplicate event IDs cannot post twice.
- Payment operations use a persistent inbox/outbox, leased delivery attempts, bounded retries, dead-letter state and idempotent in-app notification inserts. Administrative state changes/retries are recorded with actor and reason.
- Risk scores are deterministic demonstration heuristics. They are advisory; they do not automatically block or approve transfers.
- Docker images use a multi-stage build and a non-root runtime. CI applies migrations, runs tests, starts the full Compose stack, checks readiness/worker heartbeat, scans the final image for HIGH/CRITICAL vulnerabilities and performs an encrypted database backup/restore drill.
- Never commit `.env`, private credentials, tokens, database dumps, production logs or customer data. Rotate any secret that has ever been committed to Git; deleting it from the latest commit does not invalidate historical exposure.

## Sandbox and deployment safeguards

- The payment adapter only simulates a provider. There is no real acquirer, card processor, bank or UPI rail connected.
- Generate fresh `MANUS_JWT_SECRET`, `RISK_SERVICE_API_KEY` and `SANDBOX_WEBHOOK_SECRET` values for each environment. Keep them in a secret manager or protected deployment environment, never in source control.
- Keep the Python risk service and MySQL on private service networks. Do not publish MySQL or the risk API to the public internet.
- Restrict production database grants. The app role should not be able to update/delete entries belonging to posted ledger transactions; use compensating postings.
- Use TLS for app-to-database connections and for every external boundary. Keep backups encrypted and access-controlled, with the passphrase stored separately from backup files.
- Reconciliation imports are sandbox JSON files; they are not authoritative bank/acquirer statements and must not trigger automatic ledger adjustments.
- Require independent review before changing authorization, ledger posting, webhook signature or refund/reconciliation invariants.

## External production gates

The code does not configure the following infrastructure or compliance controls; these require an operator and the target hosting/provider accounts:

- Real provider/acquirer or bank integration, merchant credentials, signed provider contracts, PCI DSS scope assessment and card-data controls.
- Hosting target, DNS, TLS termination, firewall, deployment secrets, staged approval, rollback and production monitoring/alert thresholds.
- Scheduled off-site encrypted backups, backup-key custody/rotation, retention, tested disaster recovery and formal RPO/RTO.
- Database least-privilege grants, audited access, audit retention/immutability policy and an independent security review.
- Branch protection/rulesets, required reviewers and organization-level repository policy.

The separate legacy identity API under `fincore (1)/` remains an assessment prototype with its own process-memory store; it is not the canonical identity provider for the MySQL ledger application.
