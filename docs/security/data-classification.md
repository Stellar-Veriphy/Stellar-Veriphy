# Data Classification Guide

This guide defines how provenance data handled by this service is classified, stored, and shared. It applies to all contributors, operators, and integrators. Classification drives encryption, access control, retention, and disclosure decisions across the codebase.

## 1. Classification Categories

Every data element processed by the service falls into one of three categories. When in doubt, classify upward (Sensitive > Confidential > Public).

### 1.1 Public

Data that is intentionally published and safe to disclose to anyone, including unauthenticated users and third parties.

**Concrete examples:**

- Public certificate records and their identifiers (e.g. certificate IDs, issuance timestamps, issuer names)
- On-chain transaction hashes and block references
- Public provenance event types and statuses exposed through the public API
- Published manifest metadata explicitly marked as public
- Aggregate, non-identifying statistics (e.g. total certificates issued)

**Characteristics:** Non-reversible, non-identifying, and already exposed through the public contract surface documented in `docs/api/CONTRACTS.md`.

### 1.2 Confidential

Data that is not intended for public disclosure but is not inherently personal or secret. Exposure would cause business or operational harm but not direct harm to individuals.

**Concrete examples:**

- Internal manifests and draft provenance records not yet published
- Creator identifiers (account IDs, organization IDs, internal user references)
- Internal audit logs and export job metadata
- API keys scoped to internal services (stored as hashes, never plaintext)
- Operational configuration, retention job results, and cleanup reports
- Non-public integration metadata (webhook endpoints, callback URLs)

**Characteristics:** Identifiable to the platform and its operators, but not designed to be exposed externally. Access is limited to authenticated, authorized principals.

### 1.3 Sensitive

Data whose exposure would cause direct harm to individuals or compromise system integrity. This is the highest classification.

**Concrete examples:**

- Personal data (names, email addresses, phone numbers, government identifiers, IP addresses tied to individuals)
- Credentials: passwords, password hashes, session tokens, refresh tokens, signing secrets
- Private keys and key material used for signing or encryption
- Authentication secrets and recovery codes
- Any data subject to consent-based processing or regulatory protection (e.g. GDPR personal data)

**Characteristics:** Must never be logged in plaintext, must be encrypted at rest and in transit, and must be subject to strict access control and short retention.

## 2. Storage Rules

### Product data reference

Public, user-provided, and operational describe where data comes from; they are not interchangeable with its confidentiality level. User submission does not imply permission to publish. Apply the highest classification present to mixed records, exports, and backups until protected fields have been removed.

| Data kind and examples | Classification and access expectations | Retention considerations |
| --- | --- | --- |
| Intentionally published certificates, transaction IDs, public manifests, and ledger wallet addresses | Public only after publication is authorized. Public wallet addresses and content hashes can still identify or link people; do not assume public means anonymous. | Confirmed ledger records are permanent. Off-chain copies follow their store's policy; revocation does not erase ledger history. |
| User-provided drafts, unpublished manifests, uploaded media, and verification evidence | Confidential by default; Sensitive when containing personal data or protected content. Limit access to the submitter and explicitly authorized processing/support roles. Do not place private evidence or bearer download links in public issues or logs. | Browser drafts follow the local-data policy. Backend uploads, sessions, and archives follow configured cleanup rules; certified media can be retained while referenced. Review derived copies and backups as well. |
| User preferences, consent records, wallet associations, and privacy requests | Confidential; Sensitive when identifying an individual. Restrict exports and request handling to the subject and authorized privacy staff. Public wallet activity does not make private associations public. | Apply the browser-data and compliance-trail policies as applicable; record holds and deletion limitations rather than promising immediate removal from every store. |
| Operational logs, traces, error reports, deployment records, and CI artifacts | Confidential by default; Sensitive if containing personal data or secrets. Restrict production access to approved operators/security owners; share only redacted evidence. Public release versions and approved build metadata may be Public. | Configure log expiry in the collecting platform; use environment-specific log limits and workflow artifact retention. Incident/legal holds require a named owner and review date. |
| Service credentials, session tokens, signing secrets, and private keys | Sensitive. Use approved secret storage and narrowly scoped service/operator access. Never include values in image labels, build arguments, logs, fixtures, or release evidence. Wallet private keys remain inside the wallet. | Rotate/revoke under key-management procedures; remove expired copies according to the relevant store policy. Retain identifiers and audit evidence without secret values. |

