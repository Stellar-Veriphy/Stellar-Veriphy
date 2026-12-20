export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  child(bindings: LogFields): Logger;
}

/**
 * Correlation identifier field names. These are always treated as non-sensitive
 * and are normalized to a top-level `requestId` field on every log entry so a
 * client-visible failure can be matched with its server-side diagnostic record.
 */
const CORRELATION_KEY_PATTERNS: RegExp[] = [/^requestid$/i, /^correlationid$/i, /^xrequestid$/i];

function isCorrelationKey(key: string): boolean {
  const normalized = normalizeKey(key);
  return CORRELATION_KEY_PATTERNS.some((pattern) => pattern.test(normalized));
}

function extractCorrelationId(fields: LogFields | undefined): string | undefined {
  if (!fields) return undefined;
  for (const [key, val] of Object.entries(fields)) {
    if (isCorrelationKey(key) && typeof val === "string" && val.length > 0) return val;
  }
  return undefined;
}

function parseLevel(raw: string | undefined): LogLevel {
  return raw && raw in LEVELS ? (raw as LogLevel) : "info";
}

const REDACTED = "[REDACTED]";

/**
 * Field names whose values are always replaced with `[REDACTED]` before a log
 * entry is serialized. Matching is case-insensitive and ignores `_`/`-`
 * separators, so `apiKey`, `api_key` and `API-KEY` are all caught.
 */
const SENSITIVE_KEY_PATTERNS: RegExp[] = [
  /password/i,
  /passwd/i,
  /passphrase/i,
  /secret/i,
  /token/i,
  /authorization/i,
  /cookie/i,
  /credential/i,
  /privatekey/i,
  /apikey/i,
  /accesskey/i,
  /sessionid/i,
];

function normalizeKey(key: string): string {
  return key.replace(/[_-]/g, "").toLowerCase();
}

export function isSensitiveKey(key: string): boolean {
  if (isCorrelationKey(key)) return false;
  const normalized = normalizeKey(key);
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(normalized));
}

/** Recursively redacts sensitive fields from arbitrary log values. */
export function redact(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value as object)) return "[Circular]";
  seen.add(value as object);
  if (Array.isArray(value)) return value.map((item) => redact(item, seen));
  if (value instanceof Date) return value.toISOString();
  const out: LogFields = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redact(val, seen);
  }
  return out;
}

export function serializeError(err: unknown): LogFields {
  if (err instanceof Error) {
    const out: LogFields = { name: err.name, message: err.message, stack: err.stack };
    const code = (err as { code?: unknown }).code;
    if (code !== undefined) out.code = code;
    if (err.cause !== undefined) out.cause = serializeError(err.cause);
    // Custom error properties (e.g. `config`, `headers`) may carry credentials.
    for (const [key, val] of Object.entries(err as unknown as Record<string, unknown>)) {
      if (key in out || key === "cause") continue;
      out[key] = isSensitiveKey(key) ? REDACTED : redact(val);
    }
    return out;
  }
  return { message: String(err) };
}

/**
 * Structured JSON-lines logger. Any `err` field is serialized with name, message, code, stack and cause.
 * Sensitive fields (passwords, tokens, authorization headers, secret/API keys, cookies, credentials)
 * are redacted to `[REDACTED]` before serialization, including nested objects and error properties,
 * so credentials cannot leak into logs.
 */
export function createLogger(bindings: LogFields = {}, minLevel: LogLevel = parseLevel(process.env.LOG_LEVEL)): Logger {
  const write = (level: LogLevel, msg: string, fields?: LogFields) => {
    if (LEVELS[level] < LEVELS[minLevel]) return;
    const entry: LogFields = { time: new Date().toISOString(), level, msg, ...bindings, ...fields };
    if (entry.err !== undefined) entry.err = serializeError(entry.err);
    const safeEntry = redact(entry) as LogFields;
    // Promote any correlation identifier to a consistent top-level `requestId`.
    const correlationId = extractCorrelationId(safeEntry);
    if (correlationId !== undefined) safeEntry.requestId = correlationId;
    const stream = LEVELS[level] >= LEVELS.warn ? process.stderr : process.stdout;
    stream.write(JSON.stringify(safeEntry) + "\n");
  };

  return {
    debug: (msg, fields) => write("debug", msg, fields),
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
    child: (extra) => createLogger({ ...bindings, ...extra }, minLevel),
  };
}

export const logger = createLogger({ service: "stellarveriphy-backend" });
