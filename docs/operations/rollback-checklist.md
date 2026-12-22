# Deployment rollback checklist

Use this when a deployment or configuration change has made things worse and the fastest safe fix is to go back. Work top to bottom and tick each box; don't skip the verification section, because a rollback that wasn't checked is just a second unverified deploy.

Background reading, if you have time: [CI/CD pipeline rollback](../deployment/ci-cd-pipeline.md#rollback) (frontend blue/green), [contract rollback procedures](../deployment.md#rollback-procedures), and the [deployment log](deployment-log.md).

## 0. Decide: roll back or fix forward?

Roll back when **any** of these is true:

- [ ] Users are affected now (errors, failed verifications, broken pages) and the cause isn't understood within ~15 minutes.
- [ ] `/health/ready` is returning `503`, or the [infrastructure health dashboard](infrastructure-dashboard.md) shows an app service DOWN since the deploy.
- [ ] The change touched configuration or secrets and you can't tell which value is wrong.

Fix forward instead when the fix is a one-line, already-reviewed change **and** the previous version is known to be incompatible with data written since the deploy.

## 1. Before touching anything

- [ ] Announce in the team channel: what's broken, what you're about to roll back, who is driving. One driver at a time.
- [ ] Pause further merges to `main` so CD doesn't redeploy the bad version over your rollback.
- [ ] Identify what changed, using the deploy that started the incident:
  - Frontend/API image: CD workflow run, image tag, and the currently active color (`cat /opt/stellarveriphy/active_color` on the host).
  - Configuration: which env vars / secrets changed and their previous values.
  - Contracts: the new and previous contract IDs from [deployment-log.md](deployment-log.md).
  - Database: whether the deploy ran a migration, and whether it's reversible (see [migration-template.md](migration-template.md)).
- [ ] Capture evidence while it exists: failing request IDs, `GET /health` output, error-tracker links, container logs (`docker logs <container> --since 30m > incident.log`).

## 2. Roll back, in this order

Go back in the reverse order things were changed. Skip sections that don't apply.

### 2a. Configuration

- [ ] Restore previous values for every env var / secret changed in the deploy (GitHub **Settings → Secrets and variables → Actions** for CI-held secrets; the host's env file for runtime ones).
- [ ] Restart only the affected service so it re-reads its environment.
- [ ] If a Stellar network URL or passphrase changed, confirm `GET /health` no longer reports `reason: misconfigured`.

### 2b. Frontend / API (blue-green)

- [ ] Confirm the previous color's container is still running: `docker ps --filter name=stellarveriphy-`. Rollback can only go one step back; if it was stopped, redeploy the last good image tag with `blue-green-deploy.sh deploy <image>` instead.
- [ ] Flip traffic: run the **CD** workflow via `workflow_dispatch` with `rollback_environment` = `staging` or `production`. On the host, the equivalent is `scripts/deploy/blue-green-deploy.sh rollback`.
- [ ] Confirm `active_color` now names the previous color and nginx reloaded without errors.

### 2c. Database

Application rollback does not undo data migrations. Before running old code against changed data, obtain the data owner's compatibility decision. Pause affected writers, workers, and scheduled cleanup while reverting or restoring data. Restore and down-migration are alternative paths unless the migration plan explicitly requires both; do not blindly run a down migration against an already restored schema.

- [ ] If the deploy ran a reversible migration and the old code can't read the new schema, run the down migration. Take a backup first (`pg_dump` / `mongodump`) even if you have scheduled backups.
- [ ] If the migration isn't reversible, **stop** and restore from the pre-deploy backup only with a second operator's agreement. Data written since the deploy will be lost; record what was lost.
- [ ] Staging only: if the data is junk anyway, `scripts/reset-staging.sh --yes` gets you back to a known state.

### 2d. Contracts

Soroban contracts here are immutable, so "rollback" means pointing consumers back at the previous contract ID, not undeploying.

- [ ] Look up the previous contract ID in [deployment-log.md](deployment-log.md) and confirm it's still live: `stellar contract info --id <previous-id> --network <network>`.
- [ ] Repoint consumers (frontend config, oracle worker, backend) to the previous ID and redeploy/restart them.
- [ ] Note in the deployment log that the new ID is no longer active and why. Never delete the entry.
- [ ] Decide what happens to state written to the new contract while it was live (it stays on-chain; reissuing under the old contract is an app-level migration).

## 3. Verify after rollback

Don't close the incident until every box here is ticked.

- [ ] Record the target environment, incident/release ID, operator, rollback time, restored image digest/revision, configuration version identifiers (never secret values), and network/contract IDs. Confirm live routing serves that version rather than the failed release.
- [ ] Frontend `GET /api/health/ready` returns `200` through the deployed route. The Docker probe uses `?rpc=0`, so separately verify RPC/network health; container health alone cannot confirm external dependency recovery.
- [ ] `GET /health/live` returns `200` and `GET /health/ready` returns `200`.
- [ ] `GET /health` overall status is `up` (or `degraded` only for a dependency that was already degraded before the deploy).
- [ ] `curl -f $DEPLOY_URL/api/health` passes from outside the host (proves the proxy is routing to the right color).
- [ ] [Infrastructure health dashboard](infrastructure-dashboard.md): every tile UP, consecutive failures back to 0, no new failure reasons in the last 5 minutes.
- [ ] Walk the critical path by hand: open the home page, verify an existing certificate, and (on staging) submit a new verification.
- [ ] On staging, connect a testnet wallet and follow the new verification through completion to its certificate. Confirm existing records from before the failed deploy remain readable. On production, use read-only checks and an explicitly approved canary for any signing, writes, or paid transactions; record any write-flow check deferred to staging.
- [ ] Confirm the restored code supports the actual schema/migration version and data written by the failed release. Have the data owner check representative old and recent records, required fields, counts/integrity checks, and storage references against the migration plan. Record expected and actual results without copying private payloads.
- [ ] Check affected workers, queues, indexes, and caches for incompatible serialized data, duplicate processing, or missing jobs. Resume writers only after compatibility is confirmed, then verify processing progresses normally.
- [ ] If a backup was restored, record its recovery timestamp, the interval of lost or unreconciled writes, and reconciliation/owner approval. Irreversible migrations require a tested restore or a forward repair; redeploying an older image does not make them reversible. On-chain transactions and state remain permanent, and repointing contract IDs does not migrate that state.
- [ ] For a contract rollback: run `scripts/verify-deployment.sh <contract> <previous-id> <network>` against the restored contract ID (see also [Verification process](../deployment.md#verification-process)).
- [ ] Error rate in the error tracker is back to the pre-deploy baseline.
- [ ] Watch for 15 minutes before declaring it resolved.
- [ ] Attach timestamped health results, critical-flow outcomes, dashboard links, data-owner approval, and unresolved limitations to the incident record. If health, flow, or data checks fail, keep the incident open, isolate affected writes, and escalate to the incident commander/data owner for restore or forward repair rather than repeatedly flipping versions.

## 4. Afterwards

- [ ] Announce that the rollback is complete and verified, with the version now live.
- [ ] Re-enable merges only once the bad change is reverted on `main` (or a fix is merged), so the next CD run doesn't reintroduce it.
- [ ] Stop the bad color's container once you're confident you won't need to flip forward again.
- [ ] Update [deployment-log.md](deployment-log.md) for any contract changes.
- [ ] Open an issue for the root cause and write a short incident note: timeline, impact, what the rollback did, and what would have caught it earlier.
