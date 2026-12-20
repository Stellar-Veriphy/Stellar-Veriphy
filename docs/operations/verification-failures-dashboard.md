# Verification failure categories dashboard

Shows why verifications fail, separating problems with the service from correct negative results.

- Definition: [`monitoring/grafana/dashboards/verification-failures.json`](../../monitoring/grafana/dashboards/verification-failures.json)
- Opening Grafana: see [infrastructure-dashboard.md](infrastructure-dashboard.md#opening-it). This dashboard is in the same _Stellar Veriphy_ folder, titled **Verification failure categories**.

## Metric

`sv_verification_results_total{result, category}` counts each verification once, when it finishes for good. Retries are not counted, and neither are cancellations.

- The frontend worker records it ([`frontend/lib/server/verification-metrics.ts`](../../frontend/lib/server/verification-metrics.ts)).
- The backend job queue records it for the `verification` queue. It has no registered verification handler yet, so its series stay at zero until one is added.

## Categories

| `result`               | `category`                  | Meaning                                      | Action                                                                            |
| ---------------------- | --------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------- |
| `service_fault`        | `provider_timeout`          | A provider did not answer in time.           | Check provider latency; see [provider-outage-drill.md](provider-outage-drill.md). |
| `service_fault`        | `provider_unavailable`      | A provider could not be reached or errored.  | Check `GET /health` and the provider dashboard.                                   |
| `service_fault`        | `provider_invalid_response` | A provider answered with something unusable. | Compare with recent provider or contract changes.                                 |
| `service_fault`        | `configuration_error`       | Credentials or configuration are wrong.      | Review recent configuration changes.                                              |
| `service_fault`        | `internal_error`            | Anything else on our side.                   | Search logs for the failing window; roll back if it follows a deploy.             |
| `verification_outcome` | `invalid_input`             | The submission did not pass input checks.    | None. A sudden rise may mean a client regression.                                 |
| `verification_outcome` | `verification_rejected`     | The content did not pass verification.       | None. This is the product working.                                                |
| `verification_outcome` | `access_denied`             | The submitter was not permitted to verify.   | None, unless permissions were recently changed.                                   |
| `succeeded`            | `none`                      | Verification passed.                         | None.                                                                             |

The frontend worker reports a job whose upload record has disappeared as `invalid_input`. If that category rises together with storage errors, investigate it as a fault.

## What is deliberately left out

Labels come from the fixed lists above. No job, upload or certificate IDs, hashes, creator accounts, file names, manifest contents or error messages are ever used as labels, so the dashboard cannot describe an individual record or person. Unrecognised error codes are counted as `internal_error`.

To follow up a single failed verification, use its correlation ID in the access-controlled logs ([upload-verification-observability.md](upload-verification-observability.md)), not the dashboard.

## Reading it

- **Service fault ratio rising:** an incident. Find the category, then follow the action above.
- **Outcome ratio rising, faults flat:** the service is healthy. Look for a change in what users submit.
- **NO DATA:** nothing finished in the range, or `/metrics` is not being scraped. Counters restart at zero when a process restarts.
