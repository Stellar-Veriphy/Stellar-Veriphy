# Log retention and access

How operational logs are kept, who may read them, how access is reviewed, and what must never be written to them.

This is a policy for operators. **The application does not enforce retention or access control on logs.** Services write to stdout/stderr, so both must be configured in the platform that collects the output (Docker logging driver, log aggregator, hosting provider). Application database records are covered separately in [data retention](../operations/data-retention.md).

## What produces logs

| Source                                                 | Format                                 | Notes                                                     |
| ------------------------------------------------------ | -------------------------------------- | --------------------------------------------------------- |
| Backend (`backend/src/lib/logger.ts`)                  | JSON lines, level set by `LOG_LEVEL`   | Redacts values by field name                              |
| Frontend server (`frontend/lib/logger.ts`, API routes) | Console output                         | No automatic redaction                                    |
| Error reports (`frontend/app/api/errors`)              | Caller-supplied content plus client IP | Treat as Sensitive                                        |
| Container startup (`docker/entrypoint.sh`)             | Plain text `[startup]` lines           | Prints network and RPC URL                                |
| CI and deployment workflows                            | GitHub Actions logs and artifacts      | Retention set in repository settings and `retention-days` |

## Retention

Keep logs no longer than the purpose requires. These are maximums unless an incident or legal hold applies.

| Environment       | Application logs                            | Security and admin-action logs | Notes                                         |
| ----------------- | ------------------------------------------- | ------------------------------ | --------------------------------------------- |
| Local development | Not retained beyond the developer's machine | Not applicable                 | Use synthetic data only                       |
| Preview           | 7 days, and delete with the preview         | 7 days                         | No real user data                             |
| Staging           | 14 days                                     | 30 days                        | No production data copies                     |
| Production        | 30 days searchable                          | 1 year                         | Archive beyond 30 days only for security logs |

- Expiry must be automatic (rotation or a lifecycle rule), not a manual task. Docker's default `json-file` driver does not rotate: set `max-size` and `max-file`, or ship to a store with a lifecycle rule.
- **Legal or incident hold:** the incident commander or a named owner records what is held, why, and a review date. Held copies are access-restricted and deleted when the hold ends.
- Backups and exports of logs expire on the same schedule as the originals.

## Access

- Grant access by role, to named individual accounts, with multi-factor authentication. No shared accounts.
- Access is least privilege and read-only. Nobody may edit or selectively delete log entries.

| Environment                                | Who may read                               | How access is granted                           |
| ------------------------------------------ | ------------------------------------------ | ----------------------------------------------- |
| Preview and staging                        | Contributors working on the service        | Maintainer approval                             |
| Production application logs                | On-call operators and service maintainers  | Request with a reason, approved by a maintainer |
| Production security logs and error reports | Security owners and the incident commander | Time-limited, approved by a second person       |

Copying production logs into issues, pull requests, chat or AI tools is not allowed without first removing everything listed under [Fields that must not be logged](#fields-that-must-not-be-logged).

## Review

| When                        | What to check                                                     |
| --------------------------- | ----------------------------------------------------------------- |
| Quarterly                   | Who has access; remove anyone who no longer needs it              |
| Quarterly                   | Retention rules are active and old data has actually expired      |
| On role change or departure | Revoke access the same day                                        |
| After an incident           | Who accessed the logs, and whether anything sensitive was written |
| When adding a log field     | Reviewer confirms it is not in the list below                     |

Record each periodic review with the date, reviewer and changes made.

## Fields that must not be logged

| Category           | Examples                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Credentials        | Passwords, `Authorization` headers, `ADMIN_TOKEN`, `RATE_LIMIT_TRUSTED_TOKENS`, API and session tokens, cookies                    |
| Keys and secrets   | Stellar secret keys (`S...`), seed phrases, private keys, `WEBHOOK_SIGNING_SECRET`, KMS key material, `API_TOKEN_BOOTSTRAP_SECRET` |
| Connection strings | `MONGODB_URI`, `DATABASE_URL`, `REDIS_URL`, error tracking DSNs, any URL with a username, password or token                        |
| Bearer links       | Evidence download URLs (the token is part of the path), webhook URLs with tokens                                                   |
| Personal data      | Names, email addresses, phone numbers, government identifiers, full client IP addresses                                            |
| Content            | Uploaded files, manifests, evidence, request and response bodies, private provenance records                                       |
| Fingerprints       | Content and evidence hashes, storage references and file paths                                                                     |

See [data classification](../security/data-classification.md) for the categories behind this list.

### What redaction does and does not cover

The backend logger replaces values whose **field name** looks sensitive (password, token, secret, authorization, cookie, credential, private key, API key, session ID), including nested fields. It does not inspect:

- the log message itself, or `message` and `stack` of errors;
- values under neutral field names, such as `url`, `value` or `body`;
- anything logged outside the backend logger.

Do not rely on it. Pass identifiers such as `jobId` or `requestId`, and use `safeUrl()` (`backend/src/lib/url.ts`) for URLs. `safeUrl()` removes credentials and the query string but keeps the path.

## If something sensitive was logged

1. Treat an exposed secret as compromised and [rotate it](../security/key-compromise-response.md).
2. Restrict access to the affected logs, then purge the entries from the log store and its backups.
3. Report it as described in [`SECURITY.md`](../../SECURITY.md) and fix the source of the log line.
