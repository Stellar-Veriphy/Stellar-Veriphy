import { SecurityService } from "./security/service.js";
import { config, externalApiPolicy } from "./config.js";
import type { QueueName } from "./db/collections.js";
import { ensureIndexes } from "./db/indexes.js";
import { connectMongo } from "./db/mongo.js";
import { CachedVerificationReads, VerificationRepository, createPublicVerificationCaches } from "./db/verifications.js";
import { SoftDeleteRepository } from "./db/soft-delete.js";
import { buildDependencyChecks } from "./health/checks.js";
import { HealthMonitor } from "./health/monitor.js";
import { buildJobHandlers } from "./jobs/handlers.js";
import { QueueMonitor } from "./jobs/monitor.js";
import { JobQueue } from "./jobs/queue.js";
import { Worker } from "./jobs/worker.js";
import { ExternalApiClient } from "./lib/http.js";
import { logger } from "./lib/logger.js";
import { RateLimiter } from "./lib/rate-limiter.js";
import { ProviderDegradationTracker } from "./lib/degraded.js";
import { RetentionCleaner } from "./maintenance/cleanup.js";
import { createOrphanMediaCleaner } from "./maintenance/orphans.js";
import { MaintenanceMode } from "./maintenance/mode.js";
import { CleanupScheduler } from "./maintenance/scheduler.js";
import { createHttpServer } from "./server.js";
import { WebhookService } from "./webhooks/service.js";

const SHUTDOWN_TIMEOUT_MS = 30_000;

