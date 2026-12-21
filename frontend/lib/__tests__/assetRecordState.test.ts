/**
 * Unit tests for asset record availability states (`lib/asset-record-state.ts`)
 * and the sample lookup outcomes that exercise them (`lib/sample-records.ts`).
 *
 * Pins the routing/UX contract: missing, inaccessible and unavailable records
 * each get distinct, privacy-safe messaging with a recovery path, and blocked
 * lookups never expose record payloads.
 */

import { ApiClientError } from "@/lib/api/client";
import {
  ASSET_RECORD_STATE_COPY,
  assetRecordStateMetadata,
  classifyAssetRecordState,
} from "@/lib/asset-record-state";
import { INACCESSIBLE_SAMPLE_ID, lookupRecord,UNAVAILABLE_SAMPLE_ID } from "@/lib/sample-records";

function errorWithCode(code: string): ApiClientError {
  return new ApiClientError({
    code: code as ApiClientError["code"],
    message: "synthetic error",
    status: 500,
    retryable: false,
  });
}

describe("classifyAssetRecordState", () => {
  it("maps NOT_FOUND to the missing state", () => {
    expect(classifyAssetRecordState(errorWithCode("NOT_FOUND"))).toBe("missing");
  });

  it("maps access-denied codes to the inaccessible state", () => {
    for (const code of ["FORBIDDEN", "UNAUTHENTICATED", "ACCESS_DENIED", "SESSION_EXPIRED"]) {
      expect(classifyAssetRecordState(errorWithCode(code))).toBe("inaccessible");
    }
  });

  it("maps transient codes to the unavailable state", () => {
    for (const code of [
      "SERVICE_UNAVAILABLE",
      "UPSTREAM_TIMEOUT",
      "RATE_LIMITED",
      "NETWORK_ERROR",
      "PROVIDER_TIMEOUT",
      "PROVIDER_UNAVAILABLE",
    ]) {
      expect(classifyAssetRecordState(errorWithCode(code))).toBe("unavailable");
    }
  });

  it("defaults unknown failures to unavailable, never to missing", () => {
    expect(classifyAssetRecordState(errorWithCode("INTERNAL_ERROR"))).toBe("unavailable");
    expect(classifyAssetRecordState(new Error("boom"))).toBe("unavailable");
    expect(classifyAssetRecordState(undefined)).toBe("unavailable");
  });
});

describe("ASSET_RECORD_STATE_COPY", () => {
  const states = Object.keys(ASSET_RECORD_STATE_COPY).sort();

  it("covers exactly the three blocked states", () => {
    expect(states).toEqual(["inaccessible", "missing", "unavailable"]);
  });

  it("gives every state distinct messaging and at least one recovery action", () => {
    const headings = new Set<string>();
    const titles = new Set<string>();
    for (const state of states) {
      const copy = ASSET_RECORD_STATE_COPY[state as keyof typeof ASSET_RECORD_STATE_COPY];
      headings.add(copy.heading);
      titles.add(copy.metadataTitle);
      expect(copy.message.length).toBeGreaterThan(0);
      expect(copy.actions.length).toBeGreaterThan(0);
      for (const action of copy.actions) {
        expect(action.href.startsWith("/")).toBe(true);
        expect(action.label.length).toBeGreaterThan(0);
      }
    }
    expect(headings.size).toBe(states.length);
    expect(titles.size).toBe(states.length);
  });

  it("keeps blocked outcome pages out of search indexes", () => {
    for (const state of states) {
      const copy = ASSET_RECORD_STATE_COPY[state as keyof typeof ASSET_RECORD_STATE_COPY];
      expect(copy.indexable).toBe(false);
      const metadata = assetRecordStateMetadata(state as keyof typeof ASSET_RECORD_STATE_COPY);
      expect(metadata.robots).toEqual({ index: false, follow: false });
      expect(metadata.title).toBe(copy.metadataTitle);
      expect(metadata.description.length).toBeGreaterThan(0);
    }
  });

  it("echoes identifiers only for the missing state", () => {
    expect(ASSET_RECORD_STATE_COPY.missing.includeIdentifier).toBe(true);
    expect(ASSET_RECORD_STATE_COPY.inaccessible.includeIdentifier).toBe(false);
    expect(ASSET_RECORD_STATE_COPY.unavailable.includeIdentifier).toBe(false);
  });

  it("never embeds record details or interpolation placeholders in state copy", () => {
    for (const state of states) {
      const copy = ASSET_RECORD_STATE_COPY[state as keyof typeof ASSET_RECORD_STATE_COPY];
      const serialized = JSON.stringify(copy);
      expect(serialized).not.toContain("${");
      expect(serialized).not.toContain("{{");
      expect(serialized).not.toContain("creator");
      expect(serialized).not.toContain("contentHash");
      expect(serialized).not.toContain("attestation");
    }
  });
});

describe("lookupRecord outcome states", () => {
  it("resolves available records by id and by partial content hash", () => {
    const byId = lookupRecord("1048576");
    expect(byId.state).toBe("available");
    if (byId.state === "available") expect(byId.record.id).toBe("1048576");

    const byHash = lookupRecord("9f2c4e1a");
    expect(byHash.state).toBe("available");
  });

  it("classifies the restricted fixture as inaccessible without a record payload", () => {
    const outcome = lookupRecord(INACCESSIBLE_SAMPLE_ID);
    expect(outcome.state).toBe("inaccessible");
    expect("record" in outcome).toBe(false);
  });

  it("classifies the degraded fixture as unavailable without a record payload", () => {
    const outcome = lookupRecord(UNAVAILABLE_SAMPLE_ID);
    expect(outcome.state).toBe("unavailable");
    expect("record" in outcome).toBe(false);
  });

  it("classifies unknown identifiers as missing", () => {
    expect(lookupRecord("does-not-exist").state).toBe("missing");
  });
});
