/**
 * API contract checks shared by the backend (producer) and frontend (consumer).
 *
 * Each contract lists every field of its TypeScript interface via
 * `Record<keyof T, FieldRule>`, so adding, removing or renaming a field in
 * `types/index.ts` breaks `tsc` until the contract is updated. At runtime,
 * `checkContract` validates real or mocked API payloads against the same rules.
 *
 * Rules may reference nested contracts (`shape` for objects, `item` for array
 * elements), so representative verification results are checked field by field,
 * including their manifest, certificate, evidence and timeline members.
 *
 * The documented contract surface for verification results lives in
 * `docs/api/verification-results.md`; the fixtures live in
 * `packages/shared/tests/fixtures/verification-results.ts`.
 * `packages/shared/tests/verificationResults.contract.test.ts` fails when the
 * types/contracts change without the fixtures and that document being updated
 * in the same change.
 */

import type {
  AttestationEvidence,
  ContentManifest,
  LegacyProvenanceEvent,
  ProvenanceCert,
  UploadRecord,
  VerificationJobView,
  VerificationRecord,
  VerificationStatus,
} from "../types";

type Primitive = "string" | "number" | "boolean" | "object" | "array";

/** Structural description of one field, independent of the owning interface. */
export interface ContractShape {
  name: string;
  fields: Record<string, FieldRule>;
}

export interface FieldRule {
  type: Primitive;
  optional?: boolean;
  nullable?: boolean;
  oneOf?: readonly unknown[];
  /** Element rule applied to every array item. */
  item?: FieldRule;
  /** Nested contract checked when the field is a plain object. */
  shape?: ContractShape;
}

export type ApiContract<T> = { name: string; fields: Record<keyof T, FieldRule> };

const VERIFICATION_STATUSES: readonly VerificationStatus[] = ["pending", "processing", "certified", "failed", "cancelled"];

const RECORD_MEDIA_TYPES: readonly VerificationRecord["mediaType"][] = ["image", "video", "audio", "document"];

const LEGACY_EVENT_TYPES: readonly LegacyProvenanceEvent["type"][] = [
  "manifest_created",
  "uploaded",
  "verification_requested",
  "attestation_generated",
  "certificate_minted",
  "verification_failed",
];

export const ContentManifestContract: ApiContract<ContentManifest> = {
  name: "ContentManifest",
  fields: {
    schemaVersion: { type: "string", optional: true },
    contentHash: { type: "string" },
    creator: { type: "string" },
    timestamp: { type: "string" },
    metadata: { type: "object", optional: true },
    media: { type: "object", optional: true },
  },
};

export const UploadRecordContract: ApiContract<UploadRecord> = {
  name: "UploadRecord",
  fields: {
    id: { type: "string" },
    createdAt: { type: "string" },
    manifestHash: { type: "string" },
    fileName: { type: "string" },
    mimeType: { type: "string" },
    fileSize: { type: "number" },
    contentHash: { type: "string" },
    creator: { type: "string" },
    title: { type: "string", optional: true },
    description: { type: "string", optional: true },
    tags: { type: "array" },
    manifest: { type: "object", shape: ContentManifestContract },
    traceId: { type: "string", optional: true },
    traceSpanId: { type: "string", optional: true },
  },
};

export const ProvenanceCertContract: ApiContract<ProvenanceCert> = {
  name: "ProvenanceCert",
  fields: {
    id: { type: "string" },
    storageRef: { type: "string" },
    manifestHash: { type: "string" },
    attestationHash: { type: "string" },
    creator: { type: "string" },
    owner: { type: "string", optional: true },
    timestamp: { type: "number" },
  },
};

export const AttestationEvidenceContract: ApiContract<AttestationEvidence> = {
  name: "AttestationEvidence",
  fields: {
    enclave: { type: "string" },
    attestationHash: { type: "string" },
    attestationValid: { type: "boolean" },
    teeCodeHash: { type: "string" },
    teeCodeHashApproved: { type: "boolean" },
    contentHashMatches: { type: "boolean" },
    creatorSigned: { type: "boolean" },
  },
};

export const LegacyProvenanceEventContract: ApiContract<LegacyProvenanceEvent> = {
  name: "LegacyProvenanceEvent",
  fields: {
    type: { type: "string", oneOf: LEGACY_EVENT_TYPES },
    timestamp: { type: "string" },
    actor: { type: "string", optional: true },
    detail: { type: "string", optional: true },
    txHash: { type: "string", optional: true },
  },
};

