# ADR 0005: Persist and enforce the five-role FinCore access model

- **Status:** Accepted
- **Date:** 2026-12-06
- **Decision owners:** FinCore project

## Context

The Project 2 identity prototype defines five roles—customer, support_agent, operations_analyst, finance_admin and platform_admin—and a permission matrix. Its user/session/role store is process-memory based and explicitly refuses production execution. The canonical ledger application instead has MySQL-backed users, signed OAuth sessions, wallet ownership, REST and tRPC APIs. Keeping the role model only in the prototype leaves the canonical application with a broad user/admin split and fails to deliver the assessment's intended separation of duties.

## Decision

1. Preserve the canonical signed OAuth/JWT session and MySQL users table as the identity source. Do not import the prototype's process-memory authentication store.
2. Add a persistent MySQL role catalogue, user-role assignments, a singleton transaction guard and an append-only role-change event journal.
3. Backfill legacy canonical users as user → customer and admin → platform_admin. New OAuth users receive the equivalent default role on first successful database upsert.
4. Resolve active roles from MySQL for every authenticated request. Apply the same permission catalogue to tRPC and REST; never trust client-supplied roles or hide-only UI checks.
5. Separate customer routes from staff support routes. Support is read-only; operations staff receive operational/audit visibility and advisory risk assessment; finance staff receive finance and review permissions but not platform role management; platform administrators own role management and wallet-ownership governance.
6. Require a reason for every role grant/revocation, serialize changes using access_rbac_guard, reject self-role changes, protect the configured OAuth bootstrap owner and preserve at least one active platform administrator.
7. Protect the role event journal against updates and deletes with MySQL triggers; runtime application credentials remain CRUD-only and cannot change schema or drop the triggers.
8. Keep customer accounts separate from staff roles. Removing the final staff role from a normal account restores customer; a platform account must retain a staff role.
9. Expose platform-only role management and read-only staff workspaces through the canonical UI and documented API contracts.

## Permission boundaries

| Role | Main permissions | Explicit exclusions |
|---|---|---|
| customer | customer/wallet/beneficiary own-account access | no staff access |
| support_agent | customer, wallet and beneficiary reads | no financial writes, review decisions or platform settings |
| operations_analyst | operations/audit reads and advisory risk assessments | no ledger writes, dispute decisions or risk approvals |
| finance_admin | ledger and payment operations plus risk review | no platform role management or ownership governance |
| platform_admin | all permissions and access administration | self-role changes and removal of final platform admin are blocked |

## Consequences and trade-offs

- Role assignments and events survive process restarts and are shared across application instances.
- Permission changes apply on the next request because active assignments are read from MySQL per request; no stale browser or process-local role cache is authoritative.
- The legacy users.role enum is retained as a compatibility/bootstrap field. Fine-grained authorization is based only on access_user_roles.
- Audit events keep the target database user ID as an immutable historical reference even if that account is later deleted; actor foreign keys become null on actor deletion. Current assignments cascade on account deletion so disposable integration fixtures can be cleaned safely.
- This is application-level least-privilege RBAC for the educational sandbox, not a compliance certification or production identity proof.

## Verification required before acceptance

- MySQL migration applies on a fresh disposable database and backfills existing user/admin accounts.
- MySQL integration tests prove grant/revocation persistence, actor authorization, last-platform-admin protection and audit event creation.
- REST and tRPC authorization tests prove every role's allowed and denied actions.
- Customer and staff UI builds; staff views expose only their assigned workspace.
- Full canonical CI and dependency security audit pass.


## Acceptance evidence

- Core CI run [#47577433854](https://github.com/shobhit75/fincore/actions/runs/47577433854) passed migrations, typecheck, unit/API tests (including the MySQL RBAC integration suite), production build, container build, Compose readiness, MySQL restart/API-worker network fault injection, HIGH/CRITICAL image scan and encrypted backup/restore.
- Customer Portal CI run [#47577433821](https://github.com/shobhit75/fincore/actions/runs/47577433821) passed portal typecheck/build and the full customer/recipient/operator Playwright browser journey using the canonical role mapping.
- Dependency security audit passed on the same final application head.
