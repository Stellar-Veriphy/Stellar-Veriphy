# Verification results — documented contract

This page documents the fields and types of representative verification
results, for both the job-view payloads returned by the verification API and
the record objects the frontend renders. It is the documentation half of the
contract enforced by:

- types — `packages/shared/types/index.ts` (`VerificationJobView`,
  `VerificationRecord`, `ContentManifest`, `ProvenanceCert`,
  `AttestationEvidence`, `LegacyProvenanceEvent`)
- runtime contracts — `packages/shared/contracts/api.ts`
  (`VerificationJobViewContract`, `VerificationRecordContract`, and the nested
  contracts listed below)
- variant rules — `packages/shared/contracts/invariants.ts`

## Change policy

A change to any type, contract field, enum value or response variant below is
a contract change. It must be made deliberately, in the same change, across:

1. the type definitions and contracts in `packages/shared`,
2. the fixtures in `packages/shared/tests/fixtures/verification-results.ts`,
3. the field tables on this page,
4. the tests in `packages/shared/tests/verificationResults.contract.test.ts`.

The test reads this document and fails when a documented field name is
missing, and the fixtures/tests fail when field types or variants drift, so
an accidental contract change cannot ship silently.

## Response variants

| Variant     | `status`                | Required payload         | Meaning                                                                         |
| ----------- | ----------------------- | ------------------------ | ------------------------------------------------------------------------------- |
| success     | `certified`             | `result`                 | Verification passed and produced a certificate reference.                       |
| failure     | `failed`                | `failure` and/or `error` | Verification ran and did not pass; the reason is machine-readable in `failure`. |
| cancelled   | `cancelled`             | `cancelledAt`            | The request was cancelled before completion.                                    |
| (in flight) | `pending`, `processing` | none                     | No terminal payload exists yet.                                                 |

`verificationResultVariant` in `packages/shared/contracts/invariants.ts`
derives the variant from a view. A terminal status without its documented
payload violates the contract and yields `null` rather than a guessed variant.
`VERIFICATION_TERMINAL_STATUSES` is exactly `certified`, `failed`,
`cancelled`.

## VerificationJobView

| Field               | Type   | Presence | Notes                                                               |
| ------------------- | ------ | -------- | ------------------------------------------------------------------- |
| `id`                | string | required | Verification job identifier.                                        |
| `uploadId`          | string | required | Upload the job verifies.                                            |
| `status`            | string | required | One of `pending`, `processing`, `certified`, `failed`, `cancelled`. |
| `createdAt`         | string | required | ISO 8601 timestamp.                                                 |
| `startedAt`         | string | optional | Set once the worker picks the job up.                               |
| `completedAt`       | string | optional | Set for success and failure variants.                               |
| `error`             | string | optional | Human-readable failure summary (failure variant).                   |
| `failure`           | object | optional | Versioned, machine-readable failure payload.                        |
| `cancelledAt`       | string | optional | Set for the cancelled variant.                                      |
| `result`            | object | optional | Success payload (see below).                                        |
| `queuePosition`     | number | nullable | Queue position while pending, otherwise `null`.                     |
| `estimatedWaitMs`   | number | nullable | Queue wait estimate, otherwise `null`.                              |
| `averageDurationMs` | number | nullable | Rolling average job duration, otherwise `null`.                     |
| `traceId`           | string | optional | Trace context inherited from the upload request.                    |
| `traceSpanId`       | string | optional | Span identifier for the trace context.                              |

Nested payloads:

- `result` — `{ manifestHash: string }`, present on the success variant.
- `failure` — `{ version: number, code: string, retryable: boolean }`, present
  on the failure variant. `code` uses the verification error codes documented
  in [errors.md](./errors.md) (`VERIFICATION_REJECTED`,
  `PROVIDER_TIMEOUT`, …).

## VerificationRecord

Frontend domain object for a resolved verification record.

| Field       | Type   | Presence | Notes                                                                  |
| ----------- | ------ | -------- | ---------------------------------------------------------------------- |
| `id`        | string | required | Record identifier used in shareable links.                             |
| `title`     | string | required | Asset display title.                                                   |
| `mediaType` | string | required | One of `image`, `video`, `audio`, `document`.                          |
| `status`    | string | required | Same enum as the job view.                                             |
| `manifest`  | object | required | Content manifest (see below).                                          |
| `cert`      | object | optional | Minted certificate (see below); absent while pending or after failure. |
| `evidence`  | object | optional | Attestation evidence (see below).                                      |
| `timeline`  | array  | required | Provenance events (see below), oldest first.                           |

### ContentManifest (`manifest`)

| Field           | Type   | Presence |
| --------------- | ------ | -------- |
| `schemaVersion` | string | optional |
| `contentHash`   | string | required |
| `creator`       | string | required |
| `timestamp`     | string | required |
| `metadata`      | object | optional |
| `media`         | object | optional |

### ProvenanceCert (`cert`)

| Field             | Type   | Presence                |
| ----------------- | ------ | ----------------------- |
| `id`              | string | required                |
| `storageRef`      | string | required                |
| `manifestHash`    | string | required                |
| `attestationHash` | string | required                |
| `creator`         | string | required                |
| `owner`           | string | optional                |
| `timestamp`       | number | required (unix seconds) |

### AttestationEvidence (`evidence`)

| Field                 | Type    | Presence |
| --------------------- | ------- | -------- |
| `enclave`             | string  | required |
| `attestationHash`     | string  | required |
| `attestationValid`    | boolean | required |
| `teeCodeHash`         | string  | required |
| `teeCodeHashApproved` | boolean | required |
| `contentHashMatches`  | boolean | required |
| `creatorSigned`       | boolean | required |

### Timeline events (`timeline[]`)

| Field       | Type   | Presence                                                                                                                                         |
| ----------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`      | string | required — one of `manifest_created`, `uploaded`, `verification_requested`, `attestation_generated`, `certificate_minted`, `verification_failed` |
| `timestamp` | string | required (ISO 8601)                                                                                                                              |
| `actor`     | string | optional                                                                                                                                         |
| `detail`    | string | optional                                                                                                                                         |
| `txHash`    | string | optional                                                                                                                                         |

## Representative fixtures

The fixtures live in
`packages/shared/tests/fixtures/verification-results.ts` and cover both the
successful and unsuccessful response variants:

- `verificationJobViewSuccess` — certified job with `result`, `completedAt`.
- `verificationJobViewFailure` — failed job with `failure`, `error`,
  `completedAt`.
- `verificationJobViewCancelled` — cancelled job with `cancelledAt`.
- `verificationRecordSuccess` — certified record with `manifest`, `cert`,
  `evidence` and a two-event `timeline`.
- `verificationRecordFailure` — failed record without `cert`, keeping
  `evidence` and a `verification_failed` timeline event.

All values are synthetic placeholders; they must never be replaced with real
user data.

## Enforcement

`packages/shared/tests/verificationResults.contract.test.ts` asserts that:

- each fixture satisfies its contract, including nested manifest, certificate,
  evidence and timeline member types;
- the `{ data: [...] }` envelope validates for every job-view variant;
- mistyped fields, unknown enum values and broken nested members are reported
  by contract path;
- the variant rules classify the fixtures and reject terminal statuses that
  lack their documented payload;
- this document mentions every contract field name and points at the fixture
  file, so documentation updates ride along with contract changes.
