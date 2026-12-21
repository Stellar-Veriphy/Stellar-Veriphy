/**
 * packages/shared/utils/timestamp.ts
 *
 * Timestamp normalization shared by producers and consumers so verification
 * payloads never mix formats. Wire formats are ISO 8601 strings for
 * human-readable timestamps and Unix epoch seconds for on-chain values.
 *
 * Browser- and Node-safe: only standard date APIs are used.
 *
 * @module shared/utils/timestamp
 */

/** Regex for the ISO 8601 shape the API accepts (UTC, second precision). */
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** True when `value` is a valid Date and its time is a finite number. */
export function isValidTimestamp(value: Date): boolean {
  return !Number.isNaN(value.getTime());
}

/** True when `value` parses as an ISO timestamp accepted by the API. */
export function isIsoTimestamp(value: string): boolean {
  if (!ISO_UTC_PATTERN.test(value)) return false;
  return isValidTimestamp(new Date(value));
}

/** Current time as an ISO 8601 UTC string (second precision). */
export function nowIso(now: Date = new Date()): string {
  return `${now.toISOString().slice(0, 19)}Z`;
}

/** Current time as Unix epoch seconds. */
export function nowEpochSeconds(now: Date = new Date()): number {
  return Math.floor(now.getTime() / 1000);
}

/** Converts epoch seconds to an ISO 8601 UTC string. */
export function epochSecondsToIso(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString();
}

/** Converts an ISO timestamp to Unix epoch seconds. Returns null when invalid. */
export function isoToEpochSeconds(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : Math.floor(parsed / 1000);
}

/**
 * Parses either an ISO string or epoch seconds into a Date, or null when the
 * input cannot be interpreted. Verification payloads carry both shapes
 * (`VerificationRecord.timeline[].timestamp` is ISO; `ProvenanceCert.timestamp`
 * is epoch seconds), so shared tooling normalizes through here.
 */
export function parseTimestampValue(value: string | number): Date | null {
  const date = typeof value === "number" ? new Date(value * 1000) : new Date(value);
  return isValidTimestamp(date) ? date : null;
}

/**
 * Formats a timestamp for display as medium date, short time, UTC — the
 * formatting contract used by verification record views.
 */
export function formatTimestampUtc(value: string | number): string | null {
  const date = parseTimestampValue(value);
  if (!date) return null;
  return (
    date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC"
  );
}
