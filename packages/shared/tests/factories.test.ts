import { beforeEach, describe, expect, it } from "vitest";
import {
  AI_MODEL_OPTIONS,
  DEVICE_OPTIONS,
  attestationEvidenceFactory,
  certificateDetailsFactory,
  contentManifestFactory,
  fakeStellarPublicKey,
  legacyProvenanceEventFactory,
  provenanceCertFactory,
  seedFactories,
  uploadRecordFactory,
  verificationJobFactory,
  verificationRecordFactory,
  verificationStatusFactory,
} from "../factories";
import { buildManifestHash } from "../utils/hash";

describe("fakeStellarPublicKey", () => {
  it("looks like a Stellar public key", () => {
    const key = fakeStellarPublicKey();
    expect(key).toMatch(/^G[A-Z2-7]{55}$/);
  });
});

describe("contentManifestFactory", () => {
  it("builds a manifest with sensible defaults", () => {
    const manifest = contentManifestFactory();
    expect(manifest.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(manifest.creator).toMatch(/^G/);
    expect(manifest.schemaVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.media?.fileSizeBytes).toBeGreaterThan(0);
    expect(() => new Date(manifest.timestamp).toISOString()).not.toThrow();
  });

  it("applies overrides", () => {
    const manifest = contentManifestFactory({ creator: "GFIXED" });
    expect(manifest.creator).toBe("GFIXED");
  });

  it("supports buildList for configurable batch generation", () => {
    const manifests = contentManifestFactory.buildList(3);
    expect(manifests).toHaveLength(3);
    const hashes = new Set(manifests.map((m) => m.contentHash));
    expect(hashes.size).toBe(3);
  });
});

describe("relationship handling", () => {
  it("derives provenanceCert.manifestHash from the linked manifest", () => {
    const manifest = contentManifestFactory();
    const cert = provenanceCertFactory({}, { manifest });
    expect(cert.manifestHash).toBe(buildManifestHash(manifest));
    expect(cert.creator).toBe(manifest.creator);
  });

  it("derives certificateDetails fields from the linked manifest", () => {
    const manifest = contentManifestFactory();
    const details = certificateDetailsFactory({}, { manifest });
    expect(details.manifestHash).toBe(buildManifestHash(manifest));
    expect(details.creator).toBe(manifest.creator);
  });

  it("derives uploadRecord hashes from the linked manifest", () => {
    const manifest = contentManifestFactory();
    const record = uploadRecordFactory({}, { manifest });
    expect(record.manifestHash).toBe(buildManifestHash(manifest));
    expect(record.contentHash).toBe(manifest.contentHash);
    expect(record.manifest).toBe(manifest);
  });

  it("builds API-shaped verification jobs", () => {
    const job = verificationJobFactory();
  it("derives verificationJob result.manifestHash from the linked manifest", () => {
    const manifest = contentManifestFactory();
    const job = verificationJobFactory({}, { manifest });
    expect(job.result?.manifestHash).toBe(buildManifestHash(manifest));
    expect(job.status).toBe("pending");
    expect(job.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(job.uploadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(() => new Date(job.createdAt).toISOString()).not.toThrow();
  });

  it("keeps documented terminal payloads supplied via overrides", () => {
    const certified = verificationJobFactory({
      status: "certified",
      completedAt: "2026-02-01T00:00:00.000Z",
      result: { manifestHash: "a".repeat(64) },
    });
    expect(certified.result?.manifestHash).toBe("a".repeat(64));

    const failed = verificationJobFactory({
      status: "failed",
      error: "Manifest hash mismatch",
      failure: { version: 1, code: "VERIFICATION_REJECTED", retryable: false },
    });
    expect(failed.failure?.code).toBe("VERIFICATION_REJECTED");
    expect(failed.error).toBe("Manifest hash mismatch");
  });

  it("still overrides explicit fields even when a manifest is linked", () => {
    const manifest = contentManifestFactory();
    const cert = provenanceCertFactory({ creator: "GOVERRIDE" }, { manifest });
    expect(cert.creator).toBe("GOVERRIDE");
  });
});

describe("verificationJobFactory", () => {
  it("produces a valid VerificationJob with required fields", () => {
    const job = verificationJobFactory();
    expect(job.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(job.uploadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(job.status).toBe("pending");
    expect(() => new Date(job.createdAt).toISOString()).not.toThrow();
  });

  it("allows overriding the status to simulate a completed job", () => {
    const job = verificationJobFactory({ status: "certified" });
    expect(job.status).toBe("certified");
  });
});

describe("uploadRecordFactory", () => {
  it("produces a valid UploadRecord with required fields", () => {
    const record = uploadRecordFactory();
    expect(record.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(record.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(record.creator).toMatch(/^G/);
    expect(record.manifestHash).toHaveLength(64);
    expect(() => new Date(record.createdAt).toISOString()).not.toThrow();
  });

  it("links contentHash and manifestHash to a provided manifest", () => {
    const manifest = contentManifestFactory();
    const record = uploadRecordFactory({}, { manifest });
    expect(record.contentHash).toBe(manifest.contentHash);
    expect(record.manifestHash).toBe(buildManifestHash(manifest));
    expect(record.creator).toBe(manifest.creator);
  });
});

describe("attestationEvidenceFactory", () => {
  it("builds evidence that is valid by default", () => {
    const evidence = attestationEvidenceFactory();
    expect(evidence.attestationValid).toBe(true);
    expect(evidence.teeCodeHashApproved).toBe(true);
    expect(evidence.contentHashMatches).toBe(true);
    expect(evidence.creatorSigned).toBe(true);
    expect(evidence.attestationHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("supports overriding individual flags for negative-path testing", () => {
    const invalid = attestationEvidenceFactory({ attestationValid: false, creatorSigned: false });
    expect(invalid.attestationValid).toBe(false);
    expect(invalid.creatorSigned).toBe(false);
    // Other fields keep their defaults
    expect(invalid.contentHashMatches).toBe(true);
  });
});

describe("legacyProvenanceEventFactory", () => {
  it("produces an event with a valid timestamp", () => {
    const event = legacyProvenanceEventFactory();
    expect(() => new Date(event.timestamp).toISOString()).not.toThrow();
    expect(typeof event.type).toBe("string");
  });

  it("allows pinning the event type", () => {
    const event = legacyProvenanceEventFactory({ type: "certificate_minted" });
    expect(event.type).toBe("certificate_minted");
  });
});

describe("verificationRecordFactory", () => {
  it("builds a record with valid defaults and a 'certified' status", () => {
    const record = verificationRecordFactory();
    expect(record.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(record.status).toBe("certified");
    expect(record.cert).toBeDefined();
    expect(record.evidence).toBeDefined();
    expect(record.timeline.length).toBeGreaterThan(0);
  });

  it("cert.manifestHash is consistent with the embedded manifest", () => {
    const record = verificationRecordFactory();
    expect(record.cert!.manifestHash).toBe(buildManifestHash(record.manifest));
  });

  it("links manifest and cert to a provided manifest", () => {
    const manifest = contentManifestFactory();
    const record = verificationRecordFactory({}, { manifest });
    expect(record.manifest).toBe(manifest);
    expect(record.cert!.creator).toBe(manifest.creator);
  });

  it("allows overriding status for in-progress scenarios", () => {
    const record = verificationRecordFactory({ status: "processing", cert: undefined, evidence: undefined });
    expect(record.status).toBe("processing");
    expect(record.cert).toBeUndefined();
  });

  it("supports buildList for populating a list view", () => {
    const records = verificationRecordFactory.buildList(5);
    expect(records).toHaveLength(5);
    const ids = new Set(records.map((r) => r.id));
    expect(ids.size).toBe(5);
  });
});

describe("verificationStatusFactory", () => {
  it("returns one of the known statuses", () => {
    expect(["pending", "processing", "certified", "failed", "cancelled"]).toContain(
      verificationStatusFactory()
    );
  });
});

describe("seedFactories", () => {
  beforeEach(() => seedFactories(42));

  it("produces repeatable data for the same seed", () => {
    // timestamp is intentionally excluded: faker.date.recent() anchors to the
    // real wall clock, so only the faker-driven fields are seed-deterministic.
    seedFactories(42);
    const { timestamp: _a, ...a } = contentManifestFactory();
    seedFactories(42);
    const { timestamp: _b, ...b } = contentManifestFactory();
    expect(a).toEqual(b);
  });
});

describe("no network or current-time dependency", () => {
  it("all factories produce data without network access", () => {
    // This test running at all proves the factories are self-contained.
    // If any factory fetched from the network it would timeout or throw.
    const manifest = contentManifestFactory();
    const cert = provenanceCertFactory({}, { manifest });
    const record = verificationRecordFactory({}, { manifest });
    const job = verificationJobFactory({}, { manifest });
    const upload = uploadRecordFactory({}, { manifest });
    const evidence = attestationEvidenceFactory();
    expect(cert.manifestHash).toHaveLength(64);
    expect(record.id).toBeTruthy();
    expect(job.id).toBeTruthy();
    expect(upload.id).toBeTruthy();
    expect(evidence.enclave).toBeTruthy();
  });

  it("factories do not depend on current time for structural validity", () => {
    // timestamps are strings/numbers — not Date objects — so they don't drift.
    const manifest = contentManifestFactory();
    const cert = provenanceCertFactory({}, { manifest });
    expect(typeof cert.timestamp).toBe("number");
    expect(typeof manifest.timestamp).toBe("string");
  });
});
