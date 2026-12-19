# Contract Implementation Documentation

This document explains the architecture, storage layout, cross-contract call patterns, and error handling conventions for the Stellar Veriphy smart contracts.

## Storage Key Conventions

Contracts use the `DataKey` enum to define storage keys. There are two main patterns:

1. **Simple variants**: For singleton values or simple mappings.
   ```rust
   #[contracttype]
   pub enum DataKey {
       Registry,
       Provenance,
       Admin,
   }
   ```

2. **Parameterized variants**: For mappings that require parameters (e.g., addresses, hashes).
   - Using tuple variants: `Provider(Address)` or `TeeHash(BytesN<32>)`
   - Using composite keys: In the provenance contract, tuples like `(symbol_short!("MANI"), manifest_hash)` are used for reverse lookups.

**Temporary vs Persistent Storage**:
- **Temporary storage**: Used for short-lived data with automatic expiration (TTL). Example: Oracle contract stores requests in temporary storage with a TTL of 100 ledgers.
- **Persistent storage**: Used for long-lived data (e.g., configuration, balances, certificates). No automatic expiration.

## TTL Strategy

The Oracle contract implements a TTL strategy for verification requests:
- Constant `REQUEST_TTL_LEDGERS` set to 100 ledgers.
- When storing a request in temporary storage, `extend_ttl` is called with the same value for both threshold and extension.
- This ensures requests are automatically removed after 100 ledgers if not processed.

Other contracts (Registry, Provenance) use persistent storage for their core data and do not implement explicit TTL strategies, as the data is intended to be long-lived.

## Cross-Contract Call Patterns

Contracts interact via synchronous invocations using `Env::invoke_contract` or generated client stubs.

### Oracle → Registry
The Oracle contract makes two types of calls to the Registry contract:
1. **Check TEE hash approval**:
   ```rust
   let registry: Address = env.storage().instance().get(&DataKey::Registry)?;
   let approved: bool = env.invoke_contract(
       &registry,
       &Symbol::new(&env, "is_tee_hash_approved"),
       vec![&env, tee_hash.into()],
   );
   ```
2. **Check provider authorization**:
   ```rust
   let provider_ok: bool = env.invoke_contract(
       &registry,
       &Symbol::new(&env, "is_provider"),
       vec![&env, provider.clone().into()],
   );
   ```

### Registry → Provenance
The Registry contract uses a generated client stub for type-safe cross-contract calls:
1. **Client definition** (in registry/src/lib.rs):
   ```rust
   mod provenance {
       use soroban_sdk::{contractclient, contracttype, Address, Bytes, Env};

       #[contractclient(name = "ProvenanceClient")]
       pub trait ProvenanceContract {
           fn mint(
               env: Env,
               storage_ref: Bytes,
               manifest_hash: Bytes,
               attestation_hash: Bytes,
               to: Address,
           ) -> u64;
       }
   }
   ```
2. **Usage**:
   ```rust
   let provenance_id: Address = env.storage().instance().get(&DataKey::Provenance)?;
   let client = provenance::ProvenanceClient::new(&env, &provenance_id);
   let cert_id = client.mint(&content, &empty, &empty, &owner);
   ```

## Error Enum Conventions

All contracts define errors using the `#[contracterror]` attribute on an enum:
- Derive `Copy, Clone, Debug, Eq, PartialEq` for pattern matching and logging.
- Error discriminants are explicitly numbered (starting from 1) to ensure stability.
- Example from Oracle contract:
  ```rust
  #[contracterror]
  #[derive(Copy, Clone, Debug, Eq, PartialEq)]
  pub enum Error {
      NotInitialized        = 1,
      UnauthorizedSigner    = 2,
      AlreadyInitialized    = 3,
      RegistryNotConfigured = 4,
      TeeNotVerified        = 5,
      ProviderNotRegistered = 6,
  }
  ```
- The Provenance contract returns `Result` from `get_certificate` to avoid panics for expected errors (e.g., `CertificateNotFound`).

## Event Emission Patterns

