/** Pure startup validation: diagnostics contain setting names, never setting values. */
export interface ProviderConfiguration {
  stellar: { network: string; passphrase: string | undefined; horizonUrl: string; sorobanRpcUrl: string };
  integrations: { ipfsApiUrl?: string | undefined; kmsHealthUrl?: string | undefined; oracleHealthUrl?: string | undefined };
  health: { criticalDependencies: string[]; timeoutMs: number; intervalMs: number };
  externalApi: { timeoutMs: number; totalTimeoutMs: number; retries: number; retryBaseDelayMs: number; retryMaxDelayMs: number };
  trafficEnvironment: string;
}
export interface ConfigurationIssue { setting: string; code: "MISSING" | "INVALID" | "INCOMPATIBLE" }
export function validateProviderConfiguration(config: ProviderConfiguration): ConfigurationIssue[] {
  const issues: ConfigurationIssue[] = [];
  const add = (setting: string, code: ConfigurationIssue["code"]) => issues.push({ setting, code });
  const network = config.stellar.network;
  if (!["mainnet", "testnet", "futurenet"].includes(network)) add("STELLAR_NETWORK", "INVALID");
  const passphrases: Record<string, string> = { mainnet: "Public Global Stellar Network ; September 2015", testnet: "Test SDF Network ; September 2015", futurenet: "Test SDF Future Network ; October 2022" };
  if (!config.stellar.passphrase) add("STELLAR_NETWORK_PASSPHRASE", "MISSING");
  else if (passphrases[network] && config.stellar.passphrase !== passphrases[network]) add("STELLAR_NETWORK_PASSPHRASE", "INCOMPATIBLE");
  if (!["test", "production"].includes(config.trafficEnvironment)) add("PROVIDER_TRAFFIC_ENVIRONMENT", "INVALID");
  const urls: Array<[string, string | undefined, string]> = [
    ["STELLAR_HORIZON_URL", config.stellar.horizonUrl, "stellar_horizon"],
    ["STELLAR_SOROBAN_RPC_URL", config.stellar.sorobanRpcUrl, "soroban_rpc"],
    ["IPFS_API_URL", config.integrations.ipfsApiUrl, "ipfs"],
    ["KMS_HEALTH_URL", config.integrations.kmsHealthUrl, "kms"],
    ["ORACLE_HEALTH_URL", config.integrations.oracleHealthUrl, "tee_oracle"],
  ];
  for (const [setting, value, dependency] of urls) {
    if (!value) {
      if (setting.startsWith("STELLAR_") || config.health.criticalDependencies.includes(dependency)) add(setting, "MISSING");
      continue;
    }
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) add(setting, "INVALID");
      else if (config.trafficEnvironment === "production" && url.protocol !== "https:") add(setting, "INCOMPATIBLE");
      if (setting.startsWith("STELLAR_") && /testnet|futurenet/.test(url.hostname) && !url.hostname.includes(network)) add(setting, "INCOMPATIBLE");
    } catch { add(setting, "INVALID"); }
  }
  for (const dependency of config.health.criticalDependencies) {
    if (!["mongodb", ...urls.map((entry) => entry[2])].includes(dependency)) add("HEALTH_CRITICAL_DEPENDENCIES", "INVALID");
  }
  for (const [setting, value] of [["EXTERNAL_API_TIMEOUT_MS", config.externalApi.timeoutMs], ["EXTERNAL_API_TOTAL_TIMEOUT_MS", config.externalApi.totalTimeoutMs], ["HEALTH_CHECK_TIMEOUT_MS", config.health.timeoutMs], ["HEALTH_CHECK_INTERVAL_MS", config.health.intervalMs]] as const) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) add(setting, "INVALID");
  }
  if (config.externalApi.totalTimeoutMs < config.externalApi.timeoutMs) add("EXTERNAL_API_TOTAL_TIMEOUT_MS", "INCOMPATIBLE");
  if (!Number.isInteger(config.externalApi.retries) || config.externalApi.retries < 0 || config.externalApi.retries > 5) add("EXTERNAL_API_RETRIES", "INVALID");
  for (const [setting, value] of [["EXTERNAL_API_RETRY_BASE_DELAY_MS", config.externalApi.retryBaseDelayMs], ["EXTERNAL_API_RETRY_MAX_DELAY_MS", config.externalApi.retryMaxDelayMs]] as const) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 2_147_483_647) add(setting, "INVALID");
  }
  if (config.externalApi.retryMaxDelayMs < config.externalApi.retryBaseDelayMs) add("EXTERNAL_API_RETRY_MAX_DELAY_MS", "INCOMPATIBLE");
  return issues;
}
export function assertProviderConfiguration(config: ProviderConfiguration): void {
  const issues = validateProviderConfiguration(config);
  if (issues.length) throw new Error("Provider configuration invalid: " + issues.map(({ setting, code }) => setting + " (" + code + ")").join(", "));
}
import { publicVerification, verificationError } from "./verification-errors.js";
import { pipeline } from "node:stream/promises";
import { maskVerification } from "./security/policy.js";
import type { SecurityService } from "./security/service.js";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ObjectId } from "mongodb";
import { config } from "./config.js";
import type { CachedVerificationReads } from "./db/verifications.js";
import type { SoftDeleteRepository } from "./db/soft-delete.js";
import type { HealthMonitor } from "./health/monitor.js";
import type { ProviderDegradationTracker } from "./lib/degraded.js";
import type { JobQueue } from "./jobs/queue.js";
import type { Logger } from "./lib/logger.js";
import type { RateLimitResult, RateLimiter } from "./lib/rate-limiter.js";
import { AbuseDetector } from "./lib/abuse-detection.js";
import {
  maintenanceRejected,
  registry,
  httpRequestDuration as requestDuration,
  httpRequestTimeouts as requestTimeouts,
  httpSlowRequests as slowResponses,
} from "./lib/metrics.js";
import type { MaintenanceMode } from "./maintenance/mode.js";
import { CleanupAlreadyRunningError, type CleanupScheduler } from "./maintenance/scheduler.js";
import type { WebhookService } from "./webhooks/service.js";

export interface ServerDeps {
  security: SecurityService;
  health: HealthMonitor;
  queue: JobQueue;
  cleanup: CleanupScheduler;
  verifications: CachedVerificationReads;
  maintenance: MaintenanceMode;
  webhooks: WebhookService;
  rateLimiter: RateLimiter;
  softDelete: SoftDeleteRepository;
  degradation: ProviderDegradationTracker;
  log: Logger;
  checksumScanner?: import("./maintenance/checksum-scanner.js").EvidenceChecksumScanner;
  batchValidation?: import("./db/batch-validate.js").BatchValidationRepository;
}

type Params = Record<string, string>;
type Handler = (req: IncomingMessage, res: ServerResponse, params: Params, url: URL) => Promise<void>;

/**
 * Sunset metadata for a deprecated route (RFC 8594).
 *
 * When present, every response from this route will carry:
 *   - `Deprecation: true` header
 *   - `Sunset: <HTTP-date>` header (when `sunsetDate` is set)
 *   - `Link: <successorPath>; rel="successor-version"` header (when `successorPath` is set)
 *   - A `meta.deprecation` envelope in the JSON body
 *
 * See docs/api/versioning.md for the full API sunset process.
 */
