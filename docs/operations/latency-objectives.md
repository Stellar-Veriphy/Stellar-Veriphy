# Latency objectives: upload and verification journeys

These objectives say how fast the critical flows should be. Whether they succeed at all is covered by the [service-level indicators](service-level-indicators.md).

- **Window:** 28-day rolling.
- **Percentiles:** p95 is the everyday experience; p99 catches the slow tail.
- **Failed requests** are included, because users wait for them too.
- Every target is a histogram bucket boundary, so meeting it can be read without interpolation.

## Upload journey

Measurement source: frontend `/metrics`, `sv_pipeline_stage_duration_seconds` (server-side stage time).

| ID  | Measured operation               | Stage                           | p95      | p99      |
| --- | -------------------------------- | ------------------------------- | -------- | -------- |
| U1  | Validate upload metadata         | `upload.validate`               | ≤ 0.1 s  | ≤ 0.25 s |
| U2  | Store the upload record          | `storage.upload_record_write`   | ≤ 0.25 s | ≤ 1 s    |
| U3  | Start a resumable upload session | `storage.upload_session_write`  | ≤ 0.25 s | ≤ 1 s    |
| U4  | Record resumable upload progress | `storage.upload_session_update` | ≤ 0.25 s | ≤ 1 s    |

## Verification journey

| ID  | Measured operation                    | Source                                                     | p95      | p99    |
| --- | ------------------------------------- | ---------------------------------------------------------- | -------- | ------ |
| V1  | Accept a verification submission      | frontend stage `verification.job_enqueue`                  | ≤ 0.25 s | ≤ 1 s  |
| V2  | Process a verification once picked up | frontend stage `verification.process`                      | ≤ 2.5 s  | ≤ 10 s |
| V3  | Look up a verification or certificate | backend `sv_http_request_duration_seconds`, `GET` lookups  | ≤ 0.5 s  | ≤ 1 s  |
| V4  | Poll verification progress            | backend `sv_http_request_duration_seconds`, `.../progress` | ≤ 0.25 s | ≤ 1 s  |

V3's p99 matches the default `HTTP_SLOW_REQUEST_MS` (1000 ms), so `sv_http_slow_requests_total` points at the routes using up the budget.

## Queries

Stage objectives (U1 to U4, V1, V2). Change `0.95` for p99:

```promql
histogram_quantile(0.95,
  sum by (le, stage) (rate(sv_pipeline_stage_duration_seconds_bucket{stage=~"upload.validate|storage.upload_record_write|storage.upload_session_write|storage.upload_session_update|verification.job_enqueue|verification.process"}[28d])))
```

V3, result lookups:

```promql
histogram_quantile(0.95,
  sum by (le) (rate(sv_http_request_duration_seconds_bucket{environment="production",route=~"GET .{3}api.{2}(verifications|certificates).*",route!~".*progress.*"}[28d])))
```

V4, progress polling:

```promql
histogram_quantile(0.95,
  sum by (le) (rate(sv_http_request_duration_seconds_bucket{environment="production",route=~"GET .{3}api.{2}verifications.*progress.*"}[28d])))
```

## Review cadence

| When         | Who              | What                                                                        |
| ------------ | ---------------- | --------------------------------------------------------------------------- |
| Weekly       | On-call engineer | Read the same queries over 7 days; open an issue for any missed objective.  |
| Monthly      | Maintainers      | Review the 28-day values and decide whether to fix or to change the target. |
| Each release | Release owner    | Compare p95 before and after the deploy.                                    |
| Quarterly    | Maintainers      | Reassess the targets against real traffic.                                  |

The targets are starting points chosen from the flows' design, not from production data. Expect the first quarterly review to adjust them.

## Relationship to other measurements

- **Load tests** ([LOAD_TESTING.md](../../LOAD_TESTING.md)) time whole requests from the client, so their thresholds (for example `upload_register` p95 < 800 ms) are looser than the server-side stage targets here.
- **Browser metrics** such as Web Vitals are described in [frontend/PERFORMANCE_GUIDE.md](../../frontend/PERFORMANCE_GUIDE.md). They are collected in the browser and are not sent to Prometheus.

## Not yet measured

No objective is set for these, because nothing measures them on the server:

- file transfer time from the browser;
- time a verification job waits before the frontend worker picks it up;
- end-to-end time from submission to result.
