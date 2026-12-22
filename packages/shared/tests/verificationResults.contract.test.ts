/**
 * Contract tests for representative verification results.
 *
 * They pin two things:
 * 1. Every documented response variant keeps its documented fields and types
 *    (including nested manifest / certificate / evidence / timeline members).
 * 2. Contract changes are deliberate: the fixtures in
 *    `tests/fixtures/verification-results.ts` and the field tables in
 *    `docs/api/verification-results.md` must be updated together with the
 *    types and contracts, or this file fails.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  AttestationEvidenceContract,
  ContentManifestContract,
  LegacyProvenanceEventContract,
  ProvenanceCertContract,
  VerificationJobViewContract,
  VerificationRecordContract,
  checkContract,
  checkEnvelope,
} from "../contracts/api";
import {
  VERIFICATION_TERMINAL_STATUSES,
  isTerminalVerificationStatus,
  verificationResultVariant,
} from "../contracts/invariants";
import {
  verificationJobViewCancelled,
  verificationJobViewFailure,
  verificationJobViewFixtures,
  verificationJobViewSuccess,
  verificationRecordFailure,
  verificationRecordFixtures,
  verificationRecordSuccess,
} from "./fixtures/verification-results";

const DOC_URL = new URL("../../../docs/api/verification-results.md", import.meta.url);

/** Copy with the given keys removed — models a payload omitting optional fields. */
function omitKeys<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Omit<T, K> {
  const copy: Partial<T> = { ...value };
  for (const key of keys) delete copy[key];
  return copy as Omit<T, K>;
}

describe("verification job view contract — documented response variants", () => {
  it("accepts the successful (certified) fixture with its result payload", () => {
    expect(checkContract(VerificationJobViewContract, verificationJobViewSuccess)).toEqual([]);
  });

  it("accepts the unsuccessful (failed) fixture with failure and error payloads", () => {
    expect(checkContract(VerificationJobViewContract, verificationJobViewFailure)).toEqual([]);
  });

  it("accepts the cancelled fixture with its cancelledAt payload", () => {
    expect(checkContract(VerificationJobViewContract, verificationJobViewCancelled)).toEqual([]);
  });

  it("accepts every variant inside a `{ data: [...] }` envelope", () => {
    const body = { data: Object.values(verificationJobViewFixtures) };
    expect(checkEnvelope(VerificationJobViewContract, body, { list: true })).toEqual([]);
  });

  it("reports mistyped and unknown-enum fields by contract path", () => {
    const badResult = { ...verificationJobViewSuccess, result: "ok" };
    expect(checkContract(VerificationJobViewContract, badResult)).toContain(
      "VerificationJobView.result: expected object, got string"
    );

    const badStatus = { ...verificationJobViewSuccess, status: "done" };
    expect(checkContract(VerificationJobViewContract, badStatus)).toContain(
      "VerificationJobView.status: unexpected value done"
    );
  });
});

