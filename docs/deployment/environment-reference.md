# Environment configuration reference

Every supported configuration key, grouped by the process that reads it.

- **Required** keys have no usable default. **Conditional** keys are required only in the case described. **Optional** keys fall back to the default shown.
- Blank values are treated as unset by the backend.
- Secret keys never have an example value. Set them from your platform's secret store; never commit them, bake them into an image, or give them a `NEXT_PUBLIC_` name.
- Configuration is read at startup, so restart the process after a change. `NEXT_PUBLIC_*` values are compiled into the browser bundle, so **rebuild** the frontend to change them, and treat every one as public.

Related: [`backend/.env.example`](../../backend/.env.example), [`frontend/.env.local.example`](../../frontend/.env.local.example), [startup validation](./startup-validation.md), [log retention](./log-retention-and-access.md).

## Backend: server and network

| Key                              | Required    | Default                               | Purpose                                                                                          | Safe example                          |
| -------------------------------- | ----------- | ------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------- |
| `PORT`                           | Optional    | `4000`                                | HTTP listen port                                                                                 | `4000`                                |
| `LOG_LEVEL`                      | Optional    | `info`                                | `debug`, `info`, `warn` or `error`                                                               | `info`                                |
| `ADMIN_TOKEN`                    | Conditional | unset                                 | Bearer token for `/admin/*` and job cancellation. Admin endpoints are disabled when unset        | Secret: none shown                    |
| `RATE_LIMIT_TRUSTED_TOKENS`      | Optional    | unset                                 | Comma-separated tokens (32+ characters) granting higher rate limits                              | Secret: none shown                    |
| `MONGODB_URI`                    | Conditional | `mongodb://localhost:27017`           | Database connection string; required outside local development. Cancellation needs a replica set | Secret: none shown                    |
| `MONGODB_DB`                     | Optional    | `stellarveriphy`                      | Database name                                                                                    | `stellarveriphy`                      |
| `MONGODB_MAX_POOL_SIZE`          | Optional    | `100`                                 | Connection pool limit per server                                                                 | `100`                                 |
| `MONGODB_SLOW_QUERY_MS`          | Optional    | `200`                                 | Slow command log threshold; `0` disables                                                         | `200`                                 |
| `STELLAR_NETWORK`                | Optional    | `testnet`                             | `testnet`, `mainnet` or `futurenet`                                                              | `testnet`                             |
| `STELLAR_NETWORK_PASSPHRASE`     | Optional    | unset                                 | Defaults to the passphrase for the network; must match it                                        | `Test SDF Network ; September 2015`   |
| `STELLAR_HORIZON_URL`            | Optional    | `https://horizon-testnet.stellar.org` | Horizon endpoint. Set it when the network is not testnet                                         | `https://horizon-testnet.stellar.org` |
| `STELLAR_SOROBAN_RPC_URL`        | Optional    | `https://soroban-testnet.stellar.org` | Soroban RPC endpoint. Set it when the network is not testnet                                     | `https://soroban-testnet.stellar.org` |
| `STELLAR_MAX_LEDGER_AGE_SECONDS` | Optional    | `60`                                  | Horizon is degraded when its latest ledger is older                                              | `60`                                  |
| `PROVIDER_TRAFFIC_ENVIRONMENT`   | Optional    | unset                                 | `test` or `production`; derived from the network. `production` requires HTTPS provider URLs      | `test`                                |

## Backend: integrations and health

Each `EXTERNAL_API_*` key can be overridden per service as `EXTERNAL_API_<SERVICE>_<SETTING>`, where the service is `HORIZON`, `SOROBAN_RPC`, `IPFS`, `KMS`, `TEE_ORACLE` or `WEBHOOK`.