Contracts emit events using the `#[contractevent]` attribute:
- Define a struct with fields, marking topics with `#[topic]` (up to 4 topics).
- Emit using `.emit(&env)`.
- Example from Provenance contract:
  ```rust
  #[contractevent]
  pub struct CertificateMinted {
      #[topic]
      pub owner: Address,
      #[topic]
      pub certificate_id: u64,
      #[topic]
      pub manifest_hash: String,
  }
  ```
  ```rust
  CertificateMinted {
      owner: to,
      certificate_id: id,
      manifest_hash,
  }
  .emit(&env);
  ```
- The Oracle contract uses a simpler pattern for events (single topic):
  ```rust
  env.events().publish((Symbol::new(&env, "submitted"),), id);
  ```

## Certificate Management Functions

### Issue #172 - Certificate Transfer
The Provenance contract supports transferring certificate ownership:
```rust
pub fn transfer_certificate(
    env: Env,
    certificate_id: u64,
    new_owner: Address,
) -> Result<(), ProvenanceError>
```
- Only the current certificate owner can transfer
- Emits a `CertificateTransferred` event with source and destination addresses
- Transfer history is tracked via incremental counters

### Issue #173 - Certificate Metadata
Certificates can have mutable metadata (display name and description) without altering core verification data:
```rust
pub fn update_metadata(
    env: Env,
    certificate_id: u64,
    display_name: String,
    description: String,
) -> Result<(), ProvenanceError>

pub fn get_metadata(
    env: Env,
    certificate_id: u64,
) -> Result<CertificateMetadata, ProvenanceError>
```
- Only the certificate owner can update metadata
- Hash fields remain immutable
- Version history tracked automatically with `MetadataVersion` entries
- Each update increments the metadata version counter

### Issue #174 - Time-Range Certificate Queries
Retrieve certificates within a time range with pagination support:
```rust
pub fn get_certificates_by_time_range(
    env: Env,
    start_time: u64,
    end_time: u64,
    offset: u32,
    limit: u32,
) -> Vec<(u64, ProvenanceCert)>
```
- Returns results sorted chronologically (newest first)
- Supports pagination via `offset` and `limit` parameters
- Optimized for analytics and reporting use cases

### Issue #175 - Batch Certificate Minting
Mint multiple certificates in a single transaction:
```rust
pub fn mint_batch(
    env: Env,
    storage_refs: Vec<String>,
    manifest_hashes: Vec<String>,
    attestation_hashes: Vec<String>,
    to: Address,
) -> Result<Vec<u64>, ProvenanceError>
```
- Maximum batch size: 50 certificates
- Prevents duplicate manifest hashes within the batch
- Returns all minted certificate IDs
- Emits a single `BatchMinted` event containing all IDs

## Cross-Contract Call Flow Diagram

The following diagram illustrates the typical flow for a verification request from Oracle to Registry to Provenance:

```mermaid
sequenceDiagram
    participant User
    participant Oracle
    participant Registry
    participant Provenance

    User->>Oracle: submit_request(storage_ref, manifest_hash, requester)
    Oracle->>Registry: is_tee_hash_approved(tee_hash)
    Registry-->>Oracle: approval result
    Oracle->>Registry: is_provider(provider_key)
    Registry-->>Oracle: provider result
    alt both checks pass
        Oracle->>Provenance: mint(storage_ref, manifest_hash, attestation_hash, to)
        Provenance-->>Oracle: certificate_id
        Oracle-->>User: request ID
    else
        Oracle-->>User: error (unauthorized, invalid TEE, etc.)
    end
```

Note: The actual flow may vary based on the specific function being called (e.g., `verify_attestation` in Oracle involves both TEE and provider checks before proceeding).

Post-minting operations (transfer, metadata updates, queries, batch operations) are called directly on the Provenance contract and do not require Oracle or Registry involvement.

## Contract Upgrade and Migration Limitations

None of the deployed contracts (Registry, Provenance, Oracle) support in-place upgrades. Soroban contracts are immutable once deployed: the contract code and its `DataKey` storage layout are fixed at deployment time. There is no admin-gated `upgrade` entry point, no proxy/implementation indirection, and no storage migration hook in any of the three contracts. Any documentation, script, or operator runbook that implies otherwise is incorrect.

