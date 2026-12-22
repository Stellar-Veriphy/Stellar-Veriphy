// Browser-safe entry point. Node-only helpers live under "./utils/hash".
export * from "./types";
export * from "./utils/hash";
export * from "./utils/provenanceExport";
export * from "./utils/snapshotDiff";
export * from "./utils/manifestSigning";
export * from "./utils/metadataRedaction";
export * from "./utils/disputeEvidence";
export * from "./utils/apiTokens";
export * from "./utils/provenanceReplay";
export * from "./utils/timestamp";
export * from "./scoring/confidence";
export * from "./scoring/providerTrust";
export * from "./factories";
export * from "./validation/result";
export * from "./validation/hash";
export * from "./validation/stellar";
export * from "./validation/manifest";
export * from "./validation/manifestSchema";
export * from "./validation/manifestSanitize";
export * from "./validation/upload";
export * from "./validation/fields";
export * from "./validation/profile";
export * from "./validation/pagination";
export * from "./validation/uploadSession";
export * from "./utils/digest";
export * from "./schemas";
export * from "./tenant";
export * from "./failover";
export * from "./anomaly";
export * from "./access-policy";
export * from "./key-lifecycle";
export * from "./registry-governance";
export * from "./governance";
export * from "./tee-attestation";
export * from "./verifier-reputation";
export * from "./contracts/api";
export * from "./contracts/invariants";
export * from "./governance/thresholdSimulation";

// `utils/digest` and `utils/manifestSigning` both export `hashManifest`. The
// canonical implementation for upload hashing is digest's canonical-JSON
// version (see docs/api/manifest-storage.md), so re-export it explicitly to
// disambiguate the two star exports.
export { hashManifest } from "./utils/digest";

// API contract version negotiation (single source of truth for backend + clients).
export const API_VERSION_HEADER = "x-api-version";
export const API_VERSION_QUERY_PARAM = "apiVersion";
export const SUPPORTED_API_VERSIONS = ["2024-01-01", "2025-01-01"] as const;
export const DEFAULT_API_VERSION: ApiContractVersion = SUPPORTED_API_VERSIONS[
  SUPPORTED_API_VERSIONS.length - 1
] as ApiContractVersion;
export const UNSUPPORTED_API_VERSION_ERROR_CODE = "UNSUPPORTED_API_VERSION";

export type ApiContractVersion = (typeof SUPPORTED_API_VERSIONS)[number];

export interface ApiVersionNegotiationResult {
  /** Version the request should be served with. */
  version: ApiContractVersion;
  /** True when the client did not specify a version and the default was applied. */
  usedDefault: boolean;
  /** True when the client requested a version that is not supported. */
  unsupported: boolean;
  /** Versions a client may request. */
  supportedVersions: readonly ApiContractVersion[];
}

export function isSupportedApiVersion(value: unknown): value is ApiContractVersion {
  return typeof value === "string" && (SUPPORTED_API_VERSIONS as readonly string[]).includes(value);
}

/**
 * Resolve the API contract version for a request.
 * Missing versions fall back to DEFAULT_API_VERSION; unknown versions are flagged
 * as unsupported so callers can return an actionable error.
 */
export function negotiateApiVersion(requested?: string | null): ApiVersionNegotiationResult {
  if (requested === undefined || requested === null || requested === "") {
    return {
      version: DEFAULT_API_VERSION,
      usedDefault: true,
      unsupported: false,
      supportedVersions: SUPPORTED_API_VERSIONS,
    };
  }
  if (isSupportedApiVersion(requested)) {
    return {
      version: requested,
      usedDefault: false,
      unsupported: false,
      supportedVersions: SUPPORTED_API_VERSIONS,
    };
  }
  return {
    version: DEFAULT_API_VERSION,
    usedDefault: false,
    unsupported: true,
    supportedVersions: SUPPORTED_API_VERSIONS,
  };
}

export function unsupportedApiVersionMessage(requested: string): string {
  return `Unsupported API version "${requested}". Supported versions: ${SUPPORTED_API_VERSIONS.join(", ")}. Send the "${API_VERSION_HEADER}" header or "${API_VERSION_QUERY_PARAM}" query parameter with a supported version, or omit it to use the default (${DEFAULT_API_VERSION}).`;
}