| Key                                | Required    | Default   | Purpose                                                          | Safe example                        |
| ---------------------------------- | ----------- | --------- | ---------------------------------------------------------------- | ----------------------------------- |
| `IPFS_API_URL`                     | Conditional | unset     | IPFS API; required if `ipfs` is a critical dependency            | `http://localhost:5001`             |
| `KMS_HEALTH_URL`                   | Conditional | unset     | KMS health endpoint; required if `kms` is critical               | `https://kms.example.com/health`    |
| `ORACLE_HEALTH_URL`                | Conditional | unset     | TEE oracle health endpoint; required if `tee_oracle` is critical | `https://oracle.example.com/health` |
| `HEALTH_CRITICAL_DEPENDENCIES`     | Optional    | `mongodb` | Dependencies that gate `/health/ready`                           | `mongodb`                           |
| `HEALTH_CHECK_INTERVAL_MS`         | Optional    | `30000`   | Time between checks                                              | `30000`                             |
| `HEALTH_CHECK_TIMEOUT_MS`          | Optional    | `5000`    | Per-check timeout                                                | `5000`                              |
| `HEALTH_CHECK_RETRIES`             | Optional    | `2`       | Retries before a dependency is down                              | `2`                                 |
| `EXTERNAL_API_TIMEOUT_MS`          | Optional    | `10000`   | Per-attempt timeout for third-party calls                        | `10000`                             |
| `EXTERNAL_API_RETRIES`             | Optional    | `2`       | Retries, 0 to 5                                                  | `2`                                 |
| `EXTERNAL_API_RETRY_BASE_DELAY_MS` | Optional    | `250`     | First backoff delay                                              | `250`                               |
| `EXTERNAL_API_RETRY_MAX_DELAY_MS`  | Optional    | `5000`    | Backoff cap; at least the base delay                             | `5000`                              |
| `EXTERNAL_API_TOTAL_TIMEOUT_MS`    | Optional    | `30000`   | Budget across attempts; at least the timeout                     | `30000`                             |

## Backend: jobs and webhooks

| Key                               | Required    | Default  | Purpose                                                                         | Safe example                        |
| --------------------------------- | ----------- | -------- | ------------------------------------------------------------------------------- | ----------------------------------- |
| `JOB_CONCURRENCY`                 | Optional    | `4`      | Concurrent jobs per queue                                                       | `4`                                 |
| `JOB_POLL_INTERVAL_MS`            | Optional    | `1000`   | Queue poll interval                                                             | `1000`                              |
| `JOB_HEARTBEAT_MS`                | Optional    | `10000`  | Running job heartbeat                                                           | `10000`                             |
| `JOB_STALL_TIMEOUT_MS`            | Optional    | `60000`  | Silence after which a job is recovered                                          | `60000`                             |
| `JOB_TIMEOUT_MS`                  | Optional    | `300000` | Per-attempt timeout                                                             | `300000`                            |
| `JOB_MAX_ATTEMPTS`                | Optional    | `5`      | Attempts before dead-letter                                                     | `5`                                 |
| `JOB_RETRY_BASE_DELAY_MS`         | Optional    | `5000`   | First retry delay                                                               | `5000`                              |
| `JOB_RETRY_MAX_DELAY_MS`          | Optional    | `600000` | Retry delay cap                                                                 | `600000`                            |
| `JOB_RETRY_LOOP_THRESHOLD`        | Optional    | `3`      | Attempts that flag a retry loop                                                 | `3`                                 |
| `JOB_MONITOR_INTERVAL_MS`         | Optional    | `15000`  | Stall recovery and metric sampling interval                                     | `15000`                             |
| `WEBHOOK_ENDPOINTS`               | Optional    | unset    | Comma-separated receiver URLs; empty disables. URLs carrying tokens are secrets | `https://hooks.example.com/veriphy` |
| `WEBHOOK_SIGNING_SECRET`          | Conditional | unset    | HMAC key (32+ bytes); required when endpoints are set                           | Secret: none shown                  |
| `WEBHOOK_SIGNING_SECRET_PREVIOUS` | Optional    | unset    | Previous key during rotation                                                    | Secret: none shown                  |
| `WEBHOOK_MAX_ATTEMPTS`            | Optional    | `8`      | Delivery attempts, 1 to 20                                                      | `8`                                 |

## Backend: request limits, caching and abuse detection

