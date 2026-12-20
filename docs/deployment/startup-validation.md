# Startup validation

Both deployable processes check their configuration before serving traffic and stop if a required setting is missing or a value cannot work. Messages name the setting and the rule. They never include the value.

Every key is described in the [environment configuration reference](./environment-reference.md).

## Backend

All problems are collected and reported together, then the process exits with a non-zero code.

```
Invalid configuration:
- Invalid PORT: expected a non-negative integer
- Invalid MONGODB_URI: expected a mongodb:// or mongodb+srv:// connection string
```

Check an environment without starting the server or connecting to anything:

```bash
pnpm --filter backend config:check
```

Rejected:

- numbers that are not non-negative integers, and unrecognised boolean values;
- intervals, timeouts and limits that must be positive, and `JOB_STALL_TIMEOUT_MS` not above `JOB_HEARTBEAT_MS`;
- an unsupported network, a passphrase that does not match it, and malformed or incompatible provider URLs;
- a `MONGODB_URI` that is not a MongoDB connection string, and `WEBHOOK_ENDPOINTS` entries that are not `http(s)` URLs;
- webhook endpoints without a signing secret, and trusted tokens shorter than 32 characters.

Unset keys use their defaults, so a configuration that relies on them keeps working. Validation does not test that MongoDB or a provider is reachable; that is what [health checks](../operations/health-checks.md) do.

## Container (frontend)

`docker/entrypoint.sh` logs what it found and stops at the first fatal problem with a `FATAL:` and a `Remediation:` line. The conditions are listed under [startup diagnostics](../../DOCKER.md#startup-diagnostics).

Missing contract IDs and a missing RPC URL are warnings, because the app can start without them. Only the scheme and host of an RPC URL are logged.