export interface DeprecationMeta {
  /** Human-readable description of why the route is deprecated. */
  reason: string;
  /** ISO-8601 date after which the route will stop accepting requests. */
  sunsetDate?: string;
  /** Replacement endpoint path, e.g. "/api/v2/verifications". */
  successorPath?: string;
}

interface Route {
  method: string;
  pattern: RegExp;
  admin?: boolean;
  /** When set, the route is deprecated and responses include sunset headers. */
  deprecation?: DeprecationMeta;
  /** Schema references used to derive the machine-readable API document (#1048). */
  schema?: { request?: string; response?: string };
  handler: Handler;
}

/** Machine-readable description of a registered route, consumed by scripts/generate-api-schema. */
export interface RouteDescriptor {
  method: string;
  path: string;
  admin: boolean;
  deprecated: boolean;
  deprecation: DeprecationMeta | null;
  requestSchema: string | null;
  responseSchema: string | null;
}

/** Derive the public route table from the live route registry (#1048). */
export function describeRoutes(routes: Route[]): RouteDescriptor[] {
  return routes.map((route) => ({
    method: route.method,
    path: route.pattern.source,
    admin: route.admin === true,
    deprecated: Boolean(route.deprecation),
    deprecation: route.deprecation ?? null,
    requestSchema: route.schema?.request ?? null,
    responseSchema: route.schema?.response ?? null,
  }));
}

const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;
const CONTENT_HASH = /^(sha256:)?[a-f0-9]{64}$/i;
const CERT_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** Requests with these methods are served during maintenance; everything else gets 503. */
const MAINTENANCE_SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/**
 * Service-level timeout thresholds (#853). Requests slower than SLOW_REQUEST_MS are counted as
 * slow responses; requests slower than REQUEST_TIMEOUT_MS are additionally counted as timeouts.
 * Both are documented in docs/operations and reviewed alongside the dashboards.
 */
const SLOW_REQUEST_MS = config.http.slowRequestMs;
const REQUEST_TIMEOUT_MS = config.http.requestTimeoutMs;
/** Reindex scopes accepted by POST /api/admin/reindex (#854). */
const REINDEX_SCOPES = new Set(["contentHashes", "verificationIds"]);
const MAX_REINDEX_TARGETS = 500;
const RATE_LIMIT_WINDOW_MS = config.rateLimits.windowMs;

/**
 * Public API contract versions (#1047).
 *
 * Clients negotiate the contract version with the `X-API-Version` header (or a
 * `/api/v<major>` path prefix). When no version is supplied the server falls
 * back to `DEFAULT_API_VERSION` and echoes the negotiated version in the
 * `X-API-Version` response header. Unsupported versions receive a structured
 * `UNSUPPORTED_API_VERSION` error listing the supported versions.
 */
const SUPPORTED_API_VERSIONS = ["1"] as const;
const DEFAULT_API_VERSION = "1";
const API_VERSION_HEADER = "x-api-version";
const REQUEST_ID_HEADER = "x-request-id";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/** Extracts a `/api/v<major>` prefix from a pathname, if present. */
function apiVersionFromPath(pathname: string): { version: string; pathname: string } | undefined {
  const match = /^\/api\/v([0-9]+)(\/.*)?$/.exec(pathname);
  if (!match) return undefined;
  return { version: match[1], pathname: `/api${match[2] ?? ""}` || "/api" };
}

/** Generates or accepts a safe, non-sensitive correlation identifier (#1049). */
function resolveRequestId(req: IncomingMessage): string {
  const header = req.headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(header) ? header[0] : header;
  if (candidate && REQUEST_ID_PATTERN.test(candidate)) return candidate;
  return randomUUID();
}

type RateLimitTier = "anonymous" | "authenticated" | "trusted";
type RateLimitRouteClass = "publicRead" | "publicWrite" | "privateRead" | "privateWrite";

const RATE_LIMITS: Record<RateLimitRouteClass, Record<RateLimitTier, number>> = {
  publicRead: config.rateLimits.publicRead,
  publicWrite: { anonymous: 20, authenticated: 60, trusted: 300 },
  privateRead: { anonymous: 10, authenticated: 120, trusted: 300 },
  privateWrite: { anonymous: 5, authenticated: 60, trusted: 120 },
};

class BadRequestError extends Error {}

/** Raised when a request body exceeds the configured payload limit (#1052). */
class PayloadTooLargeError extends Error {
  constructor(readonly limitBytes: number, readonly receivedBytes: number) {
    super("Payload too large");
  }
}

/** Raised when an Idempotency-Key is reused with a different request body (#1051). */
class IdempotencyKeyReusedError extends Error {}

/** Default TTL for stored idempotency responses (24h). */
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
/** Upper bound on retained idempotency entries to keep memory bounded. */
const IDEMPOTENCY_MAX_ENTRIES = 10_000;

interface IdempotencyRecord {
  bodyHash: string;
  status: number;
  body: string;
  expiresAt: number;
}

/** In-memory idempotency store keyed by route + identity + Idempotency-Key (#1051). */
const idempotencyStore = new Map<string, IdempotencyRecord>();

function pruneIdempotencyStore(now: number): void {
  for (const [key, record] of idempotencyStore) {
    if (record.expiresAt <= now) idempotencyStore.delete(key);
  }
  while (idempotencyStore.size > IDEMPOTENCY_MAX_ENTRIES) {
    const oldest = idempotencyStore.keys().next().value;
    if (oldest === undefined) break;
    idempotencyStore.delete(oldest);
  }
}

function idempotencyKeyOf(req: IncomingMessage): string | undefined {
  const header = req.headers["idempotency-key"];
  const value = Array.isArray(header) ? header[0] : header;
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 255) throw new BadRequestError("Idempotency-Key must be at most 255 characters");
  return trimmed;
}

function send(res: ServerResponse, status: number, body: unknown, deprecation?: DeprecationMeta): void {
  // Wrap the body in a `meta.deprecation` envelope when the route is deprecated.
  const payload = JSON.stringify(
    deprecation
      ? {
          ...(typeof body === "object" && body !== null && !Array.isArray(body) ? body : { data: body }),
          meta: {
            deprecation: {
              deprecated: true,
              reason: deprecation.reason,
              ...(deprecation.sunsetDate ? { sunsetDate: deprecation.sunsetDate } : {}),
              ...(deprecation.successorPath ? { successorPath: deprecation.successorPath } : {}),
            },
          },
        }
      : body,
  );
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(payload);
}