| Key                                          | Required | Default    | Purpose                                     | Safe example |
| -------------------------------------------- | -------- | ---------- | ------------------------------------------- | ------------ |
| `MAX_BODY_BYTES`                             | Optional | `65536`    | JSON body limit; not above the upload limit | `65536`      |
| `MAX_UPLOAD_BYTES`                           | Optional | `26214400` | Upload limit                                | `26214400`   |
| `MAX_RESPONSE_BYTES`                         | Optional | `1048576`  | Response size limit                         | `1048576`    |
| `HTTP_SLOW_REQUEST_MS`                       | Optional | `1000`     | Slow request threshold                      | `1000`       |
| `HTTP_REQUEST_TIMEOUT_MS`                    | Optional | `30000`    | Request abort timeout                       | `30000`      |
| `RATE_LIMIT_WINDOW_MS`                       | Optional | `60000`    | Rate limit window, at least 1000            | `60000`      |
| `RATE_LIMIT_PUBLIC_READ_ANONYMOUS`           | Optional | `120`      | Requests per window, anonymous              | `120`        |
| `RATE_LIMIT_PUBLIC_READ_AUTHENTICATED`       | Optional | `300`      | Requests per window, authenticated          | `300`        |
| `RATE_LIMIT_PUBLIC_READ_TRUSTED`             | Optional | `1200`     | Requests per window, trusted token          | `1200`       |
| `PUBLIC_CACHE_MAX_ENTRIES`                   | Optional | `10000`    | Public read cache size                      | `10000`      |
| `PUBLIC_CACHE_STATUS_TTL_MS`                 | Optional | `300000`   | TTL for final statuses                      | `300000`     |
| `PUBLIC_CACHE_CONTENT_HASH_TTL_MS`           | Optional | `30000`    | TTL for lookups by content hash             | `30000`      |
| `PUBLIC_CACHE_NEGATIVE_TTL_MS`               | Optional | `5000`     | TTL for not-found results                   | `5000`       |
| `ABUSE_DETECTION_ENABLED`                    | Optional | `true`     | Detect scraping of public lookups           | `true`       |
| `ABUSE_DETECTION_WINDOW_MS`                  | Optional | `60000`    | Detection window, at least 1000             | `60000`      |
| `ABUSE_DETECTION_DISTINCT_TARGETS_THRESHOLD` | Optional | `40`       | Distinct records per window                 | `40`         |
| `ABUSE_DETECTION_REPEAT_TARGET_THRESHOLD`    | Optional | `60`       | Repeats of one record per window            | `60`         |
| `ABUSE_DETECTION_WINDOW_REQUESTS_THRESHOLD`  | Optional | `100`      | Total lookups per window                    | `100`        |
| `ABUSE_DETECTION_THROTTLE_MS`                | Optional | `300000`   | Throttle duration; `0` only alerts          | `300000`     |
| `ABUSE_DETECTION_ALERT_COOLDOWN_MS`          | Optional | `60000`    | Minimum gap between alerts                  | `60000`      |
| `ABUSE_DETECTION_MAX_TRACKED_IDENTITIES`     | Optional | `10000`    | Memory bound                                | `10000`      |
| `RISK_WINDOW_MS`                             | Optional | `3600000`  | Advisory failure risk window                | `3600000`    |
| `RISK_MINIMUM_FAILURES`                      | Optional | `3`        | Failures before scoring                     | `3`          |
| `RISK_POINTS_PER_FAILURE`                    | Optional | `10`       | Score per failure                           | `10`         |
| `RISK_REVIEW_SCORE`                          | Optional | `50`       | Score that asks for review                  | `50`         |
| `EVIDENCE_DOWNLOAD_TTL_SECONDS`              | Optional | `300`      | Evidence link lifetime, capped at 900       | `300`        |

## Backend: maintenance, retention and storage

