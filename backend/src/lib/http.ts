import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { config } from "../config.js";
import { safeUrl } from "./url.js";
import type { Logger } from "./logger.js";
import {
  providerCalls,
  providerLatency,
  providerLastSuccess,
  externalApiDuration,
  externalApiRequests,
  externalApiRetries,
  externalApiSlowResponses,
  externalApiTimeouts,
} from "./metrics.js";
import { backoffDelay, sleep } from "./retry.js";

/**
 * Client for third-party HTTP APIs (#788): Horizon, Soroban RPC, IPFS, KMS, the TEE oracle,
 * webhook receivers. Every call gets a per-attempt timeout, an overall deadline and a bounded,
 * opt-in retry policy, and every failure is an ExternalApiError carrying the same metadata.
 *
 * Runbook: docs/operations/external-api-timeouts.md
 */

/** Hard ceiling on configured retries so a bad env value can't create a retry storm. */
export const MAX_RETRIES = 5;

/**
 * Default slow-response threshold (ms) for a single external API attempt. Attempts that succeed
 * but exceed this are counted in `external_api_slow_responses_total` so slow endpoints surface in
 * dashboards before they start timing out. Overridable per client via `slowThresholdMs`.
 */
export const DEFAULT_SLOW_THRESHOLD_MS = 2_000;

/** Statuses worth retrying: the request may succeed unchanged if sent again. */
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
/** Methods that are safe to resend by definition. POST/PATCH need an explicit `idempotent: true`. */
const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]);

export type ExternalFailureReason = "timeout" | "connection" | "http_error" | "invalid_response" | "aborted";

export interface ExternalApiPolicy {
  /** Per-attempt limit, covering connect, headers and body. */
  timeoutMs: number;
  /** Retries after the first attempt (capped at MAX_RETRIES). 0 disables retries. */
  retries: number;
  retryBaseDelayMs: number;
  retryMaxDelayMs: number;
  /** Overall budget for all attempts and backoff; no retry starts once it would be exceeded. */
  totalTimeoutMs: number;
  /**
   * Attempts slower than this (ms) are counted as slow responses. Defaults to
   * DEFAULT_SLOW_THRESHOLD_MS. Should be below `timeoutMs` so slow calls are visible before timeouts.
   */
  slowThresholdMs?: number;
}

export interface ExternalApiErrorMeta {
  service: string;
  method: string;
  /** Credentials and query string stripped. */
  url: string;
  reason: ExternalFailureReason;
  status?: number | undefined;
  attempts: number;
  timeoutMs: number;
  durationMs: number;
  retryable: boolean;
}

export class ExternalApiError extends Error {
  constructor(
    message: string,
    readonly meta: ExternalApiErrorMeta,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ExternalApiError";
  }

  /** Stable, metric-safe code; picked up by errorCode() in the job queue and by log serialization. */
  get code(): string {
    return `EXTERNAL_${this.meta.reason.toUpperCase()}`;
  }
}

export interface ExternalRequestInit extends Omit<RequestInit, "signal" | "body" | "headers"> {
  headers?: Record<string, string>;
  /** Only string bodies, so a request can be resent unchanged on retry. */
  body?: string | undefined;
  /** Caller cancellation (e.g. a job's AbortSignal). Never retried. */
  signal?: AbortSignal;
  /** Allow retrying a non-idempotent method (e.g. a POST that carries an idempotency key). */
  idempotent?: boolean;
  /** Override the client's policy for this call. */
  policy?: Partial<ExternalApiPolicy>;
}