/** Wraps a logger so every record carries the request correlation identifier (#1049). */
function requestLogger(log: Logger, requestId: string): Logger {
  const withId = (fields?: Record<string, unknown>) => ({ requestId, ...(fields ?? {}) });
  return {
    debug: (message, fields) => log.debug(message, withId(fields)),
    info: (message, fields) => log.info(message, withId(fields)),
    warn: (message, fields) => log.warn(message, withId(fields)),
    error: (message, fields) => log.error(message, withId(fields)),
  } as Logger;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new PayloadTooLargeError(limit, size);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req);
  if (raw.length === 0) return {};
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new BadRequestError("Request body must be valid JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new BadRequestError("Request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function parseObjectId(raw: string): ObjectId | undefined {
  return /^[a-f0-9]{24}$/i.test(raw) ? new ObjectId(raw) : undefined;
}

function isAdmin(req: IncomingMessage): boolean {
  if (!config.adminToken) return false;
  const header = req.headers.authorization ?? "";
  const expected = Buffer.from(`Bearer ${config.adminToken}`);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function rateLimitIdentity(req: IncomingMessage): { tier: RateLimitTier; identity: string } {
  if (isAdmin(req) && config.adminToken) {
    return { tier: "authenticated", identity: `admin:${createHash("sha256").update(config.adminToken).digest("hex")}` };
  }

  const authorization = req.headers.authorization;
  const bearer = typeof authorization === "string" ? /^Bearer ([^\s]+)$/i.exec(authorization)?.[1] : undefined;
  if (bearer) {
    const tokenHash = createHash("sha256").update(bearer).digest("hex");
    for (const token of config.rateLimits.trustedTokens) {
      if (safeEqual(bearer, token)) return { tier: "trusted", identity: `trusted:${tokenHash}` };
    }
  }

  return { tier: "anonymous", identity: `ip:${req.socket.remoteAddress ?? "unknown"}` };
}

function rateLimitClass(route: Route, method: string): RateLimitRouteClass | undefined {
  if (route.pattern.source === /^\/metrics$/.source || route.pattern.source.startsWith(/^\/health/.source)) return undefined;
  const isRead = method === "GET" || method === "HEAD" || method === "OPTIONS";
  if (route.admin) return isRead ? "privateRead" : "privateWrite";
  return isRead ? "publicRead" : "publicWrite";
}

/** Public lookup routes monitored for scraping. Progress polling is excluded to preserve legitimate verification use. */
function publicLookupTarget(route: Route, url: URL, params: Params): string | undefined {
  const source = route.pattern.source;
  if (source === /^\/api\/verifications\/(?<jobId>[^/]+)$/.source) return `verification:${params.jobId}`;
  if (source === /^\/api\/verifications$/.source) {
    const contentHash = url.searchParams.get("contentHash");
    const creator = url.searchParams.get("creator");
    if (contentHash) return `content:${contentHash.toLowerCase()}`;
    if (creator) return `creator:${creator}`;
    return undefined;
  }
  if (source === /^\/api\/certificates\/(?<certId>[^/]+)$/.source) return `certificate:${params.certId}`;
  return undefined;
}

/** Health, metrics and operator endpoints keep working during maintenance so it can be observed and ended. */
function exemptFromMaintenance(route: Route, pathname: string): boolean {
  return route.admin === true || pathname.startsWith("/health") || pathname === "/metrics";
}

const WEBHOOK_STATUSES = new Set(["pending", "delivered", "failed"]);

/** Verification permissions a user can request access to (#850). */
const ACCESS_PERMISSIONS = new Set(["verify", "publish", "admin"]);
const ACCESS_REQUEST_STATUSES = new Set(["pending", "approved", "denied"]);

interface AccessRequestRecord {
  id: string;
  userId: string;
  permission: string;
  reason: string;
  status: "pending" | "approved" | "denied";
  createdAt: Date;
  reviewedAt: Date | null;
  reviewNote: string | null;
}

/** In-memory store for access requests; replaced by persistence once the backend lands. */
const accessRequests = new Map<string, AccessRequestRecord>();

function accessDenied(res: ServerResponse, permission: string, reason: string): void {
  send(res, 403, {
    error: "Access restricted",
    code: "ACCESS_DENIED",
    permission,
    reason,
    requestAccess: { method: "POST", path: "/api/access-requests", permission },
  });
}

function currentUserId(req: IncomingMessage): string | undefined {
  const header = req.headers["x-user-id"];
  const value = Array.isArray(header) ? header[0] : header;
  return value && value.trim() ? value.trim() : undefined;
}

function permissionState(userId: string, permission: string): { granted: boolean; request: AccessRequestRecord | null } {
  const request =
    [...accessRequests.values()]
      .filter((r) => r.userId === userId && r.permission === permission)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
  return { granted: request?.status === "approved", request };
}

export function createHttpServer({ security, health, queue, cleanup, verifications, maintenance, webhooks, rateLimiter, softDelete, degradation, log, checksumScanner, batchValidation }: ServerDeps): Server {
  const abuseDetector = new AbuseDetector(config.abuseDetection);
  const routes: Route[] = [
    // --- API version discovery (#1047) ------------------------------------------
    {
      method: "GET",
      pattern: /^\/api\/versions$/,
      handler: async (_req, res) => {
        send(res, 200, {
          supported: [...SUPPORTED_API_VERSIONS],
          default: DEFAULT_API_VERSION,
          negotiation: {
            header: "X-API-Version",
            pathPrefix: "/api/v<major>",
            fallback: `Requests without a version use the default version (${DEFAULT_API_VERSION}).`,
          },
        });
      },
    },
    { method: "GET", pattern: /^\/admin\/risk\/(?<creator>[^/]+)$/, admin: true,
      handler: async (_req, res, { creator }) => {
        if (!STELLAR_ACCOUNT.test(creator)) return send(res, 400, { error: "Invalid creator" });
        send(res, 200, await security.risk(creator));
      } },
    { method: "POST", pattern: /^\/admin\/audit-exports\/(?<jobId>[A-Za-z0-9_-]{1,128})$/, admin: true,
      handler: async (_req, res, { jobId }) => {
        const result = await security.export(jobId, "admin-token");
        send(res, result ? 200 : 404, result ?? { error: "Verification not found" });
      } },
    { method: "POST", pattern: /^\/admin\/evidence-links\/(?<jobId>[A-Za-z0-9_-]{1,128})$/, admin: true,
      handler: async (_req, res, { jobId }) => {
        const result = await security.issue(jobId, "admin-token");
        send(res, result ? 201 : 404, result ?? { error: "Evidence unavailable" });
      } },
    { method: "DELETE", pattern: /^\/admin\/evidence-links\/(?<token>[A-Za-z0-9_-]{43})$/, admin: true,
      handler: async (_req, res, { token }) => { await security.revoke(token, "admin-token"); send(res, 200, { revoked: true }); } },
    { method: "GET", pattern: /^\/api\/evidence\/download\/(?<token>[A-Za-z0-9_-]{43})$/, admin: true,
      handler: async (_req, res, { token }) => {
        const file = await security.download(token, "admin-token");
        if (!file) return send(res, 404, { error: "Evidence unavailable or link expired" });
        res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=evidence.bin",
          "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
        await pipeline(file.createReadStream(), res);
      } },
    // --- Health (#774) ----------------------------------------------------------
    {
      method: "GET",
      pattern: /^\/health\/live$/,
      handler: async (_req, res) => send(res, 200, { status: "ok" }),
    },
    {
      method: "GET",
      pattern: /^\/health\/ready$/,
      handler: async (_req, res) => {
        const failing = health.failingCritical();
        send(res, failing.length === 0 ? 200 : 503, { ready: failing.length === 0, failing });
      },
    },
    {
      method: "GET",
      pattern: /^\/health$/,
      handler: async (_req, res) => {
        const report = health.snapshot();
        send(res, report.status === "down" ? 503 : 200, report);
      },
    },
    {
      method: "POST",
      pattern: /^\/admin\/health\/(?<name>[a-z0-9_]+)\/check$/,
      admin: true,
      handler: async (_req, res, { name }) => {
        const result = health.run(name);
        if (!result) return send(res, 404, { error: `Unknown dependency "${name}"` });
        send(res, 200, await result);
      },
    },

    // --- Metrics ----------------------------------------------------------------
    {
      method: "GET",
      pattern: /^\/metrics$/,
      handler: async (_req, res) => {
        res.writeHead(200, { "content-type": registry.contentType });
        res.end(await registry.metrics());
      },
    },

    // --- Job queue operations (#771) --------------------------------------------
    {
      method: "GET",
      pattern: /^\/admin\/jobs$/,
      admin: true,
      handler: async (_req, res, _params, url) => {
        const correlationId = url.searchParams.get("correlationId");
        if (correlationId) return send(res, 200, { jobs: await queue.findByCorrelationId(correlationId) });
        send(
          res,
          200,
          await queue.stats({
            retryLoopThreshold: config.jobs.retryLoopThreshold,
            heartbeatOverdueMs: config.jobs.heartbeatMs * 3,
          }),
        );
      },
    },
    {
      method: "GET",
      pattern: /^\/admin\/jobs\/(?<id>[^/]+)$/,
      admin: true,
      handler: async (_req, res, { id }) => {
        const objectId = parseObjectId(id);
        const job = objectId && (await queue.getJob(objectId));
        if (!job) return send(res, 404, { error: "Job not found" });
        send(res, 200, job);
      },
    },
    {
      method: "POST",
      pattern: /^\/admin\/jobs\/(?<id>[^/]+)\/retry$/,
      admin: true,
      handler: async (req, res, { id }, url) => {
        const objectId = parseObjectId(id);
        if (!objectId) return send(res, 404, { error: "Job not found" });
        // Resumes from the last checkpoint unless ?fresh=true (#781).
        const fresh = ["1", "true"].includes(url.searchParams.get("fresh") ?? "");
        const requeued = await queue.retryDead(objectId, req.socket.remoteAddress ?? "unknown", { fresh });
        if (!requeued) return send(res, 409, { error: "Job is not in the dead state" });
        send(res, 202, { requeued: true, fresh });
      },
    },

    // --- Retention (#772) -------------------------------------------------------
    {
      method: "POST",
      pattern: /^\/admin\/maintenance\/cleanup$/,
      admin: true,
      handler: async (_req, res, _params, url) => {
        const dryRun = ["1", "true"].includes(url.searchParams.get("dryRun") ?? "");
        try {
          send(res, 200, { dryRun, tasks: await cleanup.runNow({ dryRun }) });
        } catch (err) {
          if (err instanceof CleanupAlreadyRunningError) return send(res, 409, { error: err.message });
          throw err;
        }
      },
    },

    // --- Evidence checksum scanner -------------------------------------------
    {
      method: "POST",
      pattern: /^\/admin\/maintenance\/checksum-scan$/,
      admin: true,
      handler: async (_req, res) => {
        if (!checksumScanner) {
          return send(res, 503, {
            error: "Evidence checksum scanner is not configured",
            code: "CHECKSUM_SCANNER_UNAVAILABLE",
          });
        }
        const result = await checksumScanner.run();
        send(res, 200, result);
      },
    },

    // --- API sunset / deprecation catalogue (#api-sunset) -------------------
    {
      method: "GET",
      pattern: /^\/admin\/api\/deprecated$/,
      admin: true,
      handler: async (_req, res) => {
        const deprecated = routes
          .filter((r) => r.deprecation)
          .map((r) => ({
            method: r.method,
            pattern: r.pattern.source,
            reason: r.deprecation!.reason,
            sunsetDate: r.deprecation!.sunsetDate ?? null,
            successorPath: r.deprecation!.successorPath ?? null,
          }));
        send(res, 200, { deprecated });
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/deprecations$/,
      handler: async (_req, res) => {
        // Public (unauthenticated) endpoint: lists only public (non-admin) deprecated routes.
        const deprecated = routes
          .filter((r) => r.deprecation && !r.admin)
          .map((r) => ({
            method: r.method,
            pattern: r.pattern.source,
            reason: r.deprecation!.reason,
            sunsetDate: r.deprecation!.sunsetDate ?? null,
            successorPath: r.deprecation!.successorPath ?? null,
          }));
        send(res, 200, { deprecated });
      },
    },

    // --- Public read cache (#779) -----------------------------------------------
    {
      method: "GET",
      pattern: /^\/admin\/cache$/,
      admin: true,
      handler: async (_req, res) => send(res, 200, { entries: verifications.stats() }),
    },
    {
      method: "DELETE",
      pattern: /^\/admin\/cache$/,
      admin: true,
      handler: async (req, res) => {
        const cleared = verifications.clear();
        log.info("public read cache cleared by operator", { cleared, requestedBy: req.socket.remoteAddress ?? "unknown" });
        send(res, 200, { cleared });
      },
    },

    // --- Access requests (#850) -------------------------------------------------
    {
      method: "GET",
      pattern: /^\/api\/access-requests\/me$/,
      handler: async (req, res, _params, url) => {
        const userId = currentUserId(req);
        if (!userId) return send(res, 401, { error: "Missing user identity" });
        const requested = url.searchParams.get("permission");
        if (requested && !ACCESS_PERMISSIONS.has(requested)) {
          return send(res, 400, { error: "Unknown permission" });
        }
        const permissions = [...ACCESS_PERMISSIONS].map((permission) => ({
          permission,
          ...permissionState(userId, permission),
        }));
        const requests = [...accessRequests.values()]
          .filter((r) => r.userId === userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        send(res, 200, { userId, permissions, requests });
      },
    },
    {
      method: "POST",
      pattern: /^\/api\/access-requests$/,
      handler: async (req, res) => {
        const userId = currentUserId(req);
        if (!userId) return send(res, 401, { error: "Missing user identity" });
        const body = await readJson(req);
        const permission = body.permission;
        if (typeof permission !== "string" || !ACCESS_PERMISSIONS.has(permission)) {
          return send(res, 400, { error: "permission must be one of verify, publish, admin" });
        }
        const reason = body.reason;
        if (reason !== undefined && (typeof reason !== "string" || reason.length > 1000)) {
          return send(res, 400, { error: "reason must be a string of at most 1000 characters" });
        }
        const existing = permissionState(userId, permission);
        if (existing.granted) return send(res, 409, { error: "Permission already granted", permission });
        if (existing.request?.status === "pending") {
          return send(res, 202, { request: existing.request, duplicate: true });
        }
        const record: AccessRequestRecord = {
          id: new ObjectId().toHexString(),
          userId,
          permission,
          reason: (reason as string | undefined)?.trim() ?? "",
          status: "pending",
          createdAt: new Date(),
          reviewedAt: null,
          reviewNote: null,
        };
        accessRequests.set(record.id, record);
        log.info("access request submitted", { userId, permission, requestId: record.id });
        send(res, 201, { request: record });
      },
    },
    {
      method: "GET",
      pattern: /^\/admin\/access-requests$/,
      admin: true,
      handler: async (_req, res, _params, url) => {
        const status = url.searchParams.get("status") ?? undefined;
        if (status && !ACCESS_REQUEST_STATUSES.has(status)) {
          return send(res, 400, { error: "status must be one of pending, approved, denied" });
        }
        const items = [...accessRequests.values()]
          .filter((r) => !status || r.status === status)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        send(res, 200, { items });
      },
    },
    {
      method: "POST",
      pattern: /^\/admin\/access-requests\/(?<id>[^/]+)\/review$/,
      admin: true,
      handler: async (req, res, { id }) => {
        const record = accessRequests.get(id);
        if (!record) return send(res, 404, { error: "Access request not found" });
        if (record.status !== "pending") return send(res, 409, { error: "Access request already reviewed" });
        const body = await readJson(req);
        const decision = body.decision;
        if (decision !== "approve" && decision !== "deny") {
          return send(res, 400, { error: "decision must be approve or deny" });
        }
        const note = body.note;
        if (note !== undefined && (typeof note !== "string" || note.length > 1000)) {
          return send(res, 400, { error: "note must be a string of at most 1000 characters" });
        }
        record.status = decision === "approve" ? "approved" : "denied";
        record.reviewedAt = new Date();
        record.reviewNote = (note as string | undefined)?.trim() ?? null;
        log.info("access request reviewed", {
          requestId: record.id,
          userId: record.userId,
          permission: record.permission,
          status: record.status,
          reviewedBy: req.socket.remoteAddress ?? "unknown",
        });
        send(res, 200, { request: record });
      },
    },

    // --- Soft-delete and recovery -----------------------------------------------
    {
      method: "POST",
      pattern: /^\/admin\/verifications\/(?<jobId>[^/]+)\/soft-delete$/,
      admin: true,
      handler: async (req, res, { jobId }) => {
        const body = await readJson(req);
        const reason = body.reason;
        if (typeof reason !== "string" || reason.trim().length === 0 || reason.length > 500) {
          return send(res, 400, { error: "reason must be a non-empty string of at most 500 characters" });
        }
        const actor = req.socket.remoteAddress ?? "unknown";
        const ok = await softDelete.softDelete(jobId, actor, reason.trim());
        if (!ok) return send(res, 404, { error: "Verification not found or already soft-deleted" });
        verifications.clear();
        log.info("verification soft-deleted by operator", { jobId, actor, reason: reason.trim() });
        send(res, 200, { jobId, softDeleted: true });
      },
    },
    {
      method: "POST",
      pattern: /^\/admin\/verifications\/(?<jobId>[^/]+)\/recover$/,
      admin: true,
      handler: async (req, res, { jobId }) => {
        const actor = req.socket.remoteAddress ?? "unknown";
        const snapshot = await softDelete.findSnapshot(jobId);
        if (!snapshot) return send(res, 404, { error: "No soft-deleted verification found for this jobId" });
        if (snapshot.recoveredAt) {
          return send(res, 409, { error: "Verification has already been recovered", recoveredAt: snapshot.recoveredAt });
        }
        const ok = await softDelete.recover(jobId, actor);
        if (!ok) return send(res, 409, { error: "Verification is not currently soft-deleted" });
        verifications.clear();
        log.info("soft-deleted verification recovered by operator", { jobId, actor });
        send(res, 200, { jobId, recovered: true });
      },
    },
    {
      method: "GET",
      pattern: /^\/admin\/verifications\/soft-deleted$/,
      admin: true,
      handler: async (_req, res, _params, url) => {
        const limit = Number(url.searchParams.get("limit") ?? 50) || 50;
        const includeRecovered = ["1", "true"].includes(url.searchParams.get("includeRecovered") ?? "");
        const items = await softDelete.listSnapshots({ limit, includeRecovered });
        send(res, 200, { items });
      },
    },

    {
      method: "POST",
      pattern: /^\/api\/verifications\/(?<jobId>[^/]+)\/cancel$/,
      admin: true,
      handler: async (_req, res, { jobId }) => {
        const result = await queue.cancelVerification(jobId);
        if (result === "not_found") return send(res, 404, { code: "VERIFICATION_NOT_FOUND", error: "Verification not found" });
        if (result === "conflict") return send(res, 409, { code: "VERIFICATION_NOT_CANCELLABLE", error: "Finalization has started or verification has finished" });
        verifications.clear();
        log.info("verification cancelled by authorized operator", { jobId });
        send(res, 200, { jobId, status: "cancelled" });
      },
    },
    // --- Verification lookups (#773, cached by #779) ----------------------------
    {
      method: "GET",
      pattern: /^\/api\/verifications\/(?<jobId>[^/]+)\/progress$/,
      handler: async (_req, res, { jobId }) => {
        // Not cached: progress changes while the job runs (#781).
        const verification = await verifications.getStatus(jobId);
        if (verification?.status === "cancelled") return send(res, 200, {
          state: "cancelled", terminal: true, stage: null, percent: null,
          finishedAt: verification.cancelledAt ?? verification.completedAt, lastErrorCode: null,
        });
        const job = await queue.getProgress(jobId);
        if (!job) return send(res, 404, { error: "No processing job for this verification" });
        send(res, 200, {
          state: job.status,
          terminal: ["succeeded", "dead", "cancelled"].includes(job.status),
          stage: job.progress?.stage ?? null,
          percent: job.progress?.percent ?? null,
          completed: job.progress?.completed ?? null,
          total: job.progress?.total ?? null,
          progressUpdatedAt: job.progress?.updatedAt ?? null,
          attempt: job.attempts,
          maxAttempts: job.maxAttempts,
          resumed: (job.resumedCount ?? 0) > 0,
          nextAttemptAt: job.status === "queued" ? job.runAt : null,
          startedAt: job.startedAt ?? null,
          finishedAt: job.finishedAt ?? null,
          lastErrorCode: job.lastError ? verificationErrorFromFailure(job.lastError).code : null,
          failure: job.lastError ? verificationErrorFromFailure(job.lastError) : null,
        });
      },
    },
    // --- Maintenance mode (#787) -----------------------------------------------
    {
      method: "GET",
      pattern: /^\/api\/status\/maintenance$/,
      handler: async (_req, res) => {
        const { enabled, message, startedAt, endsAt } = maintenance.current();
        send(res, 200, enabled ? { enabled, message, startedAt, endsAt } : { enabled });
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/status\/providers$/,
      handler: async (_req, res) => {
        const state = degradation.current();
        // 200 in normal and partial_degradation; 503 in full_degradation so
        // clients can detect complete optional-provider outages without polling
        // every individual field.
        const statusCode = state.mode === "full_degradation" ? 503 : 200;
        send(res, statusCode, state);
      },
    },
    {
      method: "GET",
      pattern: /^\/admin\/maintenance$/,
      admin: true,
      handler: async (_req, res) => send(res, 200, await maintenance.refresh()),
    },
    {
      method: "PUT",
      pattern: /^\/admin\/maintenance$/,
      admin: true,
      handler: async (req, res) => {
        const body = await readJson(req);
        const message = body.message;
        if (message !== undefined && (typeof message !== "string" || message.length > 500)) {
          return send(res, 400, { error: "message must be a string of at most 500 characters" });
        }
        let endsAt: Date | undefined;
        if (body.endsAt !== undefined) {
          endsAt = typeof body.endsAt === "string" ? new Date(body.endsAt) : undefined;
          if (!endsAt || Number.isNaN(endsAt.getTime())) return send(res, 400, { error: "endsAt must be an ISO-8601 date" });
          if (endsAt.getTime() <= Date.now()) return send(res, 400, { error: "endsAt must be in the future" });
        }
        if (body.pauseJobs !== undefined && typeof body.pauseJobs !== "boolean") {
          return send(res, 400, { error: "pauseJobs must be a boolean" });
        }
        const state = await maintenance.enable(
          { message: message?.trim() || undefined, endsAt, pauseJobs: body.pauseJobs as boolean | undefined },
          req.socket.remoteAddress ?? "unknown",
        );
        send(res, 200, state);
      },
    },
    {
      method: "DELETE",
      pattern: /^\/admin\/maintenance$/,
      admin: true,
      handler: async (req, res) => {
        const state = await maintenance.disable(req.socket.remoteAddress ?? "unknown");
        // Still on when MAINTENANCE_MODE=true forces it; say so instead of pretending it is off.
        send(res, 200, state.enabled ? { ...state, warning: "Still enabled by MAINTENANCE_MODE; unset it and restart" } : state);
      },
    },

    // --- Webhook deliveries (#789) ---------------------------------------------
    {
      method: "GET",
      pattern: /^\/admin\/webhooks\/deliveries$/,
      admin: true,
      handler: async (_req, res, _params, url) => {
        const status = url.searchParams.get("status") ?? undefined;
        if (status && !WEBHOOK_STATUSES.has(status)) {
          return send(res, 400, { error: "status must be one of pending, delivered, failed" });
        }
        send(
          res,
          200,
          await webhooks.listDeliveries({
            status: status as "pending" | "delivered" | "failed" | undefined,
            eventId: url.searchParams.get("eventId") ?? undefined,
            limit: Number(url.searchParams.get("limit") ?? 50) || 50,
          }),
        );
      },
    },
    {
      method: "GET",
      pattern: /^\/admin\/webhooks\/deliveries\/(?<id>[^/]+)$/,
      admin: true,
      handler: async (_req, res, { id }) => {
        const objectId = parseObjectId(id);
        const delivery = objectId && (await webhooks.getDelivery(objectId));
        if (!delivery) return send(res, 404, { error: "Delivery not found" });
        send(res, 200, delivery);
      },
    },
    {
      method: "POST",
      pattern: /^\/admin\/webhooks\/deliveries\/(?<id>[^/]+)\/redeliver$/,
      admin: true,
      handler: async (req, res, { id }) => {
        const objectId = parseObjectId(id);
        if (!objectId) return send(res, 404, { error: "Delivery not found" });
        const requeued = await webhooks.redeliver(objectId, req.socket.remoteAddress ?? "unknown");
        if (!requeued) return send(res, 409, { error: "Delivery is not in the failed state" });
        send(res, 202, { requeued: true });
      },
    },

    // --- Selective reindexing (#854) --------------------------------------------
    {
      method: "POST",
      pattern: /^\/api\/admin\/reindex$/,
      admin: true,
      handler: async (req, res) => {
        const body = await readJson(req);
        const scope = body.scope;
        if (typeof scope !== "string" || !REINDEX_SCOPES.has(scope)) {
          return send(res, 400, { error: "scope must be one of contentHashes, verificationIds" });
        }
        const targets = body.targets;
        if (!Array.isArray(targets) || targets.length === 0) {
          return send(res, 400, { error: "targets must be a non-empty array" });
        }
        if (targets.length > MAX_REINDEX_TARGETS) {
          return send(res, 400, { error: `targets must contain at most ${MAX_REINDEX_TARGETS} entries` });
        }
        const pattern = scope === "contentHashes" ? CONTENT_HASH : /^[A-Za-z0-9_-]{1,128}$/;
        const invalid = targets.filter((t) => typeof t !== "string" || !pattern.test(t));
        if (invalid.length > 0) {
          return send(res, 400, { error: `invalid ${scope} entries`, invalid: invalid.slice(0, 10) });
        }
        const requestedBy = req.socket.remoteAddress ?? "unknown";
        const result = await queue.enqueueReindex({
          ...(scope === "contentHashes" ? { hashes: targets as string[] } : { ids: targets as string[] }),
          scope: scope as string,
          requestedBy,
        });
        send(res, 202, { ...result, jobIds: result.jobIds.map((id) => id.toHexString()) });
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/admin\/reindex\/(?<id>[^/]+)$/,
      admin: true,
      handler: async (_req, res, { id }) => {
        const objectId = parseObjectId(id);
        const job = objectId && (await queue.getJob(objectId));
        if (!job) return send(res, 404, { error: "Reindex job not found" });
        send(res, 200, {
          jobId: job._id.toHexString(),
          status: job.status,
          progress: job.progress ?? null,
          attempts: job.attempts,
          lastErrorCode: job.lastError?.code ?? null,
          startedAt: job.startedAt ?? null,
          finishedAt: job.finishedAt ?? null,
        });
      },
    },

    // --- Dry-run batch validation (#batch-validate) -------------------------
    //
    // POST /api/admin/verifications/validate
    //
    // Validates a batch of verification records WITHOUT mutating any data.
    // Returns per-record outcomes (valid / error list) and supports keyset
    // pagination.  See docs/operations/batch-validate.md.
    {
      method: "POST",
      pattern: /^\/api\/admin\/verifications\/validate$/,
      admin: true,
      handler: async (req, res) => {
        if (!batchValidation) {
          return send(res, 503, {
            error: "Batch validation is not configured",
            code: "BATCH_VALIDATE_UNAVAILABLE",
          });
        }

        const body = await readJson(req);

        // jobIds: optional array of specific record ids to validate
        const jobIds = body.jobIds;
        if (jobIds !== undefined) {
          if (!Array.isArray(jobIds) || jobIds.length === 0) {
            return send(res, 400, { error: "jobIds must be a non-empty array when provided" });
          }
          if (jobIds.length > 100) {
            return send(res, 400, { error: "jobIds must contain at most 100 entries" });
          }
          const invalid = jobIds.filter((id) => typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id));
          if (invalid.length > 0) {
            return send(res, 400, { error: "invalid jobIds entries", invalid: invalid.slice(0, 5) });
          }
        }

        // cursor: keyset pagination — createdAt ISO-8601 of the last seen record
        const cursor = body.cursor;
        if (cursor !== undefined && typeof cursor !== "string") {
          return send(res, 400, { error: "cursor must be an ISO-8601 date string" });
        }
        if (cursor) {
          const d = new Date(cursor as string);
          if (Number.isNaN(d.getTime())) {
            return send(res, 400, { error: "cursor must be a valid ISO-8601 date string" });
          }
        }

        // limit: 1–100 (default: 20)
        const rawLimit = body.limit;
        const limit = rawLimit !== undefined ? Number(rawLimit) : 20;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
          return send(res, 400, { error: "limit must be an integer from 1 to 100" });
        }

        const result = await batchValidation.validate({
          jobIds: jobIds as string[] | undefined,
          cursor: cursor as string | undefined,
          limit,
        });

        send(res, 200, result);
      },
    },

    // --- Verification lookups (#773) ---------------------------------------------
    {
      method: "GET",
      pattern: /^\/api\/verifications\/(?<jobId>[^/]+)$/,
      handler: async (req, res, { jobId }) => {
        const userId = currentUserId(req);
        if (userId && !permissionState(userId, "verify").granted) {
          return accessDenied(res, "verify", "Your account does not have verification permissions yet.");
        }
        const status = await verifications.getStatus(jobId);
        if (!status) return send(res, 404, { error: "Verification not found" });
        send(res, 200, maskVerification(status, isAdmin(req)));
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/verifications$/,
      handler: async (req, res, _params, url) => {
        const contentHash = url.searchParams.get("contentHash");
        const creator = url.searchParams.get("creator");
        if (contentHash) {
          if (!CONTENT_HASH.test(contentHash)) return send(res, 400, { error: "Invalid contentHash" });
          const latest = await verifications.findLatestByContentHash(contentHash);
          return latest ? send(res, 200, maskVerification(latest, isAdmin(req))) : send(res, 404, { error: "No verification for this content" });
        }
        if (creator) {
          if (!STELLAR_ACCOUNT.test(creator)) return send(res, 400, { error: "Invalid creator account" });
          const beforeRaw = url.searchParams.get("before");
          const before = beforeRaw ? new Date(beforeRaw) : undefined;
          if (before && Number.isNaN(before.getTime())) return send(res, 400, { error: "Invalid before cursor" });
          const items = await verifications.listByCreator(creator, {
            limit: Number(url.searchParams.get("limit") ?? 20) || 20,
            before,
          });
          const last = items.at(-1);
          return send(res, 200, { items: items.map(item => maskVerification(item, isAdmin(req))), nextCursor: last ? last.createdAt.toISOString() : null });
        }
        send(res, 400, { error: "Provide contentHash or creator" });
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/certificates\/(?<certId>[^/]+)$/,
      handler: async (req, res, { certId }) => {
        if (!CERT_ID.test(certId)) return send(res, 400, { error: "Invalid certId" });
        const verification = await verifications.findByCertId(certId);
        if (!verification) return send(res, 404, { error: "Certificate not found" });
        send(res, 200, maskVerification(verification, isAdmin(req)));
      },
    },
  ];

  // Expose the route table so schema generation can be validated against the implementation (#1048).
  (createHttpServer as unknown as { describeRoutes?: () => RouteDescriptor[] }).describeRoutes = () => describeRoutes(routes);

  return createServer((req, res) => {
    const requestId = resolveRequestId(req);
    const reqLog = requestLogger(log, requestId);
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const rawUrl = new URL(req.url ?? "/", "http://localhost");
    const pathVersion = apiVersionFromPath(rawUrl.pathname);
    const url = pathVersion ? new URL(`${pathVersion.pathname}${rawUrl.search}`, "http://localhost") : rawUrl;
    const started = performance.now();

    // --- API version negotiation (#1047) --------------------------------------
    const headerValue = req.headers[API_VERSION_HEADER];
    const requestedVersion = (Array.isArray(headerValue) ? headerValue[0] : headerValue)?.trim() || pathVersion?.version;
    const negotiatedVersion = requestedVersion ?? DEFAULT_API_VERSION;
    if (!(SUPPORTED_API_VERSIONS as readonly string[]).includes(negotiatedVersion)) {
      res.setHeader(API_VERSION_HEADER, DEFAULT_API_VERSION);
      reqLog.warn("unsupported API version requested", {
        method: req.method,
        path: url.pathname,
        requestedVersion,
      });
      return send(res, 400, {
        error: "Unsupported API version",
        code: "UNSUPPORTED_API_VERSION",
        requestedVersion,
        supportedVersions: [...SUPPORTED_API_VERSIONS],
        defaultVersion: DEFAULT_API_VERSION,
        message: `API version "${requestedVersion}" is not supported. Supported versions: ${SUPPORTED_API_VERSIONS.join(", ")}. Omit X-API-Version to use the default (${DEFAULT_API_VERSION}).`,
        requestId,
      });
    }
    res.setHeader(API_VERSION_HEADER, negotiatedVersion);

    const route = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
    if (!route) return send(res, 404, { error: "Not found", requestId });

    const params = { ...(route.pattern.exec(url.pathname)?.groups ?? {}) };
    // Route label for metrics: the pattern source, so cardinality stays bounded (#853).
    const routeLabel = `${route.method} ${route.pattern.source}`;
    const handle = async () => {
      const method = req.method ?? "unknown";

      // --- Deprecation / sunset headers (RFC 8594) --------------------------
      // Set before any response so even 4xx/5xx from downstream carry them.
      if (route.deprecation) {
        const { sunsetDate, successorPath } = route.deprecation;
        res.setHeader("Deprecation", "true");
        if (sunsetDate) {
          // Sunset header value must be an HTTP-date (RFC 7231).
          const d = new Date(sunsetDate);
          if (!Number.isNaN(d.getTime())) res.setHeader("Sunset", d.toUTCString());
        }
        if (successorPath) {
          res.setHeader("Link", `<${successorPath}>; rel="successor-version"`);
        }
      }

      const limitClass = rateLimitClass(route, method);
      let rateTier: RateLimitTier | undefined;
      let rateIdentity: string | undefined;
      if (limitClass) {
        const { tier, identity } = rateLimitIdentity(req);
        rateTier = tier;
        rateIdentity = identity;
        const limit = RATE_LIMITS[limitClass][tier];
        let decision: RateLimitResult;
        try {
          decision = await rateLimiter.consume(identity, routeLabel, limit, RATE_LIMIT_WINDOW_MS);
        } catch (err) {
          reqLog.error("rate limit check failed; request rejected", { method, route: routeLabel, err });
          res.setHeader("retry-after", "1");
          return send(res, 503, {
            error: "Rate limiting is temporarily unavailable",
            code: "RATE_LIMIT_UNAVAILABLE",
            retryAfterSeconds: 1,
            requestId,
          });
        }

        res.setHeader("x-ratelimit-limit", String(decision.limit));
        res.setHeader("x-ratelimit-remaining", String(decision.remaining));
        res.setHeader("x-ratelimit-reset", String(Math.ceil(decision.resetAt / 1000)));
        res.setHeader("x-ratelimit-window", String(decision.windowSeconds));
        if (!decision.allowed) {
          const retryAfterSeconds = Math.max(1, Math.ceil((decision.resetAt - Date.now()) / 1000));
          res.setHeader("retry-after", String(retryAfterSeconds));
          return send(res, 429, {
            error: "Too many requests",
            code: "RATE_LIMITED",
            message: `Rate limit exceeded. Retry in ${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"}.`,
            retryAfterSeconds,
            requestId,
            rateLimit: {
              limit: decision.limit,
              remaining: 0,
              windowSeconds: decision.windowSeconds,
              retryAt: new Date(decision.resetAt).toISOString(),
            },
          });
        }
      }

      if (route.admin && !isAdmin(req)) {
        return send(res, config.adminToken ? 401 : 403, {
          error: config.adminToken ? "Unauthorized" : "Admin API disabled; set ADMIN_TOKEN to enable it",
          requestId,
        }, route.deprecation);
      }

      if (maintenance.isEnabled()) {
        res.setHeader("x-maintenance-mode", "on");
        if (!MAINTENANCE_SAFE_METHODS.has(method) && !exemptFromMaintenance(route, url.pathname)) {
          const { message, endsAt } = maintenance.current();
          maintenanceRejected.inc({ method });
          res.setHeader("retry-after", String(maintenance.retryAfterSeconds(config.maintenance.retryAfterSeconds)));
          return send(res, 503, { error: "Service is under maintenance", code: "MAINTENANCE", message, endsAt, requestId });
        }
      }

      const lookupTarget = limitClass === "publicRead" ? publicLookupTarget(route, url, params) : undefined;
      if (limitClass === "publicRead" && lookupTarget && rateTier && rateIdentity) {
        const abuse = abuseDetector.observe({
          identity: rateIdentity,
          tier: rateTier,
          routeClass: "publicRead",
          target: lookupTarget,
        });
        for (const pattern of abuse.alerted) {
          reqLog.warn("public lookup abuse pattern detected", {
            pattern,
            tier: rateTier,
            routeClass: "publicRead",
            identity: abuse.identityHash.slice(0, 12),
          });
        }
        if (abuse.throttled) {
          const retryAfterSeconds = abuse.retryAfterSeconds;
          res.setHeader("retry-after", String(retryAfterSeconds));
          res.setHeader("x-ratelimit-remaining", "0");
          res.setHeader("x-ratelimit-reset", String(Math.ceil((Date.now() + retryAfterSeconds * 1000) / 1000)));
          return send(res, 429, {
            error: "Too many requests",
            code: "RATE_LIMITED",
            message: `Rate limit exceeded. Retry in ${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"}.`,
            retryAfterSeconds,
            requestId,
            rateLimit: {
              limit: RATE_LIMITS.publicRead[rateTier],
              remaining: 0,
              windowSeconds: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
              retryAt: new Date(Date.now() + retryAfterSeconds * 1000).toISOString(),
            },
          });
        }
      }

      // --- Idempotency for write requests (#1051) ---------------------------
      const isWrite = method === "POST" || method === "PUT" || method === "PATCH";
      if (isWrite && !route.admin) {
        const key = idempotencyKeyOf(req);
        if (key) {
          const now = Date.now();
          pruneIdempotencyStore(now);
          const { identity } = rateLimitIdentity(req);
          const storeKey = `${routeLabel}|${identity}|${key}`;
          const raw = await readRawBody(req);
          const bodyHash = createHash("sha256").update(raw).digest("hex");
          const existing = idempotencyStore.get(storeKey);
          if (existing && existing.expiresAt > now) {
            if (existing.bodyHash !== bodyHash) {
              throw new IdempotencyKeyReusedError(
                "Idempotency-Key was already used with a different request body",
              );
            }
            res.setHeader("Idempotency-Replayed", "true");
            res.writeHead(existing.status, {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
            });
            res.end(existing.body);
            return;
          }
          // Replay the buffered body to the handler and capture the response.
          const replay = Object.assign(
            new (await import("node:stream")).PassThrough(),
            { headers: req.headers, method: req.method, socket: req.socket, url: req.url },
          );
          replay.end(raw);
          const originalWriteHead = res.writeHead.bind(res);
          const originalEnd = res.end.bind(res);
          let capturedStatus = 200;
          const capturedChunks: Buffer[] = [];
          res.writeHead = ((status: number, ...rest: unknown[]) => {
            capturedStatus = status;
            return (originalWriteHead as (...args: unknown[]) => ServerResponse)(status, ...rest);
          }) as typeof res.writeHead;
          res.end = ((chunk?: unknown, ...rest: unknown[]) => {
            if (chunk !== undefined && chunk !== null) {
              capturedChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
            }
            idempotencyStore.set(storeKey, {
              bodyHash,
              status: capturedStatus,
              body: Buffer.concat(capturedChunks).toString("utf8"),
              expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
            });
            return (originalEnd as (...args: unknown[]) => ServerResponse)(chunk, ...rest);
          }) as typeof res.end;
          await route.handler(replay as unknown as IncomingMessage, res, params, url);
          return;
        }
      }

      await route.handler(req, res, params, url);
    };

    void handle()
      .catch((err) => {
        if (err instanceof PayloadTooLargeError) {
          if (!res.headersSent) {
            res.setHeader("connection", "close");
            send(res, 413, {
              error: "Payload too large",
              code: "PAYLOAD_TOO_LARGE",
              limitBytes: err.limitBytes,
              receivedBytes: err.receivedBytes,
              remediation: `Reduce the request body to at most ${err.limitBytes} bytes; upload large media via the upload session endpoints.`,
            });
          }
          return;
        }
        if (err instanceof IdempotencyKeyReusedError) {
          if (!res.headersSent) {
            send(res, 422, {
              error: err.message,
              code: "IDEMPOTENCY_KEY_REUSED",
              remediation: "Use a new Idempotency-Key for a different request body.",
            });
          }
          return;
        }
        if (err instanceof BadRequestError) {
          if (!res.headersSent) send(res, 400, { error: err.message, requestId });
          return;
        }
        reqLog.error("request failed", { method: req.method, path: url.pathname.startsWith("/api/evidence/download/") ? "/api/evidence/download/[redacted]" : url.pathname, err });
        if (!res.headersSent) send(res, 500, { error: "Internal server error", requestId });
      })
      .finally(() => {
        const durationMs = performance.now() - started;
        requestDuration.observe({ method: req.method ?? "unknown", route: routeLabel, status: String(res.statusCode) }, durationMs / 1000);
        if (durationMs >= REQUEST_TIMEOUT_MS) {
          requestTimeouts.inc({ method: req.method ?? "unknown", route: routeLabel });
          reqLog.warn("request exceeded timeout threshold", { method: req.method, path: url.pathname, durationMs: Math.round(durationMs) });
        } else if (durationMs >= SLOW_REQUEST_MS) {
          slowResponses.inc({ method: req.method ?? "unknown", route: routeLabel });
        }
        if (!url.pathname.startsWith("/health") && url.pathname !== "/metrics") {
          reqLog.debug("request", {
            method: req.method,
            path: url.pathname,
            status: res.statusCode,
            durationMs: Math.round(durationMs),
          });
        }
      });
  });
}