| Key                                 | Required | Default | Purpose                                                        | Safe example             |
| ----------------------------------- | -------- | ------- | -------------------------------------------------------------- | ------------------------ |
| `MAINTENANCE_MODE`                  | Optional | `false` | Force maintenance mode on                                      | `false`                  |
| `MAINTENANCE_MESSAGE`               | Optional | unset   | Message shown to users; a built-in text is the default         | `Back at 14:00 UTC`      |
| `MAINTENANCE_REFRESH_MS`            | Optional | `5000`  | How often the stored flag is read                              | `5000`                   |
| `MAINTENANCE_RETRY_AFTER_SECONDS`   | Optional | `300`   | `Retry-After` when no end time is set                          | `300`                    |
| `RETENTION_CLEANUP_ENABLED`         | Optional | `true`  | Run retention cleanup                                          | `true`                   |
| `RETENTION_INTERVAL_MINUTES`        | Optional | `60`    | Cleanup interval                                               | `60`                     |
| `RETENTION_BATCH_SIZE`              | Optional | `500`   | Records per batch                                              | `500`                    |
| `RETENTION_MAX_BATCHES_PER_RUN`     | Optional | `20`    | Batches per run                                                | `20`                     |
| `RETENTION_IDLE_SESSION_HOURS`      | Optional | `24`    | Idle session expiry                                            | `24`                     |
| `RETENTION_COMPLETED_SESSION_DAYS`  | Optional | `7`     | Completed session retention                                    | `7`                      |
| `RETENTION_ARCHIVE_DAYS`            | Optional | `90`    | Archive retention                                              | `90`                     |
| `RETENTION_SUCCEEDED_JOB_DAYS`      | Optional | `7`     | Succeeded job retention                                        | `7`                      |
| `RETENTION_DEAD_JOB_DAYS`           | Optional | `30`    | Dead job retention                                             | `30`                     |
| `MEDIA_STORAGE_DIR`                 | Optional | unset   | Local evidence directory; enables orphan cleanup and downloads | `/var/lib/veriphy/media` |
| `ORPHAN_MEDIA_CLEANUP_ENABLED`      | Optional | `true`  | Delete unreferenced files                                      | `true`                   |
| `ORPHAN_MEDIA_MIN_AGE_HOURS`        | Optional | `48`    | Never delete newer files                                       | `48`                     |
| `ORPHAN_MEDIA_MAX_DELETE_PERCENT`   | Optional | `25`    | Abort if more files look orphaned                              | `25`                     |
| `CHECKSUM_SCANNER_ENABLED`          | Optional | `true`  | Re-hash stored evidence                                        | `true`                   |
| `CHECKSUM_SCANNER_INTERVAL_MINUTES` | Optional | `360`   | Scan interval                                                  | `360`                    |
| `CHECKSUM_SCANNER_BATCH_SIZE`       | Optional | `50`    | Records per batch                                              | `50`                     |
| `CHECKSUM_SCANNER_MAX_ALERT_IDS`    | Optional | `100`   | IDs per alert                                                  | `100`                    |

## Backend: capacity forecast

| Key                                          | Required | Default | Purpose                                 | Safe example |
| -------------------------------------------- | -------- | ------- | --------------------------------------- | ------------ |
| `CAPACITY_FORECAST_ENABLED`                  | Optional | `true`  | Enable forecasts                        | `true`       |
| `CAPACITY_FORECAST_HORIZON_DAYS`             | Optional | `30`    | Days projected ahead                    | `30`         |
| `CAPACITY_FORECAST_SAMPLE_WINDOW_DAYS`       | Optional | `14`    | Days of history                         | `14`         |
| `CAPACITY_FORECAST_MIN_SAMPLES`              | Optional | `3`     | Samples needed, at least 2              | `3`          |
| `CAPACITY_FORECAST_WARNING_PERCENT`          | Optional | `80`    | Default warning threshold               | `80`         |
| `CAPACITY_FORECAST_CRITICAL_PERCENT`         | Optional | `90`    | Default critical threshold              | `90`         |
| `CAPACITY_FORECAST_STORAGE_CAPACITY_BYTES`   | Optional | `0`     | Storage capacity; `0` disables          | `0`          |
| `CAPACITY_FORECAST_STORAGE_WARNING_PERCENT`  | Optional | `80`    | Storage warning                         | `80`         |
| `CAPACITY_FORECAST_STORAGE_CRITICAL_PERCENT` | Optional | `90`    | Storage critical                        | `90`         |
| `CAPACITY_FORECAST_QUEUE_CAPACITY`           | Optional | `0`     | Maximum pending jobs; `0` disables      | `0`          |
| `CAPACITY_FORECAST_QUEUE_WARNING_PERCENT`    | Optional | `80`    | Queue warning                           | `80`         |
| `CAPACITY_FORECAST_QUEUE_CRITICAL_PERCENT`   | Optional | `90`    | Queue critical                          | `90`         |
| `CAPACITY_FORECAST_API_CAPACITY_RPM`         | Optional | `0`     | Sized requests per minute; `0` disables | `0`          |
| `CAPACITY_FORECAST_API_WARNING_PERCENT`      | Optional | `80`    | API warning                             | `80`         |
| `CAPACITY_FORECAST_API_CRITICAL_PERCENT`     | Optional | `90`    | API critical                            | `90`         |

