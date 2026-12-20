# Alert ownership and escalation

Who responds to each production alert, what they do first, and when they hand it on. Alerts are defined in [`infra/prometheus/alerts.yml`](../../infra/prometheus/alerts.yml); each one carries `severity` and `owner` labels that match the tables below.

Ownership belongs to a **role**, never to a named person. Who currently holds each role is kept in the private operational roster, not in this repository.

> **Delivery is not configured yet.** `monitoring/prometheus-staging.yml` has an empty Alertmanager target list, so alerts show in the Prometheus UI but notify nobody. A production deployment must route `severity` and `owner` to its paging tool before relying on this page.

## Roles

| Role (`owner` label)                      | Responsibility                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------- |
| On-call engineer (`on-call-engineer`)     | Receives every page, acts as Incident Commander until handing over.    |
| Secondary on-call                         | Takes over when the primary does not acknowledge.                      |
| Backend maintainer (`backend-maintainer`) | Owns warnings for the API, job queue, database and dependencies.       |
| Security lead (`security-lead`)           | Owns abuse alerts and any incident involving exposure of data or keys. |

## Severity

| Label     | Meaning                                  | Acknowledge within                             | Incident severity                                          |
| --------- | ---------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------- |
| `page`    | Users are affected now or about to be.   | 15 minutes, any hour                           | SEV1 if verification is down for everyone, otherwise SEV2. |
| `warning` | Needs attention before it affects users. | 4 hours; next business day if raised overnight | SEV3. Raise it if users are already affected.              |

Full definitions are in [incident-severity-escalation.md](incident-severity-escalation.md).

## Critical alerts

| Alert                                     | Responsible role | Initial action                                                                                                                                         |
| ----------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CriticalDependencyDown`                  | On-call engineer | Call `GET /health` and read the remediation hint. If a deploy or config change preceded it, roll back first. See [health-checks.md](health-checks.md). |
| `VerificationProviderDown`                | On-call engineer | Confirm degraded mode with `GET /api/status/providers`, then follow [provider-outage-drill.md](provider-outage-drill.md).                              |
| `MongoDBConnectionPoolSaturationCritical` | On-call engineer | Look for slow queries and traffic spikes before restarting anything. See [database-pool-saturation.md](database-pool-saturation.md).                   |

## Warning alerts

| Alert                                    | Responsible role   | Initial action                                                                                          |
| ---------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------- |
| `DependencyDown`                         | Backend maintainer | Check `GET /health` and the `dependency down` log for the reason.                                       |
| `VerificationProviderDegraded`           | Backend maintainer | Check provider latency and errors on the provider dashboard; confirm fallback behaviour.                |
| `VerificationProviderHealthChecksStale`  | Backend maintainer | Confirm the backend is running and scraped. Until fixed, treat provider alerts as blind.                |
| `DependencyDegraded`                     | Backend maintainer | Check the dependency's latency panel on the infrastructure dashboard.                                   |
| `DependencyHealthChecksStale`            | Backend maintainer | Confirm the backend is running and scraped; check logs for health monitor errors.                       |
| `JobBacklogGrowing`                      | Backend maintainer | Confirm workers are running and maintenance mode is not pausing them. See [job-queue.md](job-queue.md). |
| `JobDeadLetterRate`                      | Backend maintainer | Read `topDeadErrors24h` from `GET /admin/jobs`; fix the cause before retrying jobs.                     |
| `JobFailureRatioHigh`                    | Backend maintainer | Group `sv_job_failures_total` by `code` to find the dominant error.                                     |
| `JobRetryLoop`                           | Backend maintainer | Inspect the suspect jobs in `GET /admin/jobs`.                                                          |
| `JobsStalling`                           | Backend maintainer | Check for worker crashes, out-of-memory restarts and hung handlers.                                     |
| `RetentionCleanupFailing`                | Backend maintainer | Read the cleanup logs, then dry-run with `POST /admin/maintenance/cleanup?dryRun=true`.                 |
| `RetentionCleanupNotRunning`             | Backend maintainer | Check that cleanup is enabled and no stale lock holds it. See [data-retention.md](data-retention.md).   |
| `MongoDBConnectionPoolSaturationWarning` | Backend maintainer | Find long-running operations before the pool reaches the critical threshold.                            |
| `SlowVerificationQueries`                | Backend maintainer | Find the query shape in `slow mongodb command` logs and `explain()` it.                                 |
| `PublicLookupScrapingSuspect`            | Security lead      | Review the pattern and hashed identity in logs. See [abuse-detection.md](abuse-detection.md).           |
| `PublicLookupAbuseThrottling`            | Security lead      | Check whether a legitimate integration needs trusted-tier credentials.                                  |

## Escalation

| When                                                   | Do this                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| A page is not acknowledged after 15 minutes            | Page the secondary on-call.                                                          |
| Still not acknowledged after 30 minutes                | Contact every maintainer on the roster; the first to answer takes command.           |
| The responder cannot diagnose a page within 30 minutes | Bring in the maintainer for the affected component.                                  |
| A warning is untouched after one business day          | The on-call engineer raises it with the maintainers and records who takes it.        |
| A warning is firing alongside user reports             | Treat it as a page.                                                                  |
| Any sign of exposed data or keys                       | Notify the security lead privately at once; follow [SECURITY.md](../../SECURITY.md). |

- Hand over explicitly: the new owner confirms, and the incident issue records the change.
- Acknowledging is not resolving. The owner keeps the alert until it clears or someone accepts it.
- If a role has no holder, the on-call engineer holds it.

## Adding or changing an alert

1. Set `severity` and `owner` in `alerts.yml`.
2. Add a row here with an initial action.
3. Run `pnpm test:monitoring`, which fails when an alert has no owner or no row.
