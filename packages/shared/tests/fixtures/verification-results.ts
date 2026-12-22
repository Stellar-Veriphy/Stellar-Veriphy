/**
 * Representative verification-result fixtures.
 *
 * These are explicit, hand-written payloads (not factory randomness) because
 * they document the API contract for verification results: every response
 * variant keeps the fields and types listed in `docs/api/verification-results.md`.
 *
 * Change policy: updating the verification result types or contracts in
 * `packages/shared/contracts/api.ts` requires updating this file and that
 * document in the same change. The test
 * `packages/shared/tests/verificationResults.contract.test.ts` fails otherwise.
 */

import type { VerificationJobView, VerificationRecord } from "../../types";

// ── Verification job views ──────────────────────────────────────────────────

/** Successful (certified) verification response variant. */
export const verificationJobViewSuccess: VerificationJobView = {
  id: "job-1048576",
  uploadId: "upload-1048576",
  status: "certified",
  createdAt: "2026-09-12T06:01:41Z",
  startedAt: "2026-09-12T06:01:43Z",
  completedAt: "2026-09-12T06:03:15Z",
  result: { manifestHash: "3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b" },
  queuePosition: null,
  estimatedWaitMs: null,
  averageDurationMs: 94_000,
};

/** Unsuccessful (failed) verification response variant. */
export const verificationJobViewFailure: VerificationJobView = {
  id: "job-1049002",
  uploadId: "upload-1049002",
  status: "failed",
  createdAt: "2026-09-21T09:30:55Z",
  startedAt: "2026-09-21T09:30:58Z",
  completedAt: "2026-09-21T09:32:11Z",
  error: "Verification did not pass; see the failure payload for the machine-readable reason.",
  failure: { version: 1, code: "VERIFICATION_REJECTED", retryable: false },
  queuePosition: null,
  estimatedWaitMs: null,
  averageDurationMs: 76_000,
};

/** Cancelled verification response variant. */
export const verificationJobViewCancelled: VerificationJobView = {
  id: "job-1049550",
  uploadId: "upload-1049550",
  status: "cancelled",
  createdAt: "2026-10-02T11:04:00Z",
  startedAt: "2026-10-02T11:04:02Z",
  cancelledAt: "2026-10-02T11:05:10Z",
  queuePosition: null,
  estimatedWaitMs: null,
  averageDurationMs: null,
};

// ── Verification records (frontend domain object) ───────────────────────────

/** Successful verification record: certified, with certificate and evidence. */
export const verificationRecordSuccess: VerificationRecord = {
  id: "1048576",
  title: "Harbour at dawn — field photograph",
  mediaType: "image",
  status: "certified",
  manifest: {
    schemaVersion: "1.0.0",
    contentHash: "sha256:9f2c4e1ab7d03e58c6f1a2b94d7e0c3a5b8f61d2e4a7c9b0f3d5e8a1c6b2f4d7",
    creator: "GBZX4TQK7ZJ6QH2VJ3NCW5X4ULFYB7Z6D2MRXK3QW5PEVJ7TL4Y2ANHC",
    timestamp: "2026-09-12T05:42:10Z",
    metadata: {
      device: "Synthetic Camera Model X",
      location: "0.0000, 0.0000",
      aiModel: "None",
    },
    media: {
      fileName: "harbour.jpg",
      fileType: "image/jpeg",
      fileSizeBytes: 4_812_233,
    },
  },
  cert: {
    id: "1048576",
    storageRef: "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    manifestHash: "3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b",
    attestationHash: "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9",
    creator: "GBZX4TQK7ZJ6QH2VJ3NCW5X4ULFYB7Z6D2MRXK3QW5PEVJ7TL4Y2ANHC",
    timestamp: 1_789_192_995,
  },
  evidence: {
    enclave: "AWS Nitro Enclave",
    attestationHash: "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9",
    attestationValid: true,
    teeCodeHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    teeCodeHashApproved: true,
    contentHashMatches: true,
    creatorSigned: true,
  },
  timeline: [
    {
      type: "manifest_created",
      timestamp: "2026-09-12T05:42:10Z",
      actor: "Creator",
      detail: "Manifest generated on capture.",
    },
    {
      type: "certificate_minted",
      timestamp: "2026-09-12T06:03:15Z",
      actor: "Provenance contract",
      txHash: "d4a8f1c7e2b5096a3f8d1c4e7b0a2d5f8c1e4b7a0d3f6c9e2b5a8d1f4c7e0b3a",
    },
  ],
};

/** Unsuccessful verification record: failed, no certificate, failure timeline. */
export const verificationRecordFailure: VerificationRecord = {
  id: "1049002",
  title: "Street interview clip",
  mediaType: "video",
  status: "failed",
  manifest: {
    contentHash: "sha256:8b1a9953c4611296a827abf8c47804d7e6c49c6b8f1a3d5e7c9b2a4f6d8e0c1a",
    creator: "GCLW7RTX3HNB5QZ2MKVJ4PYE6DU8AFSG3KXT5WNRZ7LQ2YBCM4HEV6PJ",
    timestamp: "2026-09-21T09:05:12Z",
    metadata: { device: "Synthetic Smartphone" },
  },
  evidence: {
    enclave: "AWS Nitro Enclave",
    attestationHash: "0a4d55a8d778e5022fab701977c5d840bbc486d0f7c3b1e5a9d2c6f8b4e0a7d3",
    attestationValid: true,
    teeCodeHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    teeCodeHashApproved: true,
    contentHashMatches: false,
    creatorSigned: true,
  },
  timeline: [
    { type: "uploaded", timestamp: "2026-09-21T09:30:47Z", actor: "Creator" },
    {
      type: "verification_failed",
      timestamp: "2026-09-21T09:32:11Z",
      actor: "AWS Nitro Enclave",
      detail: "The uploaded file's hash does not match the manifest.",
    },
  ],
};

/** All response variants, keyed for exhaustive contract checks. */
export const verificationJobViewFixtures = {
  success: verificationJobViewSuccess,
  failure: verificationJobViewFailure,
  cancelled: verificationJobViewCancelled,
} as const;

export const verificationRecordFixtures = {
  success: verificationRecordSuccess,
  failure: verificationRecordFailure,
} as const;