async function main(): Promise<void> {
  const log = logger.child({ instance: config.instanceId });

  const { client, db } = await connectMongo(log.child({ component: "mongodb" }));
  await ensureIndexes(db, log.child({ component: "indexes" }));

  const health = new HealthMonitor(buildDependencyChecks(db), config.health, log.child({ component: "health" }));
  health.start();

  const maintenance = new MaintenanceMode(db, config.maintenance, log.child({ component: "maintenance" }));
  await maintenance.start();

  const queue = new JobQueue(db, config.jobs, log.child({ component: "queue" }));
  const webhooks = new WebhookService(
    db,
    queue,
    new ExternalApiClient("webhook", externalApiPolicy("webhook"), log.child({ component: "webhook-http" }), "notification"),
    config.webhooks,
    log.child({ component: "webhooks" }),
  );
  if (!webhooks.enabled) log.info("outbound webhooks disabled (WEBHOOK_ENDPOINTS is empty)");

  const workers = Object.entries(buildJobHandlers({ webhooks }))
    .filter(([, handlers]) => handlers && Object.keys(handlers).length > 0)
    .map(
      ([name, handlers]) =>
        new Worker(
          queue,
          name as QueueName,
          handlers!,
          config.jobs,
          config.instanceId,
          log.child({ component: "worker", queue: name }),
          () => maintenance.jobsPaused(),
        ),
    );
  workers.forEach((w) => w.start());

  const queueMonitor = new QueueMonitor(queue, config.jobs, log.child({ component: "queue-monitor" }), webhooks);
  queueMonitor.start();

  const orphans = createOrphanMediaCleaner(db, log.child({ component: "orphan-media" }));
  const cleaner = new RetentionCleaner(db, config.retention, log.child({ component: "retention" }), orphans);
  const cleanup = new CleanupScheduler(
    cleaner,
    db,
    config.retention.intervalMinutes * 60_000,
    config.instanceId,
    log.child({ component: "retention" }),
  );
  if (config.retention.enabled) cleanup.start();
  else log.warn("retention cleanup disabled (RETENTION_CLEANUP_ENABLED=false)");

  const verificationRepository = new VerificationRepository(db);
  const verifications = new CachedVerificationReads(
    verificationRepository,
    createPublicVerificationCaches(config.cache, log.child({ component: "cache" })),
  );

  const softDelete = new SoftDeleteRepository(db, log.child({ component: "soft-delete" }));

  const degradation = new ProviderDegradationTracker(
    health,
    log.child({ component: "degradation" }),
  );
  degradation.start();

  const server = createHttpServer({
    health,
    queue,
    cleanup,
    verifications,
    security: new SecurityService(db),
    maintenance,
    webhooks,
    rateLimiter: new RateLimiter(db),
    softDelete,
    degradation,
    log: log.child({ component: "http" }),
  });
  server.listen(config.port, () => log.info("backend listening", { port: config.port }));

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("shutting down", { signal });
    setTimeout(() => {
      log.error("graceful shutdown timed out; exiting");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();

    server.close();
    cleanup.stop();
    queueMonitor.stop();
    health.stop();
    degradation.stop();
    maintenance.stop();
    await Promise.all(workers.map((w) => w.stop()));
    await client.close();
    log.info("shutdown complete");
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  logger.error("fatal startup error", { err });
  process.exit(1);
});
import { assertProviderConfiguration, validateProviderConfiguration } from "./provider-config.js";
import { hostname } from "node:os";

function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

function str(name: string, fallback: string): string {
  return env(name) ?? fallback;
}

function int(name: string, fallback: number): number {
  const raw = env(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid ${name}: expected a non-negative integer`);
  }
  return value;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = env(name);
  if (raw === undefined) return fallback;
  if (!["1", "true", "yes", "on", "0", "false", "no", "off"].includes(raw.toLowerCase())) throw new Error(`Invalid ${name}: expected a boolean`);
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

function list(name: string, fallback: string[]): string[] {
  const raw = env(name);
  if (raw === undefined) return fallback;
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

const NETWORK_PASSPHRASES: Record<string, string> = {
  testnet: "Test SDF Network ; September 2015",
  mainnet: "Public Global Stellar Network ; September 2015",
  futurenet: "Test SDF Future Network ; October 2022",
};

const network = str("STELLAR_NETWORK", "testnet");

export const config = {
  trafficEnvironment: str("PROVIDER_TRAFFIC_ENVIRONMENT", network === "mainnet" ? "production" : "test"),
  port: int("PORT", 4000),
  instanceId: `${hostname()}:${process.pid}`,
  adminToken: env("ADMIN_TOKEN"),
  rateLimits: {
    /** Comma-separated bearer tokens for approved integrations; these affect throttling, not authorization. */
    trustedTokens: [...new Set(list("RATE_LIMIT_TRUSTED_TOKENS", []))],
    windowMs: int("RATE_LIMIT_WINDOW_MS", 60_000),
    publicRead: {
      anonymous: int("RATE_LIMIT_PUBLIC_READ_ANONYMOUS", 120),
      authenticated: int("RATE_LIMIT_PUBLIC_READ_AUTHENTICATED", 300),
      trusted: int("RATE_LIMIT_PUBLIC_READ_TRUSTED", 1_200),
    },
  },

  abuseDetection: {
    enabled: bool("ABUSE_DETECTION_ENABLED", true),
    /** Sliding detection bucket window for repeated public lookups. */
    windowMs: int("ABUSE_DETECTION_WINDOW_MS", 60_000),
    /** Distinct verification/certificate IDs looked up in one window before flagging scraping. */
    distinctTargetsThreshold: int("ABUSE_DETECTION_DISTINCT_TARGETS_THRESHOLD", 40),
    /** Repeated lookups of the same record in one window before flagging automated polling. */
    repeatTargetThreshold: int("ABUSE_DETECTION_REPEAT_TARGET_THRESHOLD", 60),
    /** Total public lookup requests in one window before flagging high volume. */
    windowRequestThreshold: int("ABUSE_DETECTION_WINDOW_REQUESTS_THRESHOLD", 100),
    /** Temporary throttle applied after a detection signal; 0 disables throttling and keeps alerting only. */
    throttleMs: int("ABUSE_DETECTION_THROTTLE_MS", 300_000),
    /** Minimum gap between alert logs/metrics for the same identity and pattern. */
    alertCooldownMs: int("ABUSE_DETECTION_ALERT_COOLDOWN_MS", 60_000),
    /** Upper bound on tracked hashed identities to keep memory bounded under address rotation. */
    maxTrackedIdentities: int("ABUSE_DETECTION_MAX_TRACKED_IDENTITIES", 10_000),
  },

  mongo: {
    uri: str("MONGODB_URI", "mongodb://localhost:27017"),
    dbName: str("MONGODB_DB", "stellarveriphy"),
    maxPoolSize: int("MONGODB_MAX_POOL_SIZE", 100),
    slowQueryMs: int("MONGODB_SLOW_QUERY_MS", 200),
  },

  stellar: {
    network,
    passphrase: env("STELLAR_NETWORK_PASSPHRASE") ?? NETWORK_PASSPHRASES[network] ?? "",
    horizonUrl: str("STELLAR_HORIZON_URL", "https://horizon-testnet.stellar.org"),
    sorobanRpcUrl: str("STELLAR_SOROBAN_RPC_URL", "https://soroban-testnet.stellar.org"),
    maxLedgerAgeSeconds: int("STELLAR_MAX_LEDGER_AGE_SECONDS", 60),
  },

  integrations: {
    ipfsApiUrl: env("IPFS_API_URL"),
    kmsHealthUrl: env("KMS_HEALTH_URL"),
    oracleHealthUrl: env("ORACLE_HEALTH_URL"),
  },

  /** Defaults for third-party HTTP calls (#788); see externalApiPolicy() for per-service overrides. */
  externalApi: {
    timeoutMs: int("EXTERNAL_API_TIMEOUT_MS", 10_000),
    retries: int("EXTERNAL_API_RETRIES", 2),
    retryBaseDelayMs: int("EXTERNAL_API_RETRY_BASE_DELAY_MS", 250),
    retryMaxDelayMs: int("EXTERNAL_API_RETRY_MAX_DELAY_MS", 5_000),
    totalTimeoutMs: int("EXTERNAL_API_TOTAL_TIMEOUT_MS", 30_000),
  },

  health: {
    intervalMs: int("HEALTH_CHECK_INTERVAL_MS", 30_000),
    timeoutMs: int("HEALTH_CHECK_TIMEOUT_MS", 5_000),
    retries: int("HEALTH_CHECK_RETRIES", 2),
    criticalDependencies: list("HEALTH_CRITICAL_DEPENDENCIES", ["mongodb"]),
  },

  jobs: {
    concurrency: int("JOB_CONCURRENCY", 4),
    pollIntervalMs: int("JOB_POLL_INTERVAL_MS", 1_000),
    heartbeatMs: int("JOB_HEARTBEAT_MS", 10_000),
    stallTimeoutMs: int("JOB_STALL_TIMEOUT_MS", 60_000),
    jobTimeoutMs: int("JOB_TIMEOUT_MS", 300_000),
    defaultMaxAttempts: int("JOB_MAX_ATTEMPTS", 5),
    retryBaseDelayMs: int("JOB_RETRY_BASE_DELAY_MS", 5_000),
    retryMaxDelayMs: int("JOB_RETRY_MAX_DELAY_MS", 600_000),
    retryLoopThreshold: int("JOB_RETRY_LOOP_THRESHOLD", 3),
    monitorIntervalMs: int("JOB_MONITOR_INTERVAL_MS", 15_000),
  },

  cache: {
    maxEntries: int("PUBLIC_CACHE_MAX_ENTRIES", 10_000),
    /** Terminal verification status and certificate lookups never change, so they can live longer. */
    statusTtlMs: int("PUBLIC_CACHE_STATUS_TTL_MS", 300_000),
    /** "Latest verification for this content" can change when the content is re-verified. */
    contentHashTtlMs: int("PUBLIC_CACHE_CONTENT_HASH_TTL_MS", 30_000),
    negativeTtlMs: int("PUBLIC_CACHE_NEGATIVE_TTL_MS", 5_000),
  },
  http: {
    slowRequestMs: int("HTTP_SLOW_REQUEST_MS", 1_000),
    requestTimeoutMs: int("HTTP_REQUEST_TIMEOUT_MS", 30_000),
    /** Maximum JSON request body size in bytes (default 64 KiB). */
    maxBodyBytes: int("MAX_BODY_BYTES", 64 * 1024),
    /** Maximum upload size in bytes (default 25 MiB). */
    maxUploadBytes: int("MAX_UPLOAD_BYTES", 25 * 1024 * 1024),
    /** Maximum serialized response payload size in bytes (default 1 MiB). */
    maxResponseBytes: int("MAX_RESPONSE_BYTES", 1024 * 1024),
  },

  risk: {
    windowMs: Math.max(1, int("RISK_WINDOW_MS", 3600000)),
    minimumFailures: Math.max(1, int("RISK_MINIMUM_FAILURES", 3)),
    pointsPerFailure: Math.max(1, int("RISK_POINTS_PER_FAILURE", 10)),
    reviewScore: Math.max(1, int("RISK_REVIEW_SCORE", 50)),
  },
  downloadTtlSeconds: Math.min(900, Math.max(1, int("EVIDENCE_DOWNLOAD_TTL_SECONDS", 300))),

  webhooks: {
    /** Comma-separated receiver URLs; every published event is delivered to each. */
    endpoints: list("WEBHOOK_ENDPOINTS", []),
    /** Active and previous HMAC keys; both signatures are sent during secret rotation. */
    signingSecrets: [
      ...new Set(
        [env("WEBHOOK_SIGNING_SECRET"), env("WEBHOOK_SIGNING_SECRET_PREVIOUS")].filter(
          (secret): secret is string => Boolean(secret),
        ),
      ),
    ],
    maxAttempts: int("WEBHOOK_MAX_ATTEMPTS", 8),
  },

  maintenance: {
    /** Forces maintenance on regardless of the stored flag (break-glass; needs a restart to change). */
    forceEnabled: bool("MAINTENANCE_MODE", false),
    defaultMessage: str(
      "MAINTENANCE_MESSAGE",
      "StellarVeriphy is undergoing scheduled maintenance. Existing verifications can still be viewed; new submissions are paused.",
    ),
    refreshMs: int("MAINTENANCE_REFRESH_MS", 5_000),
    retryAfterSeconds: int("MAINTENANCE_RETRY_AFTER_SECONDS", 300),
  },

  retention: {
    enabled: bool("RETENTION_CLEANUP_ENABLED", true),
    intervalMinutes: int("RETENTION_INTERVAL_MINUTES", 60),
    batchSize: int("RETENTION_BATCH_SIZE", 500),
    maxBatchesPerRun: int("RETENTION_MAX_BATCHES_PER_RUN", 20),
    idleSessionHours: int("RETENTION_IDLE_SESSION_HOURS", 24),
    completedSessionDays: int("RETENTION_COMPLETED_SESSION_DAYS", 7),
    archiveDays: int("RETENTION_ARCHIVE_DAYS", 90),
    succeededJobDays: int("RETENTION_SUCCEEDED_JOB_DAYS", 7),
    deadJobDays: int("RETENTION_DEAD_JOB_DAYS", 30),
  },

  /** Evidence checksum scanner. Re-hashes stored objects and reports mismatches. */
  checksumScanner: {
    enabled: bool("CHECKSUM_SCANNER_ENABLED", true),
    /** How often to run a full scan (default: every 6 hours). */
    intervalMinutes: int("CHECKSUM_SCANNER_INTERVAL_MINUTES", 360),
    /** Records processed per batch within a single scan run. */
    batchSize: int("CHECKSUM_SCANNER_BATCH_SIZE", 50),
    /** Maximum affected job IDs to include in a single alert payload. */
    maxAlertIds: int("CHECKSUM_SCANNER_MAX_ALERT_IDS", 100),
  },

  /** Orphaned media cleanup (#782). Runs as a retention task when MEDIA_STORAGE_DIR is set. */
  orphanMedia: {
    enabled: bool("ORPHAN_MEDIA_CLEANUP_ENABLED", true),
    storageDir: env("MEDIA_STORAGE_DIR"),
    /** Files newer than this are never deleted: their record may not be written yet. */
    minAgeHours: int("ORPHAN_MEDIA_MIN_AGE_HOURS", 48),
    /** Abort without deleting if more than this share of scanned files look orphaned. */
    maxDeletePercent: int("ORPHAN_MEDIA_MAX_DELETE_PERCENT", 25),
  },

  /**
   * Capacity forecast dashboard (#980). Projects storage, queue, and API capacity from
   * observed usage trends. Forecast assumptions are surfaced in the dashboard; the
   * thresholds below drive advance warnings before a resource is exhausted.
   */
  capacityForecast: {
    enabled: bool("CAPACITY_FORECAST_ENABLED", true),
    /** How many days ahead the linear trend is projected (default 30). */
    horizonDays: int("CAPACITY_FORECAST_HORIZON_DAYS", 30),
    /** How many days of historical samples feed the trend (default 14). */
    sampleWindowDays: int("CAPACITY_FORECAST_SAMPLE_WINDOW_DAYS", 14),
    /** Minimum number of samples required before a forecast is emitted (default 3). */
    minSamples: int("CAPACITY_FORECAST_MIN_SAMPLES", 3),
    /** Warning threshold as a percentage of total capacity (default 80). */
    warningPercent: int("CAPACITY_FORECAST_WARNING_PERCENT", 80),
    /** Critical threshold as a percentage of total capacity (default 90). */
    criticalPercent: int("CAPACITY_FORECAST_CRITICAL_PERCENT", 90),
    storage: {
      /** Total storage capacity in bytes; 0 disables storage forecasting (default 0). */
      capacityBytes: int("CAPACITY_FORECAST_STORAGE_CAPACITY_BYTES", 0),
      /** Warning threshold percentage for storage (defaults to warningPercent). */
      warningPercent: int("CAPACITY_FORECAST_STORAGE_WARNING_PERCENT", 80),
      /** Critical threshold percentage for storage (defaults to criticalPercent). */
      criticalPercent: int("CAPACITY_FORECAST_STORAGE_CRITICAL_PERCENT", 90),
    },
    queue: {
      /** Maximum acceptable pending jobs; 0 disables queue forecasting (default 0). */
      capacity: int("CAPACITY_FORECAST_QUEUE_CAPACITY", 0),
      /** Warning threshold percentage for the job queue (default 80). */
      warningPercent: int("CAPACITY_FORECAST_QUEUE_WARNING_PERCENT", 80),
      /** Critical threshold percentage for the job queue (default 90). */
      criticalPercent: int("CAPACITY_FORECAST_QUEUE_CRITICAL_PERCENT", 90),
    },
    api: {
      /** Maximum requests per minute the deployment is sized for; 0 disables API forecasting (default 0). */
      capacityRpm: int("CAPACITY_FORECAST_API_CAPACITY_RPM", 0),
      /** Warning threshold percentage for API throughput (default 80). */
      warningPercent: int("CAPACITY_FORECAST_API_WARNING_PERCENT", 80),
      /** Critical threshold percentage for API throughput (default 90). */
      criticalPercent: int("CAPACITY_FORECAST_API_CRITICAL_PERCENT", 90),
    },
  },
};

if (config.mongo.maxPoolSize < 1) {
  throw new Error("Invalid MONGODB_MAX_POOL_SIZE: expected a positive integer");
}
if (config.webhooks.endpoints.length > 0 && config.webhooks.signingSecrets.length === 0) {
  throw new Error("WEBHOOK_SIGNING_SECRET is required when WEBHOOK_ENDPOINTS is configured");
}
if (config.webhooks.maxAttempts < 1 || config.webhooks.maxAttempts > 20) {
  throw new Error("Invalid WEBHOOK_MAX_ATTEMPTS: expected an integer from 1 to 20");
}
if (config.rateLimits.trustedTokens.some((token) => token.length < 32)) {
  throw new Error("Invalid RATE_LIMIT_TRUSTED_TOKENS: every token must contain at least 32 characters");
}
if (config.rateLimits.windowMs < 1_000) {
  throw new Error("Invalid RATE_LIMIT_WINDOW_MS: expected an integer of at least 1000");
}
for (const [tier, limit] of Object.entries(config.rateLimits.publicRead)) {
  if (limit < 1) {
    throw new Error(`Invalid RATE_LIMIT_PUBLIC_READ_${tier.toUpperCase()}: expected a positive integer`);
  }
}
if (config.abuseDetection.windowMs < 1_000) {
  throw new Error("Invalid ABUSE_DETECTION_WINDOW_MS: expected an integer of at least 1000");
}
for (const [setting, value] of Object.entries({
  ABUSE_DETECTION_DISTINCT_TARGETS_THRESHOLD: config.abuseDetection.distinctTargetsThreshold,
  ABUSE_DETECTION_REPEAT_TARGET_THRESHOLD: config.abuseDetection.repeatTargetThreshold,
  ABUSE_DETECTION_WINDOW_REQUESTS_THRESHOLD: config.abuseDetection.windowRequestThreshold,
  ABUSE_DETECTION_MAX_TRACKED_IDENTITIES: config.abuseDetection.maxTrackedIdentities,
})) {
  if (value < 1) throw new Error(`Invalid ${setting}: expected a positive integer`);
}
if (config.abuseDetection.throttleMs < 0) {
  throw new Error("Invalid ABUSE_DETECTION_THROTTLE_MS: expected a non-negative integer");
}
if (config.abuseDetection.alertCooldownMs < 0) {
  throw new Error("Invalid ABUSE_DETECTION_ALERT_COOLDOWN_MS: expected a non-negative integer");
}
for (const [setting, value] of Object.entries({
  MAX_BODY_BYTES: config.http.maxBodyBytes,
  MAX_UPLOAD_BYTES: config.http.maxUploadBytes,
  MAX_RESPONSE_BYTES: config.http.maxResponseBytes,
})) {
  if (value < 1) throw new Error(`Invalid ${setting}: expected a positive integer`);
}
if (config.http.maxBodyBytes > config.http.maxUploadBytes) {
  throw new Error("Invalid MAX_BODY_BYTES: must be less than or equal to MAX_UPLOAD_BYTES");
}
if (config.capacityForecast.horizonDays < 1) {
  throw new Error("Invalid CAPACITY_FORECAST_HORIZON_DAYS: expected a positive integer");
}
if (config.capacityForecast.sampleWindowDays < 1) {
  throw new Error("Invalid CAPACITY_FORECAST_SAMPLE_WINDOW_DAYS: expected a positive integer");
}
if (config.capacityForecast.minSamples < 2) {
  throw new Error("Invalid CAPACITY_FORECAST_MIN_SAMPLES: expected an integer of at least 2");
}
for (const [scope, thresholds] of Object.entries({
  default: config.capacityForecast,
  storage: config.capacityForecast.storage,
  queue: config.capacityForecast.queue,
  api: config.capacityForecast.api,
})) {
  if (thresholds.warningPercent < 1 || thresholds.warningPercent > 100) {
    throw new Error(`Invalid capacity forecast warning threshold for ${scope}: expected an integer from 1 to 100`);
  }
  if (thresholds.criticalPercent < 1 || thresholds.criticalPercent > 100) {
    throw new Error(`Invalid capacity forecast critical threshold for ${scope}: expected an integer from 1 to 100`);
  }
  if (thresholds.criticalPercent < thresholds.warningPercent) {
    throw new Error(`Invalid capacity forecast thresholds for ${scope}: critical must be greater than or equal to warning`);
  }
}

export type Config = typeof config;

/**
 * Effective timeout/retry policy for one external service. Each default in `config.externalApi`
 * can be overridden per service, e.g. EXTERNAL_API_HORIZON_TIMEOUT_MS or EXTERNAL_API_WEBHOOK_RETRIES.
 * The service name is upper-cased: horizon, soroban_rpc, ipfs, kms, tee_oracle, webhook.
 */
function readExternalApiPolicy(service: string) {
  const prefix = `EXTERNAL_API_${service.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  const d = config.externalApi;
  return {
    timeoutMs: int(`${prefix}_TIMEOUT_MS`, d.timeoutMs),
    retries: int(`${prefix}_RETRIES`, d.retries),
    retryBaseDelayMs: int(`${prefix}_RETRY_BASE_DELAY_MS`, d.retryBaseDelayMs),
    retryMaxDelayMs: int(`${prefix}_RETRY_MAX_DELAY_MS`, d.retryMaxDelayMs),
    totalTimeoutMs: int(`${prefix}_TOTAL_TIMEOUT_MS`, d.totalTimeoutMs),
  };
}

// Read once. Existing clients and new clients use the same validated startup snapshot.
assertProviderConfiguration(config);
const policies = new Map(["horizon", "soroban_rpc", "ipfs", "kms", "tee_oracle", "webhook"].map((service) => {
  const policy = readExternalApiPolicy(service);
  const issues = validateProviderConfiguration({ ...config, externalApi: policy });
  if (issues.length) throw new Error("Invalid provider policy: " + issues.map(({ setting, code }) => setting.replace("EXTERNAL_API_", `EXTERNAL_API_${service.toUpperCase()}_`) + ` (${code})`).join(", "));
  return [service, Object.freeze(policy)] as const;
}));
export function externalApiPolicy(service: string) {
  const policy = policies.get(service);
  if (!policy) throw new Error("Unknown external provider");
  return policy;
}
function freezeConfiguration(value: object): void {
  for (const child of Object.values(value)) if (child && typeof child === "object") freezeConfiguration(child);
  Object.freeze(value);
}
freezeConfiguration(config);