## Frontend: public (build time, visible in the browser)

| Key                                     | Required    | Default                                                     | Purpose                                                                        | Safe example                                                |
| --------------------------------------- | ----------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `NEXT_PUBLIC_NETWORK`                   | Required    | unset                                                       | `testnet`, `mainnet` or `futurenet`. The container refuses to start without it | `testnet`                                                   |
| `NEXT_PUBLIC_STELLAR_NETWORK`           | Optional    | unset                                                       | Legacy name for the network, still read by some client code                    | `testnet`                                                   |
| `NEXT_PUBLIC_NETWORK_PASSPHRASE`        | Optional    | unset                                                       | Passphrase for wallets that cannot report it; defaults to testnet              | `Test SDF Network ; September 2015`                         |
| `NEXT_PUBLIC_TESTNET_RPC_URL`           | Optional    | `https://soroban-testnet.stellar.org`                       | Testnet RPC                                                                    | `https://soroban-testnet.stellar.org`                       |
| `NEXT_PUBLIC_MAINNET_RPC_URL`           | Optional    | `https://mainnet.stellar.validationcloud.io/v1/soroban/rpc` | Mainnet RPC. Never put a private API key in it                                 | `https://mainnet.stellar.validationcloud.io/v1/soroban/rpc` |
| `NEXT_PUBLIC_FUTURENET_RPC_URL`         | Optional    | `https://rpc-futurenet.stellar.org`                         | Futurenet RPC                                                                  | `https://rpc-futurenet.stellar.org`                         |
| `NEXT_PUBLIC_RPC_URL`                   | Optional    | unset                                                       | Expected RPC URL compared by the drift check                                   | `https://soroban-testnet.stellar.org`                       |
| `NEXT_PUBLIC_ORACLE_CONTRACT_ID`        | Conditional | unset                                                       | Oracle contract; needed for on-chain features                                  | `C...`                                                      |
| `NEXT_PUBLIC_PROVENANCE_CONTRACT_ID`    | Conditional | unset                                                       | Provenance contract                                                            | `C...`                                                      |
| `NEXT_PUBLIC_REGISTRY_CONTRACT_ID`      | Conditional | unset                                                       | Registry contract                                                              | `C...`                                                      |
| `NEXT_PUBLIC_API_URL`                   | Optional    | unset                                                       | API base URL; each app environment has its own default                         | `https://api.example.com`                                   |
| `NEXT_PUBLIC_APP_URL`                   | Optional    | unset                                                       | Canonical site URL for sitemaps and social cards                               | `https://app.example.com`                                   |
| `NEXT_PUBLIC_BASE_URL`                  | Optional    | unset                                                       | Base URL used by the blog feed                                                 | `https://app.example.com`                                   |
| `NEXT_PUBLIC_APP_ENV`                   | Optional    | unset                                                       | `development`, `preview`, `staging`, `production` or `test`                    | `staging`                                                   |
| `NEXT_PUBLIC_ENV`                       | Optional    | unset                                                       | Environment label for feature flags and error tracking                         | `staging`                                                   |
| `NEXT_PUBLIC_DEPLOY_ENV`                | Optional    | unset                                                       | Deployment label; `preview` blocks search indexing                             | `preview`                                                   |
| `NEXT_PUBLIC_MOCK_WALLET`               | Optional    | `false`                                                     | In-memory wallet for tests. Never `true` in production                         | `false`                                                     |
| `NEXT_PUBLIC_ADMIN_ADDRESSES`           | Optional    | unset                                                       | Comma-separated public addresses shown admin UI                                | `G...`                                                      |
| `NEXT_PUBLIC_LOCALE`                    | Optional    | unset                                                       | Default locale                                                                 | `en`                                                        |
| `NEXT_PUBLIC_VERIFICATION_CACHE_TTL_MS` | Optional    | unset                                                       | Client cache lifetime; built-in default when unset                             | `60000`                                                     |
| `NEXT_PUBLIC_MAINTENANCE_MODE`          | Optional    | `false`                                                     | Static maintenance banner                                                      | `false`                                                     |
| `NEXT_PUBLIC_MAINTENANCE_MESSAGE`       | Optional    | unset                                                       | Text for the static banner                                                     | `Back at 14:00 UTC`                                         |
| `NEXT_PUBLIC_ERROR_TRACKING`            | Optional    | unset                                                       | Enable client error tracking                                                   | `false`                                                     |
| `NEXT_PUBLIC_ERROR_TRACKING_DSN`        | Optional    | unset                                                       | Client error tracking DSN. It is public once built                             | Secret: none shown                                          |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`          | Optional    | unset                                                       | Web push public key                                                            | `BExamplePublicKey`                                         |
| `NEXT_PUBLIC_WALLET_NETWORK`            | Optional    | unset                                                       | Set by the staging Compose file                                                | `testnet`                                                   |
| `NEXT_PUBLIC_WEB_VITALS_LCP_THRESHOLD`  | Optional    | `2500`                                                      | LCP budget in ms                                                               | `2500`                                                      |
| `NEXT_PUBLIC_WEB_VITALS_CLS_THRESHOLD`  | Optional    | `0.1`                                                       | CLS budget                                                                     | `0.1`                                                       |
| `NEXT_PUBLIC_WEB_VITALS_INP_THRESHOLD`  | Optional    | `200`                                                       | INP budget in ms                                                               | `200`                                                       |

## Frontend: server only

| Key                                          | Required    | Default                 | Purpose                                                       | Safe example                     |
| -------------------------------------------- | ----------- | ----------------------- | ------------------------------------------------------------- | -------------------------------- |
| `VERIFICATION_BACKEND_URL`                   | Optional    | `http://localhost:4000` | Backend for the verification status proxy                     | `http://localhost:4000`          |
| `BACKEND_URL`                                | Optional    | `http://localhost:4000` | Backend for the maintenance status proxy                      | `http://localhost:4000`          |
| `VERIPHY_DATA_DIR`                           | Optional    | unset                   | Writable data directory; the image uses `/app/frontend/.data` | `/app/frontend/.data`            |
| `API_TOKENS`                                 | Optional    | unset                   | `token:role:subject` entries                                  | Secret: none shown               |
| `API_TOKEN_BOOTSTRAP_SECRET`                 | Optional    | unset                   | Issues the first admin API token                              | Secret: none shown               |
| `API_TOKEN_ENFORCEMENT`                      | Optional    | unset                   | `off`, `monitor` or `enforce`; `enforce` in production        | `monitor`                        |
| `AUTH_ACCESS_TTL_SECONDS`                    | Optional    | `900`                   | Access token lifetime                                         | `900`                            |
| `AUTH_SESSION_IDLE_SECONDS`                  | Optional    | `604800`                | Idle session expiry                                           | `604800`                         |
| `AUTH_SESSION_MAX_SECONDS`                   | Optional    | `2592000`               | Maximum session lifetime                                      | `2592000`                        |
| `AUTH_REFRESH_REUSE_GRACE_SECONDS`           | Optional    | `30`                    | Refresh reuse grace                                           | `30`                             |
| `AUTH_REFRESH_LEAD_SECONDS`                  | Optional    | `60`                    | Refresh this long before expiry                               | `60`                             |
| `HEALTH_RPC_TIMEOUT_MS`                      | Optional    | `3000`                  | Readiness RPC probe timeout                                   | `3000`                           |
| `MAX_VERIFICATION_FILE_SIZE_BYTES`           | Optional    | `104857600`             | Upload limit for verification requests                        | `104857600`                      |
| `ALLOWED_VERIFICATION_FILE_TYPES`            | Optional    | unset                   | Comma-separated MIME types; built-in list when unset          | `image/png,image/jpeg`           |
| `VERIFICATION_RATE_LIMIT_WINDOW_MS`          | Optional    | `60000`                 | Rate limit window                                             | `60000`                          |
| `VERIFICATION_RATE_LIMIT_MAX_REQUESTS`       | Optional    | `30`                    | Requests per window                                           | `30`                             |
| `VERIFICATION_RATE_LIMIT_BACKOFF_BASE_MS`    | Optional    | `5000`                  | First backoff                                                 | `5000`                           |
| `VERIFICATION_RATE_LIMIT_BACKOFF_MULTIPLIER` | Optional    | `2`                     | Backoff multiplier                                            | `2`                              |
| `VERIFICATION_RATE_LIMIT_WHITELIST`          | Optional    | unset                   | Comma-separated identifiers exempt from limits                | `203.0.113.10`                   |
| `ORACLE_MAX_RETRIES`                         | Optional    | `3`                     | Oracle request retries                                        | `3`                              |
| `ORACLE_RETRY_BASE_DELAY_MS`                 | Optional    | `500`                   | First retry delay                                             | `500`                            |
| `ORACLE_RETRY_BACKOFF_MULTIPLIER`            | Optional    | `2`                     | Retry multiplier                                              | `2`                              |
| `ORACLE_PROVIDER_RATE_WINDOW_MS`             | Optional    | `60000`                 | Per-provider window                                           | `60000`                          |
| `ORACLE_PROVIDER_RATE_MAX_REQUESTS`          | Optional    | `100`                   | Per-provider requests                                         | `100`                            |
| `ERROR_LOGGING_ENABLED`                      | Optional    | `false`                 | Record received error reports                                 | `false`                          |
| `ERROR_TRACKING_ENABLED`                     | Optional    | `false`                 | Forward error reports                                         | `false`                          |
| `ERROR_TRACKING_DSN`                         | Conditional | unset                   | Destination when forwarding is enabled                        | Secret: none shown               |
| `ERROR_TRACKING_API`                         | Optional    | unset                   | Source map upload endpoint                                    | `https://errors.example.com/api` |
| `ERROR_TRACKING_TOKEN`                       | Optional    | unset                   | Source map upload credential                                  | Secret: none shown               |
| `RELEASE_VERSION`                            | Optional    | unset                   | Release tag for source maps                                   | `v1.0.0`                         |