describe("verification record contract — nested field types", () => {
  it("accepts the successful record fixture end to end", () => {
    expect(checkContract(VerificationRecordContract, verificationRecordSuccess)).toEqual([]);
  });

  it("accepts the unsuccessful record fixture (no certificate, failed timeline)", () => {
    expect(checkContract(VerificationRecordContract, verificationRecordFailure)).toEqual([]);
  });

  it("validates nested manifest members by contract path", () => {
    const brokenManifest = {
      ...verificationRecordSuccess,
      manifest: { ...verificationRecordSuccess.manifest, creator: 7 },
    };
    expect(checkContract(VerificationRecordContract, brokenManifest)).toContain(
      "VerificationRecord.manifest.creator: expected string, got number"
    );
  });

  it("validates certificate, evidence and timeline members by contract path", () => {
    const brokenCert = {
      ...verificationRecordSuccess,
      cert: { ...verificationRecordSuccess.cert, timestamp: "not-a-number" },
    };
    expect(checkContract(VerificationRecordContract, brokenCert)).toContain(
      "VerificationRecord.cert.timestamp: expected number, got string"
    );

    const brokenEvidence = {
      ...verificationRecordSuccess,
      evidence: { ...verificationRecordSuccess.evidence, attestationValid: "yes" },
    };
    expect(checkContract(VerificationRecordContract, brokenEvidence)).toContain(
      "VerificationRecord.evidence.attestationValid: expected boolean, got string"
    );

    const brokenTimeline = {
      ...verificationRecordSuccess,
      timeline: [{ type: "unknown_event", timestamp: 42 }],
    };
    const errors = checkContract(VerificationRecordContract, brokenTimeline);
    expect(errors).toContain("VerificationRecord.timeline[0].type: unexpected value unknown_event");
    expect(errors).toContain(
      "VerificationRecord.timeline[0].timestamp: expected string, got number"
    );
  });

  it("rejects unknown media types and statuses on records", () => {
    expect(
      checkContract(VerificationRecordContract, {
        ...verificationRecordSuccess,
        mediaType: "dataset",
      })
    ).toContain("VerificationRecord.mediaType: unexpected value dataset");
    expect(
      checkContract(VerificationRecordContract, { ...verificationRecordSuccess, status: "done" })
    ).toContain("VerificationRecord.status: unexpected value done");
  });

  it("checks nested contracts directly for manifest, cert, evidence and events", () => {
    expect(checkContract(ContentManifestContract, verificationRecordSuccess.manifest)).toEqual([]);
    expect(checkContract(ProvenanceCertContract, verificationRecordSuccess.cert!)).toEqual([]);
    expect(checkContract(AttestationEvidenceContract, verificationRecordSuccess.evidence!)).toEqual(
      []
    );
    for (const event of verificationRecordSuccess.timeline) {
      expect(checkContract(LegacyProvenanceEventContract, event)).toEqual([]);
    }
  });
});

describe("verification result variant invariants", () => {
  it("classifies each documented fixture variant", () => {
    expect(verificationResultVariant(verificationJobViewSuccess)).toBe("success");
    expect(verificationResultVariant(verificationJobViewFailure)).toBe("failure");
    expect(verificationResultVariant(verificationJobViewCancelled)).toBe("cancelled");
  });

  it("returns null when a terminal status lacks its documented payload", () => {
    expect(verificationResultVariant(omitKeys(verificationJobViewSuccess, ["result"]))).toBeNull();
    expect(
      verificationResultVariant(omitKeys(verificationJobViewFailure, ["failure", "error"]))
    ).toBeNull();
    expect(
      verificationResultVariant(omitKeys(verificationJobViewCancelled, ["cancelledAt"]))
    ).toBeNull();
  });

  it("returns null for non-terminal statuses", () => {
    expect(
      verificationResultVariant({ ...verificationJobViewSuccess, status: "pending" })
    ).toBeNull();
    expect(
      verificationResultVariant({ ...verificationJobViewSuccess, status: "processing" })
    ).toBeNull();
  });

  it("treats certified, failed and cancelled as the terminal statuses", () => {
    expect([...VERIFICATION_TERMINAL_STATUSES]).toEqual(["certified", "failed", "cancelled"]);
    expect(isTerminalVerificationStatus("certified")).toBe(true);
    expect(isTerminalVerificationStatus("pending")).toBe(false);
  });
});

describe("contract documentation stays in sync", () => {
  const doc = readFileSync(DOC_URL, "utf8");

  const contractsToDocument = [
    VerificationJobViewContract,
    VerificationRecordContract,
    ContentManifestContract,
    ProvenanceCertContract,
    AttestationEvidenceContract,
    LegacyProvenanceEventContract,
  ];

  it("documents every contract field name", () => {
    const missing: string[] = [];
    for (const contract of contractsToDocument) {
      for (const field of Object.keys(contract.fields)) {
        const pattern = new RegExp(`\\b${field}\\b`);
        if (!pattern.test(doc)) missing.push(`${contract.name}.${field}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("points at the fixture file that must change with the contract", () => {
    expect(doc).toContain("packages/shared/tests/fixtures/verification-results.ts");
    expect(doc).toContain("verificationResults.contract.test.ts");
  });

  it("documents the fixture variants this file asserts", () => {
    for (const variant of ["success", "failure", "cancelled"] as const) {
      expect(Object.keys(verificationJobViewFixtures)).toContain(variant);
    }
    for (const variant of ["success", "failure"] as const) {
      expect(Object.keys(verificationRecordFixtures)).toContain(variant);
    }
  });
});