export const VerificationJobViewContract: ApiContract<VerificationJobView> = {
  name: "VerificationJobView",
  fields: {
    id: { type: "string" },
    uploadId: { type: "string" },
    status: { type: "string", oneOf: VERIFICATION_STATUSES },
    createdAt: { type: "string" },
    startedAt: { type: "string", optional: true },
    completedAt: { type: "string", optional: true },
    error: { type: "string", optional: true },
    failure: { type: "object", optional: true },
    cancelledAt: { type: "string", optional: true },
    result: { type: "object", optional: true },
    queuePosition: { type: "number", nullable: true },
    estimatedWaitMs: { type: "number", nullable: true },
    averageDurationMs: { type: "number", nullable: true },
    traceId: { type: "string", optional: true },
    traceSpanId: { type: "string", optional: true },
  },
};

/**
 * Frontend domain object for a verification record (see
 * `docs/api/verification-results.md`). Nested members are checked against
 * their own contracts, including each timeline event.
 */
export const VerificationRecordContract: ApiContract<VerificationRecord> = {
  name: "VerificationRecord",
  fields: {
    id: { type: "string" },
    title: { type: "string" },
    mediaType: { type: "string", oneOf: RECORD_MEDIA_TYPES },
    status: { type: "string", oneOf: VERIFICATION_STATUSES },
    manifest: { type: "object", shape: ContentManifestContract },
    cert: { type: "object", optional: true, shape: ProvenanceCertContract },
    evidence: { type: "object", optional: true, shape: AttestationEvidenceContract },
    timeline: { type: "array", item: { type: "object", shape: LegacyProvenanceEventContract } },
  },
};

function typeOf(value: unknown): Primitive | "null" | "undefined" | "other" {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  const t = typeof value;
  return t === "string" || t === "number" || t === "boolean" || t === "object" || t === "undefined" ? t : "other";
}

function checkField(path: string, rule: FieldRule, value: unknown): string[] {
  const actual = typeOf(value);
  if (actual === "undefined" && rule.optional) return [];
  if (actual === "null" && rule.nullable) return [];
  if (actual !== rule.type) return [`${path}: expected ${rule.type}, got ${actual}`];
  if (rule.oneOf && !rule.oneOf.includes(value)) {
    return [`${path}: unexpected value ${String(value)}`];
  }
  if (rule.type === "array" && rule.item) {
    return (value as unknown[]).flatMap((element, index) =>
      checkField(`${path}[${index}]`, rule.item as FieldRule, element),
    );
  }
  if (rule.type === "object" && rule.shape) {
    return checkShape(rule.shape, value, path);
  }
  return [];
}

/** Validates `value` against every field rule of a contract shape. */
function checkShape(shape: ContractShape, value: unknown, path: string): string[] {
  if (typeOf(value) !== "object") return [`${path}: expected object, got ${typeOf(value)}`];
  const obj = value as Record<string, unknown>;
  const errors: string[] = [];
  for (const [key, rule] of Object.entries(shape.fields) as [string, FieldRule][]) {
    errors.push(...checkField(`${path}.${key}`, rule, obj[key]));
  }
  return errors;
}

/** Returns a list of contract violations (empty when the payload conforms). */
export function checkContract<T>(contract: ApiContract<T>, value: unknown, path = contract.name): string[] {
  return checkShape(contract, value, path);
}

/** Validates the `{ data }` envelope returned by the API and each item inside it. */
export function checkEnvelope<T>(contract: ApiContract<T>, body: unknown, { list = false } = {}): string[] {
  if (typeOf(body) !== "object" || !("data" in (body as object))) return ["envelope: missing `data`"];
  const data = (body as { data: unknown }).data;
  if (!list) return checkContract(contract, data);
  if (!Array.isArray(data)) return [`envelope.data: expected array, got ${typeOf(data)}`];
  return data.flatMap((item, i) => checkContract(contract, item, `${contract.name}[${i}]`));
}

export function assertContract<T>(contract: ApiContract<T>, value: unknown): asserts value is T {
  const errors = checkContract(contract, value);
  if (errors.length) throw new TypeError(`API contract violation:\n${errors.join("\n")}`);
}