## Container and Compose

`PORT` is `3000` in the container. `docker run` needs `NEXT_PUBLIC_NETWORK`; the Compose files set it.

| Key                              | Required    | Default      | Purpose                                                                       | Safe example            |
| -------------------------------- | ----------- | ------------ | ----------------------------------------------------------------------------- | ----------------------- |
| `NODE_ENV`                       | Optional    | `production` | Set by the image                                                              | `production`            |
| `HOSTNAME`                       | Optional    | `0.0.0.0`    | Bind address in the image                                                     | `0.0.0.0`               |
| `PREVIEW_PORT`                   | Optional    | `4100`       | Host port for a preview                                                       | `4100`                  |
| `PREVIEW_PORT_BASE`              | Optional    | `4100`       | First port the preview script tries                                           | `4100`                  |
| `PREVIEW_HOST`                   | Optional    | `localhost`  | Host used to build the preview URL                                            | `localhost`             |
| `PREVIEW_URL`                    | Optional    | unset        | Public preview URL                                                            | `http://localhost:4100` |
| `PREVIEW_SLUG`                   | Optional    | `local`      | Preview image tag                                                             | `feature-x`             |
| `PREVIEW_BRANCH`                 | Optional    | `unknown`    | Preview label                                                                 | `feature-x`             |
| `PREVIEW_COMMIT`                 | Optional    | `unknown`    | Preview label                                                                 | `abc1234`               |
| `PREVIEW_MOCK_WALLET`            | Optional    | `false`      | Mock wallet in previews                                                       | `false`                 |
| `PREVIEW_ORACLE_CONTRACT_ID`     | Optional    | unset        | Preview contract ID                                                           | `C...`                  |
| `PREVIEW_PROVENANCE_CONTRACT_ID` | Optional    | unset        | Preview contract ID                                                           | `C...`                  |
| `PREVIEW_REGISTRY_CONTRACT_ID`   | Optional    | unset        | Preview contract ID                                                           | `C...`                  |
| `STAGING_DB_PASSWORD`            | Conditional | unset        | Staging database password. The Compose fallback is a placeholder: override it | Secret: none shown      |
| `STAGING_REDIS_PASSWORD`         | Conditional | unset        | Staging cache password; override the fallback                                 | Secret: none shown      |
| `STAGING_GRAFANA_USER`           | Optional    | `admin`      | Grafana admin user                                                            | `admin`                 |
| `STAGING_GRAFANA_PASSWORD`       | Conditional | unset        | Grafana admin password; override the fallback                                 | Secret: none shown      |
| `DATABASE_URL`                   | Conditional | unset        | PostgreSQL URL for the staging stack and `reset-db.sh`                        | Secret: none shown      |
| `REDIS_URL`                      | Optional    | unset        | Set by the staging Compose file                                               | Secret: none shown      |