### Registry

- **In-place upgrade:** Not supported. The deployed Registry contract address and its code cannot be replaced.
- **Storage layout:** `DataKey` variants (including `Registry`, `Provenance`, `Admin`, and parameterized variants such as `Provider(Address)` and `TeeHash(BytesN<32>)`) are fixed for the lifetime of the deployed instance. Adding, removing, or renumbering variants requires a new deployment.
- **Supported recovery/migration:** Deploy a new Registry contract instance, initialize it with the desired admin and configuration, and re-register providers and approved TEE hashes. Consumers (including the Oracle contract) must be pointed at the new Registry address by deploying a new Oracle instance configured with that address — the Oracle's stored `DataKey::Registry` value cannot be mutated in place.
- **Unsupported:** Mutating the stored Registry address on an existing Oracle instance, copying storage between contract instances via an on-chain migration function, or "hot-swapping" Registry code behind a stable address.

### Provenance

- **In-place upgrade:** Not supported. Certificate data, metadata versions, transfer history, and reverse-lookup keys are bound to the deployed contract instance.
- **Storage layout:** Certificate records, `MetadataVersion` entries, and composite reverse-lookup keys (e.g. `(symbol_short!("MANI"), manifest_hash)`) are fixed. Certificate IDs are monotonic per instance and are not portable across instances.
- **Supported recovery/migration:** Deploy a new Provenance contract instance and re-mint certificates from the original source data (storage references, manifest hashes, attestation hashes) using `mint` or `mint_batch`. Ownership and metadata can then be re-applied via `transfer_certificate` and `update_metadata`. Note that re-minting produces new certificate IDs and new mint timestamps; historical IDs and time-range query results from the old instance are not preserved.
- **Unsupported:** Exporting/importing raw storage between instances through a contract function, preserving original certificate IDs across deployments, or retroactively rewriting immutable hash fields.

### Oracle

- **In-place upgrade:** Not supported. The Oracle contract code, its `Error` discriminants, and its stored `DataKey::Registry` / `DataKey::Provenance` addresses are fixed at deployment.
- **Storage layout:** In-flight verification requests live in temporary storage with a TTL of `REQUEST_TTL_LEDGERS` (100 ledgers) and expire automatically; they are not migrated. Persistent configuration is likewise bound to the instance.
- **Supported recovery/migration:** Deploy a new Oracle instance, initialize it with the current Registry and Provenance addresses, and resume submitting new requests. Requests that were pending in the old instance at cutover are not recoverable and must be resubmitted by the requester.
- **Unsupported:** Re-pointing an existing Oracle instance at a different Registry or Provenance address, replaying or transferring pending temporary-storage requests, or upgrading error/event definitions in place.

### Deployment and Recovery Guidance

- Treat every contract deployment as a new, independent instance. Record the deployed contract IDs (Registry, Provenance, Oracle) and the initialization parameters alongside the deployment transaction so a replacement instance can be configured identically.
- Recovery from a defect or a required layout change is always: deploy new instance(s) → initialize → re-populate state through public entry points → update off-chain clients and any dependent contract configuration by deploying dependent instances that reference the new addresses.
- Do not assume any admin key can upgrade code, alter storage keys, or migrate state on-chain. Admin authority is limited to the configuration functions exposed by each contract (e.g. registering providers/TEE hashes, setting the Registry/Provenance addresses at initialization).
- Off-chain indexers and integrators should key records by contract ID in addition to certificate/request IDs, since IDs are only unique within a single deployed instance.
## Storage Layout Review Checklist

Use this checklist whenever a pull request touches persistent or temporary storage in any contract. The goal is to catch compatibility breaks and unintended cost increases before they reach a deployed contract.