interface AttemptFailure {
  reason: ExternalFailureReason;
  status?: number;
  retryAfterMs?: number | undefined;
  message: string;
  cause?: unknown;
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function classify(err: unknown, timedOut: boolean, callerAborted: boolean): AttemptFailure {
  const message = err instanceof Error ? err.message : String(err);
  if (callerAborted) return { reason: "aborted", message: "Request cancelled by caller", cause: err };
  if (timedOut || (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError"))) {
    return { reason: "timeout", message: "Request timed out", cause: err };
  }
  if (err instanceof TypeError) return { reason: "connection", message: `Connection failed: ${message}`, cause: err };
  return { reason: "connection", message, cause: err };
}

export class ExternalApiClient {
  readonly policy: ExternalApiPolicy;

  constructor(
    readonly service: string,
    policy: ExternalApiPolicy,
    private readonly log?: Logger,
    private readonly traffic: "verification" | "probe" | "notification" = "verification",
  ) {
    this.policy = {
      ...policy,
      retries: Math.min(Math.max(0, policy.retries), MAX_RETRIES),
      slowThresholdMs: policy.slowThresholdMs ?? DEFAULT_SLOW_THRESHOLD_MS,
    };
  }

  private async measured<T>(operation: () => Promise<T>): Promise<T> {
    const started = performance.now();
    const provider = ["horizon", "soroban_rpc", "ipfs", "kms", "tee_oracle", "webhook"].includes(this.service) ? this.service : "other";
    const labels = { provider, environment: config.trafficEnvironment, traffic: this.traffic };
    let outcome = "success";
    try {
      const result = await operation();
      providerLastSuccess.set(labels, Date.now() / 1000);
      return result;
    } catch (error) {
      outcome = error instanceof ExternalApiError ? error.meta.reason : "invalid_response";
      throw error;
    } finally {
      providerCalls.inc({ ...labels, outcome });
      providerLatency.observe({ ...labels, outcome }, (performance.now() - started) / 1000);
    }
  }

  request(url: string, init: ExternalRequestInit = {}) {
    return this.measured(() => this.requestAttempts(url, init));
  }

  /** Sends a request and returns the 2xx response with its body fully read as text. */
  private async requestAttempts(
    url: string,
    init: ExternalRequestInit = {},
  ): Promise<{ status: number; headers: Headers; text: string; attempts: number }> {
    const { signal: callerSignal, idempotent, policy: override, ...fetchInit } = init;
    const policy = { ...this.policy, ...override };
    policy.retries = Math.min(Math.max(0, policy.retries), MAX_RETRIES);
    const method = (fetchInit.method ?? "GET").toUpperCase();
    const canRetry = idempotent ?? IDEMPOTENT_METHODS.has(method);
    const started = performance.now();
    const deadline = started + policy.totalTimeoutMs;
    const target = safeUrl(url);

    for (let attempt = 1; ; attempt++) {
      const attemptStarted = performance.now();
      // Never let one attempt run past the overall deadline.
      const attemptTimeout = Math.max(1, Math.min(policy.timeoutMs, Math.round(deadline - attemptStarted)));
      const timeoutSignal = AbortSignal.timeout(attemptTimeout);
      const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;

      let failure: AttemptFailure;
      try {
        const res = await fetch(url, { ...fetchInit, method, signal } as RequestInit);
        const text = await res.text();
        if (res.ok) {
          this.observe(method, "success", attemptStarted, policy);
          return { status: res.status, headers: res.headers, text, attempts: attempt };
        }
        failure = {
          reason: "http_error",
          status: res.status,
          retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
          message: `HTTP ${res.status}`,
        };
      } catch (err) {
        failure = classify(err, timeoutSignal.aborted, callerSignal?.aborted === true);
      }
      this.observe(method, failure.reason, attemptStarted, policy);

      const retryableFailure =
        failure.reason === "timeout" ||
        failure.reason === "connection" ||
        (failure.reason === "http_error" && RETRYABLE_STATUSES.has(failure.status!));
      const retryable = retryableFailure && canRetry;

      if (retryable && attempt <= policy.retries) {
        const backoff = backoffDelay(attempt, policy.retryBaseDelayMs, policy.retryMaxDelayMs);
        const delayMs = Math.min(policy.retryMaxDelayMs, Math.max(backoff, failure.retryAfterMs ?? 0));
        // Skip the retry if waiting would leave no time for another attempt.
        if (performance.now() + delayMs < deadline - 1) {
          externalApiRetries.inc({ service: this.service, reason: failure.reason });
          this.log?.warn("external api call failed, retrying", {
            service: this.service,
            method,
            url: target,
            reason: failure.reason,
            status: failure.status,
            attempt,
            maxAttempts: policy.retries + 1,
            retryInMs: delayMs,
          });
          await sleep(delayMs, callerSignal);
          if (!callerSignal?.aborted) continue;
          failure = { reason: "aborted", message: "Request cancelled by caller" };
        }
      }

      const meta: ExternalApiErrorMeta = {
        service: this.service,
        method,
        url: target,
        reason: failure.reason,
        status: failure.status,
        attempts: attempt,
        timeoutMs: attemptTimeout,
        durationMs: Math.round(performance.now() - started),
        retryable: failure.reason !== "aborted" && retryableFailure,
      };
      const error = new ExternalApiError(
        `${this.service} ${method} ${target} failed after ${attempt} attempt(s): ${failure.message}`,
        meta,
        { cause: failure.cause },
      );
      if (failure.reason !== "aborted") this.log?.warn("external api call failed", { ...meta, err: error });
      throw error;
    }
  }

  /** Like request(), but parses the body as JSON; a non-JSON body is an `invalid_response` failure. */
  json<T>(url: string, init: ExternalRequestInit = {}): Promise<T> {
    return this.measured(() => this.jsonResponse<T>(url, init));
  }

  private async jsonResponse<T>(url: string, init: ExternalRequestInit): Promise<T> {
    const started = performance.now();
    const res = await this.requestAttempts(url, {
      ...init,
      headers: { accept: "application/json", ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
    });
    try {
      return JSON.parse(res.text) as T;
    } catch (err) {
      const method = (init.method ?? "GET").toUpperCase();
      throw new ExternalApiError(
        `${this.service} ${method} ${safeUrl(url)} returned a non-JSON response`,
        {
          service: this.service,
          method,
          url: safeUrl(url),
          reason: "invalid_response",
          status: res.status,
          attempts: res.attempts,
          timeoutMs: init.policy?.timeoutMs ?? this.policy.timeoutMs,
          durationMs: Math.round(performance.now() - started),
          retryable: false,
        },
        { cause: err },
      );
    }
  }

  private observe(method: string, outcome: string, attemptStarted: number, policy: ExternalApiPolicy): void {
    const durationMs = performance.now() - attemptStarted;
    externalApiRequests.inc({ service: this.service, method, outcome });
    externalApiDuration.observe({ service: this.service, outcome }, durationMs / 1000);
    if (outcome === "timeout") {
      externalApiTimeouts.inc({ service: this.service, method });
    } else if (outcome === "success" && durationMs > (policy.slowThresholdMs ?? DEFAULT_SLOW_THRESHOLD_MS)) {
      externalApiSlowResponses.inc({ service: this.service, method });
      this.log?.warn("external api call exceeded slow threshold", {
        service: this.service,
        method,
        durationMs: Math.round(durationMs),
        slowThresholdMs: policy.slowThresholdMs ?? DEFAULT_SLOW_THRESHOLD_MS,
      });
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Payload size limits (#1052)                                                */
/* -------------------------------------------------------------------------- */

/**
 * Raised when a request or response payload exceeds the documented size boundary.
 * Carries both the configured limit and the observed size so callers can return an
 * actionable 413 response (see docs/api/payload-limits.md).
 */
export class PayloadTooLargeError extends Error {
  constructor(
    readonly limitBytes: number,
    readonly receivedBytes: number,
    message = `Payload of ${receivedBytes} bytes exceeds the ${limitBytes} byte limit`,
  ) {
    super(message);
    this.name = "PayloadTooLargeError";
  }

  get code(): string {
    return "PAYLOAD_TOO_LARGE";
  }
}

/**
 * Writes the documented 413 envelope for an oversized request. The body always includes
 * `limitBytes` and `receivedBytes` so integrators can see exactly how much to trim.
 */
export function sendPayloadTooLarge(
  res: ServerResponse,
  limitBytes: number,
  receivedBytes: number,
): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const body = JSON.stringify({
    error: {
      code: "PAYLOAD_TOO_LARGE",
      message: `Request payload exceeds the maximum allowed size of ${limitBytes} bytes. Reduce the payload and retry.`,
      limitBytes,
      receivedBytes,
    },
  });
  res.statusCode = 413;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("content-length", Buffer.byteLength(body).toString());
  res.end(body);
}

/* -------------------------------------------------------------------------- */
/* Idempotency (#1051)                                                        */
/* -------------------------------------------------------------------------- */

/** Maximum accepted length of an `Idempotency-Key` header value. */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

/** Printable ASCII (0x21-0x7E); no whitespace or control characters. */
const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{1,255}$/;

/**
 * Extracts and validates the `Idempotency-Key` header. Returns `undefined` when the header is
 * absent, and throws when it is present but malformed so callers can answer with a 400.
 */
export function readIdempotencyKey(req: { headers: Record<string, string | string[] | undefined> }): string | undefined {
  const raw = req.headers["idempotency-key"];
  if (raw === undefined) return undefined;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new Error(
      `Invalid Idempotency-Key header: must be 1-${MAX_IDEMPOTENCY_KEY_LENGTH} printable ASCII characters`,
    );
  }
  return value;
}

/** Stable SHA-256 digest of a request body, used to detect key reuse with a different payload. */
export function hashRequestBody(body: string | Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

export interface IdempotencyRecord<T = unknown> {
  /** Digest of the request body the original response was produced for. */
  requestHash: string;
  /** HTTP status of the original response. */
  status: number;
  /** Serialized response body of the original response. */
  body: T;
  /** Epoch ms when the record was stored. */
  createdAt: number;
}

interface StoredRecord extends IdempotencyRecord {
  expiresAt: number;
}

/**
 * In-memory store of completed write responses keyed by `Idempotency-Key`. A duplicate submission
 * with the same key and body replays the original response instead of creating a second record.
 * Entries expire after their TTL and are swept lazily on access.
 */
export class IdempotencyStore {
  private readonly records = new Map<string, StoredRecord>();

  constructor(private readonly defaultTtlMs = 24 * 60 * 60 * 1000) {}

  get<T = unknown>(key: string): IdempotencyRecord<T> | undefined {
    const record = this.records.get(key);
    if (!record) return undefined;
    if (record.expiresAt <= Date.now()) {
      this.records.delete(key);
      return undefined;
    }
    return { requestHash: record.requestHash, status: record.status, body: record.body as T, createdAt: record.createdAt };
  }

  set(key: string, record: IdempotencyRecord, ttlMs = this.defaultTtlMs): void {
    const now = Date.now();
    this.records.set(key, { ...record, expiresAt: now + Math.max(0, ttlMs) });
    this.sweep(now);
  }

  delete(key: string): void {
    this.records.delete(key);
  }

  clear(): void {
    this.records.clear();
  }

  private sweep(now: number): void {
    for (const [key, record] of this.records) {
      if (record.expiresAt <= now) this.records.delete(key);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Response size guard (#1052)                                                */
/* -------------------------------------------------------------------------- */

/** Hard ceiling on serialized JSON responses, from config.http.maxResponseBytes. */
export const MAX_RESPONSE_BYTES = config.http.maxResponseBytes;

/**
 * Serializes a JSON response while enforcing MAX_RESPONSE_BYTES. Oversized responses throw a
 * PayloadTooLargeError rather than silently truncating into invalid JSON.
 */
export function serializeJsonResponse(payload: unknown, maxBytes = MAX_RESPONSE_BYTES): string {
  const body = JSON.stringify(payload);
  const bytes = Buffer.byteLength(body);
  if (bytes > maxBytes) {
    throw new PayloadTooLargeError(
      maxBytes,
      bytes,
      `Response of ${bytes} bytes exceeds the maximum allowed size of ${maxBytes} bytes. Request a smaller page or narrower filter.`,
    );
  }
  return body;
}
