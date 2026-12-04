# Container release and deployment

FinCore's release workflow builds and publishes two immutable images to GitHub Container Registry (GHCR): the Node/React canonical application from `fincore-completed/` and the private Python FastAPI risk service from `services/risk/`. It does not automatically deploy to an application host because no hosting target or deployment credentials are configured in this repository.

## Publish

1. Merge the reviewed branch to `main`.
2. Create and push a version tag, for example:

```bash
git checkout main
git pull
git tag v1.0.0
git push origin v1.0.0
```

3. Confirm the **Publish FinCore container** GitHub Actions workflow succeeds.
4. The image is published as `ghcr.io/shobhit75/fincore:v1.0.0` plus an immutable commit-SHA tag. Set package visibility deliberately in GitHub Packages.

## Deploy on a Docker host

1. Copy `fincore-completed/.env.example` to the deployment host's protected environment file.
2. Set `FINCORE_IMAGE=ghcr.io/shobhit75/fincore:v1.0.0` and `FINCORE_RISK_IMAGE=ghcr.io/shobhit75/fincore-risk:v1.0.0`, strong database passwords, `RISK_SERVICE_API_KEY`, `SANDBOX_WEBHOOK_SECRET`, a persistent database volume, and valid platform OAuth/session values.
3. Authenticate to GHCR with a token that has `read:packages` permission.
4. From `fincore-completed/`, run:

```bash
docker compose pull app migrate worker risk
docker compose up -d --no-build
docker compose ps
docker compose logs --tail=100 app worker risk migrate
```

5. Verify `/api/health` (liveness) and `/api/ready` (database/migration/worker readiness), sign in with the configured platform OAuth provider, then inspect ledger integrity and sandbox payment/notification flows.
6. Keep the MySQL volume and backups separate from container image lifecycle. Never run `docker compose down -v` on a host with data you intend to retain.

## Rollback

Set `FINCORE_IMAGE` to the previous immutable version tag, run `docker compose pull app migrate`, then `docker compose up -d --no-build`. A database migration rollback is a separate operation; do not assume an older app image can use a newer schema. Take a verified backup before releases that alter schema.

## Not covered yet

- Hosted deployment target, TLS termination, DNS, firewall and secret manager are not configured here.
- Encrypted backup/restore utilities and a CI restore drill exist, but scheduled off-site retention, key custody/rotation and migration rollback orchestration are not configured.
- No blue/green deployment, approval gate or runtime smoke test against a configured production URL exists.
- No real bank/payment provider is connected. This is an educational system; do not process real funds.