## Contract deployment and operator tools

`STELLAR_NETWORK` is **required** for deployment and also accepts `local`.

| Key                      | Required    | Default                 | Purpose                                                 | Safe example            |
| ------------------------ | ----------- | ----------------------- | ------------------------------------------------------- | ----------------------- |
| `STELLAR_ACCOUNT`        | Required    | unset                   | Deployer public key (`deploy.sh`)                       | `G...`                  |
| `ORACLE_CONTRACT_ID`     | Conditional | unset                   | Required to deploy Provenance                           | `C...`                  |
| `REGISTRY_CONTRACT_ID`   | Conditional | unset                   | Required to deploy Oracle                               | `C...`                  |
| `PROVENANCE_CONTRACT_ID` | Conditional | unset                   | Required to deploy Registry or Oracle                   | `C...`                  |
| `STELLAR_SECRET_KEY`     | Optional    | unset                   | Deployer secret key, if not already in `stellar config` | Secret: none shown      |
| `STELLAR_SOURCE`         | Optional    | `deployer`              | Stellar CLI identity for `verify-deployment.sh`         | `deployer`              |
| `SV_API_URL`             | Optional    | `http://localhost:3000` | API for `api-token.mjs`                                 | `http://localhost:3000` |
| `SV_ADMIN_TOKEN`         | Conditional | unset                   | Admin token for `api-token.mjs`                         | Secret: none shown      |
| `SV_BOOTSTRAP_SECRET`    | Conditional | unset                   | Matches `API_TOKEN_BOOTSTRAP_SECRET` for `bootstrap`    | Secret: none shown      |

## Script-specific variables

These only affect the named tool and are documented in its header: `scripts/ops/provider-outage-drill.sh`, `scripts/ops/restore-test.sh`, `scripts/ops/verify-rollback-checkpoints.sh`, `scripts/ops/config-audit.sh`, `scripts/deploy/blue-green-deploy.sh`, `scripts/reset-staging.sh` and `load-tests/`. Treat `RESTORE_TEST_ISOLATED_PASS` and `RESTORE_TEST_WEBHOOK_URL` as secrets. CI and test-runner variables (`CI`, `ANALYZE`, `BENCH*`, `E2E_BASE_URL`, `PLAYWRIGHT_*`, `BROWSERSTACK_*`, `BUNDLE_BUDGET_MODE`, `VERCEL_ENV`) are not deployment configuration.

## Keeping this current

Startup rules for these keys are described in [startup validation](./startup-validation.md).

`node --test scripts/__tests__/environment-reference.test.mjs` fails when backend, frontend or Compose code reads a key that is not listed here, or when a secret key is given an example value.
