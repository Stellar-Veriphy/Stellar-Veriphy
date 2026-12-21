/**
 * asset-record-state.ts
 *
 * Route-level availability states for asset verification records.
 *
 * A record lookup can fail for three materially different reasons, and each
 * one deserves its own message and recovery path in the route experience:
 *
 * - `missing`       — no record exists for the identifier (HTTP 404 / NOT_FOUND).
 * - `inaccessible`   — the record exists but is restricted to authorized viewers
 *                     (HTTP 401/403, verification code ACCESS_DENIED). The route
 *                     must never reveal that any private field exists.
 * - `unavailable`    — the record exists but its details cannot be loaded right
 *                     now (provider outage, rate limit, network failure). A
 *                     retry is a valid recovery path.
 *
 * Error-code source of truth: `docs/api/errors.md` (transport codes) and its
 * verification error-code table (`ACCESS_DENIED`, `PROVIDER_TIMEOUT`,
 * `PROVIDER_UNAVAILABLE`, …) defined in `backend/src/verification-errors.ts`.
 *
 * Privacy rule: state copy is fully static. It never interpolates record
 * fields (creator, hashes, attestation data) or server error text, so a
 * restricted record cannot leak through messaging.
 */

import { ApiClientError } from "@/lib/api/client";

export type AssetRecordState = "available" | "missing" | "inaccessible" | "unavailable";

/** Non-available outcome a route view can render. */
export type AssetRecordBlockedState = Exclude<AssetRecordState, "available">;

/** Transport codes that mean "no such record". */
const MISSING_CODES: ReadonlySet<string> = new Set(["NOT_FOUND"]);

/** Transport + verification codes that mean "record exists, access denied". */
const ACCESS_DENIED_CODES: ReadonlySet<string> = new Set([
  "UNAUTHENTICATED",
  "SESSION_INVALID",
  "SESSION_EXPIRED",
  "SESSION_REVOKED",
  "FORBIDDEN",
  "ACCESS_DENIED",
]);

/** Transport + verification codes that mean "record exists, try again later". */
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  "SERVICE_UNAVAILABLE",
  "UPSTREAM_TIMEOUT",
  "RATE_LIMITED",
  "NETWORK_ERROR",
  "PROVIDER_TIMEOUT",
  "PROVIDER_UNAVAILABLE",
]);

/**
 * Maps a lookup error to a route-level record state. Unknown errors are
 * treated as transient (`unavailable`) rather than missing, so users are
 * never told a record does not exist when the lookup simply failed.
 */
export function classifyAssetRecordState(error: unknown): AssetRecordBlockedState {
  if (!(error instanceof ApiClientError)) return "unavailable";
  if (MISSING_CODES.has(error.code)) return "missing";
  if (ACCESS_DENIED_CODES.has(error.code)) return "inaccessible";
  if (TRANSIENT_CODES.has(error.code)) return "unavailable";
  return "unavailable";
}

export interface AssetRecordStateAction {
  /** Link label shown to the user. */
  label: string;
  /** Destination route. */
  href: string;
}

export interface AssetRecordStateCopy {
  state: AssetRecordBlockedState;
  /** Primary heading rendered on the route. */
  heading: string;
  /** Explanation shown under the heading. Static copy only — no record data. */
  message: string;
  /** `<title>` fragment for `generateMetadata` (site template appends the name). */
  metadataTitle: string;
  /** Meta description; safe for crawlers and previews. */
  metadataDescription: string;
  /** Outcome pages are never indexed. */
  indexable: false;
  /** Whether the page may echo the user-supplied identifier back to them. */
  includeIdentifier: boolean;
  /** Recovery destinations rendered as links. */
  actions: readonly AssetRecordStateAction[];
}

/**
 * Copy table for blocked record states. Kept here — not in components — so
 * unit tests can pin messaging and privacy rules without rendering.
 */
export const ASSET_RECORD_STATE_COPY: Record<AssetRecordBlockedState, AssetRecordStateCopy> = {
  missing: {
    state: "missing",
    heading: "Verification record not found",
    message:
      "No verification record matches this identifier. It may have been mistyped, removed, or never created.",
    metadataTitle: "Verification record not found",
    metadataDescription:
      "No verification record matches this link. Check the identifier or verify a file on StellarVeriphy.",
    indexable: false,
    includeIdentifier: true,
    actions: [
      { label: "Verify by file or hash", href: "/verify" },
      { label: "Browse verified content", href: "/explore" },
    ],
  },
  inaccessible: {
    state: "inaccessible",
    heading: "This record is private",
    message:
      "A record exists for this link, but its details are restricted to authorized viewers. Sign in with an authorized account, or ask the record owner to share a public verification link.",
    metadataTitle: "Private verification record",
    metadataDescription:
      "This verification record exists but is restricted. Sign in with an authorized account to view it.",
    indexable: false,
    includeIdentifier: false,
    actions: [
      { label: "Sign in to continue", href: "/dashboard" },
      { label: "Verify a file instead", href: "/verify" },
    ],
  },
  unavailable: {
    state: "unavailable",
    heading: "Record temporarily unavailable",
    message:
      "The record exists, but its verification details could not be loaded right now. This is usually temporary; nothing about the record changed.",
    metadataTitle: "Verification record temporarily unavailable",
    metadataDescription:
      "Verification details for this record are temporarily unavailable. Try again in a moment.",
    indexable: false,
    includeIdentifier: false,
    actions: [{ label: "Verify by file or hash", href: "/verify" }],
  },
};

/**
 * Metadata fragments for a blocked record state. `robots` keeps outcome
 * pages out of search indexes; titles/descriptions are static so they never
 * disclose private record details.
 */
export function assetRecordStateMetadata(state: AssetRecordBlockedState): {
  title: string;
  description: string;
  robots: { index: false; follow: false };
} {
  const copy = ASSET_RECORD_STATE_COPY[state];
  return {
    title: copy.metadataTitle,
    description: copy.metadataDescription,
    robots: { index: false, follow: false },
  };
}