### 1. `DataKey` Enum Changes
- [ ] Were any `DataKey` variants **added**? Confirm the new variant does not collide with an existing key or an in-flight migration.
- [ ] Were any `DataKey` variants **removed**? Removal orphans existing ledger entries; confirm the data is intentionally abandoned and documented.
- [ ] Were any variants **reordered**? Soroban serializes enum variants by index, so reordering silently reinterprets existing entries. Reordering is a breaking change unless the enum is not yet deployed.
- [ ] Were explicit discriminants preserved? Prefer explicit numbering (as done for `#[contracterror]` enums) so future insertions cannot shift existing keys.
- [ ] Do parameterized variants (`Provider(Address)`, `TeeHash(BytesN<32>)`, composite tuples) keep the same parameter types and order?

### 2. Persistent Value Layout
- [ ] Were any fields **added, removed, or reordered** in a `#[contracttype]` struct stored in persistent storage? Field order affects serialization; appended fields with defaults are safer than insertions.
- [ ] Were any field **types changed** (e.g., `u32` → `u64`, `String` → `Bytes`)? Type changes make existing entries undecodable.
- [ ] Are new fields optional or defaulted so that entries written by the previous contract version still deserialize?
- [ ] Do any new fields change the meaning of existing fields (semantic drift)?

### 3. Storage Entry Inventory
- [ ] List every **added** persistent entry and its expected cardinality (singleton vs. per-user/per-certificate mapping).
- [ ] List every **added** temporary entry and confirm its TTL is set on write.
- [ ] List every **removed** persistent or temporary entry and confirm no code path still reads it.
- [ ] Confirm new entries are written under keys that cannot be confused with existing keys (e.g., no reuse of a retired variant).

### 4. TTL Strategy
- [ ] If temporary storage is used, is `extend_ttl` called with both threshold and extension values, as in the Oracle contract's `REQUEST_TTL_LEDGERS`?
- [ ] Were any TTL constants changed? Shorter TTLs can expire live data; longer TTLs increase rent.
- [ ] Are persistent entries that are read frequently extended appropriately, or is the lack of extension intentional and documented?

### 5. Migration and Upgrade Path
- [ ] Is there a migration function or lazy-migration read path for entries written by the previous version?
- [ ] Does the migration handle partially migrated state (some entries old, some new) idempotently?
- [ ] Is the migration bounded in work per invocation (no unbounded loops over all entries in a single transaction)?
- [ ] Is the migration reversible or is a rollback plan documented?
- [ ] Are old keys cleaned up after migration, or is their retention documented?

### 6. Storage Cost Implications
- [ ] Estimate the **entry size growth** for the largest expected values (e.g., metadata strings, batch results) and confirm it stays within acceptable limits.
- [ ] Estimate the **rent impact**: added persistent entries and larger values increase rent; confirm the contract's balance can cover it.
- [ ] Confirm no per-call write amplifies storage (e.g., rewriting a large mapping entry on every call).
- [ ] Confirm temporary entries are actually removed or expired rather than accumulating.

### Escalation Criteria: When a Deeper Audit Is Required

Escalate to a deeper storage audit (beyond normal code review) if **any** of the following apply:

- Any change to the **type or layout** of an existing persistent key or value (enum reordering, struct field reorder/removal, field type change).
- **Removal** of a persistent entry or `DataKey` variant that may exist in deployed state.
- Addition of **migration logic** or a lazy-migration read path.
- Changes to **TTL constants** or the TTL strategy for existing entries.
- A significant increase in **entry size or entry count** that could affect rent or transaction resource limits.

A deeper audit entails:

1. **Upgrade rehearsal**: deploy the new contract version against a copy of mainnet/testnet state (or a representative snapshot) and exercise read paths for pre-existing entries.
2. **State snapshot comparison**: capture storage before and after the upgrade and diff keys, value sizes, and TTLs to confirm only intended changes occurred.
3. **Migration verification**: run the migration to completion, verify idempotency by re-running it, and confirm old keys are handled as documented.
4. **Cost check**: measure rent and resource usage before and after, and confirm the contract balance covers the new footprint.
5. **Rollback check**: confirm the previous version can still read state if the upgrade is reverted, or document why it cannot.

