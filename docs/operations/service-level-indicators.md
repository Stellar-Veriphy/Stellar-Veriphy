# Service-level indicators: verification availability

These indicators answer one question: **can users complete verification successfully?**

- Latency is covered separately in [latency-objectives.md](latency-objectives.md).
- Metrics are scraped as configured in [`monitoring/prometheus-staging.yml`](../../monitoring/prometheus-staging.yml).

## The journey being measured

| Step                         | Served by          | Indicator |
| ---------------------------- | ------------------ | --------- |
| Register an upload           | frontend API route | SLI-1     |
| Submit it for verification   | frontend API route | SLI-2     |
| Worker completes the job     | frontend worker    | SLI-3     |
| Look up the result           | backend            | SLI-4     |
| Critical dependencies usable | backend            | SLI-5     |
| Services reachable at all    | both               | SLI-6     |

## Conventions

- **Ratio:** every indicator is `good events / valid events`, from 0 to 1.
- **Window:** 28-day rolling, which always holds four of each weekday. Use a 1-hour window with the same formula when investigating an incident.
- **Retention:** Prometheus keeps 15 days by default, so the staging stack sets `--storage.tsdb.retention.time=35d`. Any other Prometheus needs at least 28 days.
- **No traffic:** a zero denominator means _no data_. Do not report it as 100%.
- **Counter resets:** always use `increase()` or `rate()`. The counters live in process memory and restart at zero.

## Indicators

### SLI-1: Upload registration success

- **Numerator:** upload record writes that succeeded.
- **Denominator:** all upload record writes attempted.
- **Window:** 28 days.
- **Data source:** frontend `/metrics`, `sv_pipeline_stage_duration_seconds_count`, stage `storage.upload_record_write`.
- **Exclusions:** malformed or invalid metadata (400/422). It is rejected before the write, so it never enters either side.

```promql
sum(increase(sv_pipeline_stage_duration_seconds_count{stage="storage.upload_record_write",outcome="ok"}[28d]))
/
sum(increase(sv_pipeline_stage_duration_seconds_count{stage="storage.upload_record_write"}[28d]))
```

### SLI-2: Verification submission acceptance

- **Numerator:** verification jobs successfully enqueued.
- **Denominator:** all enqueue attempts.
- **Window:** 28 days.
- **Data source:** frontend `/metrics`, stage `verification.job_enqueue`.
- **Exclusions:** requests without a valid `uploadId` (422) or for an unknown upload (404).

```promql
sum(increase(sv_pipeline_stage_duration_seconds_count{stage="verification.job_enqueue",outcome="ok"}[28d]))
/
sum(increase(sv_pipeline_stage_duration_seconds_count{stage="verification.job_enqueue"}[28d]))
```

### SLI-3: Verification completion

- **Numerator:** verification runs that finished without an error.
- **Denominator:** all verification runs.
- **Window:** 28 days.
- **Data source:** frontend `/metrics`, stage `verification.process`.
- **Exclusions:** none yet. See the limitation below.

```promql
sum(increase(sv_pipeline_stage_duration_seconds_count{stage="verification.process",outcome="ok"}[28d]))
/
sum(increase(sv_pipeline_stage_duration_seconds_count{stage="verification.process"}[28d]))
```

**Limitation:** this stage metric cannot tell a service fault from a legitimate negative result, such as a manifest mismatch, or from a user cancelling. All three count against the ratio, so it reads lower than real availability.

### SLI-4: Public lookup availability

- **Numerator:** lookup requests answered with a status below 500.
- **Denominator:** all lookup requests.
- **Window:** 28 days.
- **Data source:** backend `/metrics`, `sv_http_request_duration_seconds_count`, for `GET` routes under `/api/verifications` and `/api/certificates`.
- **Exclusions:**
  - `429`, on both sides: deliberate rate limiting.
  - Admin, health, metrics and `/api/status/*` routes. `/api/status/providers` returns `503` on purpose to report degradation.
  - Traffic from a `test` environment, via the `environment` label.

```promql
sum(increase(sv_http_request_duration_seconds_count{environment="production",route=~"GET .{3}api.{2}(verifications|certificates).*",status!~"429|5.."}[28d]))
/
sum(increase(sv_http_request_duration_seconds_count{environment="production",route=~"GET .{3}api.{2}(verifications|certificates).*",status!="429"}[28d]))
```

The `route` label holds the route's regular expression, for example `GET ^\/api\/verifications$`, which is why the selector skips characters with `.{3}` and `.{2}`. In staging, use `environment="test"` or whatever that deployment sets.

### SLI-5: Critical dependency availability

- **Numerator:** minutes in which every critical dependency was up or degraded.
- **Denominator:** minutes with a health sample.
- **Window:** 28 days.
- **Data source:** backend `/metrics`, `sv_dependency_health` (2 = up, 1 = degraded, 0 = down).
- **Exclusions:** planned maintenance (`sv_maintenance_mode == 1`).

```promql
avg_over_time(
  (
    (min(sv_dependency_health{critical="true"}) > bool 0)
    unless on() (max(sv_maintenance_mode) == 1)
  )[28d:1m]
)
```

### SLI-6: Service reachability

SLI-1 to SLI-4 only see requests that reach a running process. A service that is completely down records nothing, so always read them next to this one.

- **Numerator:** successful Prometheus scrapes.
- **Denominator:** all scrapes.
- **Window:** 28 days.
- **Data source:** the Prometheus `up` series for jobs `frontend` and `api`.
- **Exclusions:** none. Deployments that interrupt scraping count, because they interrupt users too.

```promql
avg_over_time(up{job=~"frontend|api"}[28d])
```

## Exclusions that apply everywhere

- **Synthetic load.** k6 runs ([LOAD_TESTING.md](../../LOAD_TESTING.md)) must target an environment with its own Prometheus, or their time range must be removed from the report.
- **Planned maintenance** is excluded only where an indicator says so. Elsewhere, note the maintenance window in the report instead of editing the numbers.

## Known blind spots

- A file that fails to transfer from the browser before reaching the API is not counted.
- An error while loading the upload record, before the enqueue stage starts, returns `500` but is not counted by SLI-2.
- On-chain anchoring is not yet part of the worker, so no indicator covers it.

## Review

The on-call engineer records each indicator weekly. Maintainers review the 28-day values monthly, and whenever a SEV1 or SEV2 incident shows a gap. Change a definition only by pull request, so that reported history stays explainable.
