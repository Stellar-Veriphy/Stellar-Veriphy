# Staging-to-production promotion checklist

Copy this checklist into the release record. Record the release version, full source commit, staging and production image digests, evidence links, operator, approver, and deployment time. An unchecked required item blocks promotion; record any emergency exception through the [staging sign-off procedure](../deployment/staging-signoff.md).

## Staging: validate the candidate

- [ ] The release gate and [release assurance](../security/release-assurance.md) evidence pass for the candidate revision; record the exact image digest and its [metadata](../../RELEASE.md#container-image-metadata).
- [ ] Use isolated staging databases, storage, credentials, and Stellar testnet contracts. Use synthetic data; do not copy production data or secrets into staging.
- [ ] Review the [environment reference](../deployment/environment-reference.md): API origins, network/passphrase, RPC endpoints, contract IDs, provider settings, secret references, feature flags, and enabled health dependencies match staging.
- [ ] Frontend `/api/health/ready` and backend `/health/live` and `/health/ready` return 200. Inspect dependency health and externally routed `/api/health`; a passing container probe alone is insufficient because it disables the RPC check.
- [ ] Open the home page, connect a testnet wallet, read an existing certificate, submit a synthetic verification, and confirm completion and the resulting certificate. Record expected and actual results in the [staging sign-off](../deployment/staging-signoff.md).
- [ ] Rehearse rollback and complete [rollback verification](rollback-checklist.md#3-verify-after-rollback), including data compatibility checks. Record evidence and any limitations.

## Production: prepare and approve

- [ ] Confirm the approved release revision and image digest. Promote the tested digest where configuration permits; never select a mutable `latest` tag as release evidence.
- [ ] Review production configuration separately: production origins/TLS, mainnet network and contract IDs, production providers, isolated data stores, secret-store references, access controls, and disabled mocks. Never reuse staging credentials or testnet addresses.
- [ ] Compare all `NEXT_PUBLIC_*` values: they are compiled into the browser bundle. If production needs different values, build a production-configured image from the same approved revision, record its distinct digest and configuration differences, and validate that artifact before routing production traffic. Runtime environment changes cannot rewrite the bundle.
- [ ] Complete the [migration checklist](release-data-migration-checklist.md) for schema or indexed-data changes, or record why it is not applicable. Record backup/restore evidence and approval for any potential loss of post-deployment writes.
- [ ] Identify the previous healthy image digest, compatible configuration/secret versions, contract IDs, schema version, and backup ID. Confirm artifacts and still-valid credentials are accessible throughout the rollback window.
- [ ] Record rollback triggers, decision owner, rollback window, observation period (at least 15 minutes), and approved error-rate/latency thresholds against a captured baseline. Confirm on-call coverage and obtain the release approver's sign-off.

## Production: deploy and verify

- [ ] Deploy the approved digest using the environment's deployment procedure; record the deployment run and active version. Do not run staging reset, seed, or testnet funding actions in production.
- [ ] Repeat the application and dependency health checks above through production routing. Confirm the served release and intended network/contract configuration match the record.
- [ ] Open the home page and read/verify a known public certificate. Use only an explicitly approved production canary for wallet signing or new verification; record its cost, persistent data, and expected result. Otherwise retain staging write-flow evidence and record the production write-check limitation.
- [ ] Observe errors, latency, dependency status, and queue processing for the agreed period. If a threshold or critical flow fails, stop promotion and use the [rollback checklist](rollback-checklist.md).
- [ ] Record final operator/approver sign-off and evidence, or the incident and rollback outcome, before closing the release.