These are handling requirements, not a claim that every deployment enforces them automatically. For actual stores and retention behavior, use the [legal retention inventory](../legal/data-retention-policy.md), [backend retention runbook](../operations/data-retention.md), and [operational log policy](../deployment/log-retention-and-access.md). The [privacy policy](../legal/privacy-policy.md) describes the browser app; backend deployments must separately inventory their processing and applicable privacy notices. Adding a data category requires an owner, purpose, access decision, storage location, retention/deletion rule, and review of those references before release.

### 2.1 Encryption

| Category | At rest | In transit |
| --- | --- | --- |
| Public | Not required (integrity protection recommended) | TLS required |
| Confidential | Encrypted at rest (database/volume encryption) | TLS required |
| Sensitive | Encrypted at rest with application-level or KMS-managed keys; secrets stored as hashes where verification is the only need | TLS required; no plaintext in logs or error messages |

- Sensitive credentials and private keys must never be persisted in plaintext. Where verification is required, store a salted hash (see credential handling in `backend/src/security/service.ts`).
- Logs and audit records must not contain Sensitive values. Masking is applied by the policy layer in `backend/src/security/policy.ts` before any value is emitted, exported, or returned.

### 2.2 Access Control

- **Public:** Readable by unauthenticated clients through the public contract surface (`docs/api/CONTRACTS.md`).
- **Confidential:** Readable only by authenticated principals with an explicit role/permission grant. Access is enforced at the service layer and recorded in audit logs.
- **Sensitive:** Readable only by the owning subject or a narrowly scoped administrative role. Every access must be audited. Bulk export of Sensitive data requires elevated authorization and is subject to the export controls in `backend/src/security/service.ts`.

The masking and sharing policy in `backend/src/security/policy.ts` is the single source of truth for which fields are redacted for a given caller and classification. Do not bypass it when constructing responses or exports.

### 2.3 Retention Windows

Retention is enforced by the cleanup jobs in `backend/src/maintenance/cleanup.ts` and `backend/src/scripts/retention-cleanup.ts`. The windows below align with those implementations:

| Category | Default retention | Notes |
| --- | --- | --- |
| Public | Indefinite (until superseded or revoked) | Retained for provenance integrity |
| Confidential | Bounded operational window; purged by scheduled cleanup | Audit/export metadata purged per cleanup configuration |
| Sensitive | Shortest window consistent with legal/operational need; purged by scheduled cleanup | Credentials and tokens expire and are purged; personal data removed on erasure request |

- Cleanup jobs must treat Sensitive data first and must not leave residual copies in exports or backups beyond the configured window.
- Any change to retention behavior in `backend/src/maintenance/cleanup.ts` or `backend/src/scripts/retention-cleanup.ts` must be reflected in this table.

## 3. Sharing Rules

### 3.1 What May Be Exposed Publicly

Only **Public** data may be returned to unauthenticated callers or published externally. The public contract surface is defined in `docs/api/CONTRACTS.md`; anything not listed there is not public by default.

### 3.2 Redaction

- **Confidential** data must be redacted or omitted when responding to callers who lack the required permission. Redaction is performed by `backend/src/security/policy.ts`; callers must not implement ad-hoc redaction.
- **Sensitive** data must never appear in public responses, logs, error messages, or audit exports. Where a Sensitive field is structurally required (e.g. a masked identifier), only a non-reversible masked form may be emitted.
- Exports generated by `backend/src/security/service.ts` must apply the same masking policy as live responses and must record the export in the audit log.

### 3.3 Consent and Legal Basis

- Sensitive personal data may be shared only where the data subject has given consent or another lawful basis applies, and only for the purpose for which it was collected.
- Consent records must be retained alongside the data they govern and honored by cleanup jobs (erasure requests must propagate to derived exports and caches).
- Third-party sharing of Confidential or Sensitive data requires an explicit agreement and must be logged.

## 4. Implementation Cross-References

| Concern | Source of truth |
| --- | --- |
| Masking and sharing policy | `backend/src/security/policy.ts` |
| Audit logging and export controls | `backend/src/security/service.ts` |
| Scheduled cleanup behavior | `backend/src/maintenance/cleanup.ts` |
| Retention cleanup script | `backend/src/scripts/retention-cleanup.ts` |
| Public contract surface | `docs/api/CONTRACTS.md` |

## 5. Reporting and Review

- Suspected exposure of Confidential or Sensitive data must be reported per `SECURITY.md`.
- This guide is reviewed whenever classification, masking, export, or retention behavior changes.
