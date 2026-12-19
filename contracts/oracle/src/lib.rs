#![no_std]

//! # StellarVeriphy — Oracle Contract
//!
//! Manages **verification request lifecycles** and oracle provider
//! registration for the StellarVeriphy platform.
//!
//! ## Workflow
//!
//! 1. A creator submits a verification request via [`submit_request`],
//!    providing a content hash, manifest hash, storage reference, and an
//!    optional TEE attestation proof.
//! 2. The contract selects the next eligible oracle provider using a
//!    round-robin algorithm that skips suspended or recently failed nodes.
//! 3. The assigned provider fetches the media, runs verification inside a
//!    TEE enclave, and calls [`verify_attestation`] with an Ed25519 signature
//!    over the attestation payload.
//! 4. The oracle contract validates the signature against the provider's
//!    registered key, confirms the TEE code hash is approved in the
//!    [`RegistryContract`], then calls `provenance_client.mint` to issue
//!    an on-chain certificate.
//!
//! ## Provider management
//!
//! Oracle providers must:
//! - Be registered via [`add_provider`].
//! - Stake at least [`MINIMUM_STAKE`] stroops (≈ 10 XLM).
//! - Maintain an SLA compliance rate above [`SLA_SUSPENSION_THRESHOLD`] % or
//!   they are automatically suspended.
//!
//! ## Circuit breaker
//!
//! The contract administrator can pause all new request submissions via the
//! circuit-breaker flag.  In-flight requests are not affected.
//!
//! ## Verification policy governance (#792)
//!
//! Verification policy — request TTLs, the expiration warning threshold and
//! provider SLA targets — is changed only by the *policy authority*: the
//! address set with [`set_policy_governance`], or the admin while none is set.
//! Every change bumps [`get_policy_version`] and emits a `policy_changed`
//! event. The pause circuit breaker stays with the admin so incidents can be
//! handled without waiting on governance. See
//! `docs/security/verification-policy-governance.md`.
//!
//! ## Storage model
//!
//! | Key pattern | Storage type | Lifetime |
//! |---|---|---|
//! | `DataKey::Admin` | `instance` | contract lifetime |
//! | `DataKey::Request(id)` | `persistent` | until archived / TTL |
//! | `DataKey::Provider(addr)` | `persistent` | until removed |
//! | `DataKey::ProviderStake(addr)` | `persistent` | until withdrawn |
//! | `DataKey::ProviderSLA(addr)` | `persistent` | rolling window |
//!
//! ## Events
//!
//! Every externally consumed event is documented in
//! `docs/registry_events.md` (topic symbol, data layout and field meanings).
//! Event names and payload shapes are part of the contract's public
//! interface: they are pinned by `event_compat_tests` and by the interface
//! compatibility baseline checked in CI (`scripts/check-contract-compat.mjs`).
//! Renaming an event or changing its payload is a breaking change and
//! requires updating the baseline and the event reference in the same PR.
//!
//! ## Example (off-chain SDK call)
//!
//! ```ignore
//! // Submit a new verification request
//! let request_id = oracle_client.submit_request(
//!     &env,
//!     &content_hash,
//!     &manifest_hash,
//!     &storage_ref,
//!     None,              // attestation_proof (supplied by provider later)
//!     &Priority::Normal,
//!     &ContentComplexity::Simple,
//! );
//! ```

#![no_std]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, vec, Address, Bytes, BytesN, Env, String,
    Symbol, Vec,
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MINIMUM_STAKE: u128 = 1_000_000_000; // 1 billion stroops (10 XLM)
const WITHDRAWAL_COOLDOWN_LEDGERS: u32 = 7200; // ~1 hour
const ARCHIVAL_THRESHOLD_LEDGERS: u32 = 1000; // archive after 1000 ledgers
const DEFAULT_REQUEST_TTL_LEDGERS: u32 = 100;
const DEFAULT_EXPIRATION_WARNING_LEDGERS: u32 = 20;
// SLA suspension threshold: providers below this compliance % are auto-suspended
const SLA_SUSPENSION_THRESHOLD: u32 = 70;
// Load balancing: max consecutive failures before a provider is skipped
const MAX_RECENT_FAILURES: u32 = 5;
// Load balancing: how many ledgers to consider a provider "recently failed"
const FAILURE_COOLDOWN_LEDGERS: u32 = 500;
// #668 — trust score model (weights sum to 100; prior pulls small samples to 80%)
const TRUST_PRIOR_BPS: u64 = 8_000;
const TRUST_PRIOR_WEIGHT: u64 = 20;
const TRUST_WEIGHT_OUTCOME: u64 = 35;
const TRUST_WEIGHT_DISPUTE: u64 = 25;
const TRUST_WEIGHT_SLA: u64 = 20;
const TRUST_WEIGHT_STAKE: u64 = 20;
const TRUST_FAULT_PENALTY_BPS: u32 = 2_500;
const TRUST_OPEN_PENALTY_BPS: u32 = 500;
const TRUST_SUSPENDED_MULTIPLIER: u32 = 40;
/// Only the most recent disputes are inspected to bound read costs.
const TRUST_MAX_DISPUTES_SCANNED: u32 = 100;
// #671 — cap on anchored evidence packages per dispute
const MAX_EVIDENCE_ANCHORS: u32 = 50;

// ---------------------------------------------------------------------------
// Event topic symbols
//
// #1071 — Event names are part of the externally consumed contract interface.
// They are centralised here so the emitted symbols, the event reference in
// `docs/registry_events.md`, and the compatibility baseline cannot drift
// apart. Changing any value below is a breaking interface change.
// ---------------------------------------------------------------------------

/// Emitted by `pause`. Data: `admin: Address`.
pub const EVENT_PAUSE: &str = "pause";
/// Emitted by `unpause`. Data: `admin: Address`.
pub const EVENT_UNPAUSE: &str = "unpause";
/// Emitted by `add_provider`. Data: `provider: Address`.
pub const EVENT_PROVIDER_ADDED: &str = "provider_added";
/// Emitted by `remove_provider`. Data: `provider: Address`.
pub const EVENT_PROVIDER_REMOVED: &str = "provider_removed";
/// Emitted by `deposit_stake`. Data: `(provider: Address, amount: u128)`.
pub const EVENT_STAKE_DEPOSITED: &str = "stake_deposited";
/// Emitted by `initiate_withdrawal`. Data: `(provider: Address, amount: u128)`.
pub const EVENT_WITHDRAWAL_INITIATED: &str = "withdrawal_initiated";
/// Emitted by `slash_stake` / `resolve_dispute`. Data: `(provider: Address, slashed: u128)`.
pub const EVENT_STAKE_SLASHED: &str = "stake_slashed";
/// Emitted by `get_next_available_provider`. Data: `(provider: Address, reputation: u32)`.
pub const EVENT_PROVIDER_SELECTED: &str = "provider_selected";
/// Emitted by `file_dispute`. Data: `(dispute_id: u64, request_id: u64, provider: Address, requester: Address)`.
pub const EVENT_DISPUTE_FILED: &str = "dispute_filed";
/// Emitted by `resolve_dispute`. Data: `(dispute_id: u64, provider: Address, resolution: DisputeResolution, reputation_penalty: u32)`.
pub const EVENT_DISPUTE_RESOLVED: &str = "dispute_resolved";
/// Emitted by `dismiss_dispute`. Data: `(dispute_id: u64, provider: Address, requester: Address)`.
pub const EVENT_DISPUTE_DISMISSED: &str = "dispute_dismissed";
/// Emitted by `anchor_dispute_evidence`. Data: `(dispute_id: u64, package_hash: BytesN<32>, submitter: Address)`.
pub const EVENT_DISPUTE_EVIDENCE_ANCHORED: &str = "dispute_evidence_anchored";
/// Emitted by `authorize_delegate`. Data: `(principal: Address, delegate: Address)`.
pub const EVENT_DELEGATE_AUTHORIZED: &str = "delegate_authorized";
/// Emitted by `revoke_delegate`. Data: `principal: Address`.
pub const EVENT_DELEGATE_REVOKED: &str = "delegate_revoked";
/// Emitted by `set_policy_governance`. Data: `(previous: Address, governance: Address)`.
pub const EVENT_POLICY_GOV_SET: &str = "policy_gov_set";
/// Emitted by policy-changing calls. Topics: `(policy_changed, policy)`.
/// Data: `(version: u32, authority: Address)`.
pub const EVENT_POLICY_CHANGED: &str = "policy_changed";
/// Emitted by `check_expiration_warning`. Data: `(request_id: u64, remaining_ledgers: u32)`.
pub const EVENT_EXPIRING_SOON: &str = "expiring_soon";
/// Emitted by `cancel_request`. Data: `request_id: u64`.
pub const EVENT_CANCELLED: &str = "cancelled";
/// Emitted by `submit_batch_request`. Data: `ids: Vec<u64>`.
pub const EVENT_BATCH_SUBMITTED: &str = "batch_submitted";
/// Emitted by `archive_old_requests`. Data: `request_id: u64`.
pub const EVENT_ARCHIVED: &str = "archived";
/// Emitted by `record_verification` on a breached SLA target.
/// Topics: `(sla_violation, provider)`. Data: `(metric: Symbol, actual: u32, target: u32)`.
pub const EVENT_SLA_VIOLATION: &str = "sla_violation";
/// Emitted by `record_verification` when a provider is auto-suspended.
/// Data: `(provider: Address, compliance_percent: u32)`.
pub const EVENT_PROVIDER_AUTO_SUSPENDED: &str = "provider_auto_suspended";
/// Emitted by `create_pending_request`. Data: `(request_id: u64, fee: u64)`.
pub const EVENT_SUBMITTED: &str = "submitted";
/// Emitted by `add_request_comment`. Topics: `(request_comment, request_id, requester)`.
/// Data: `(comment: String, timestamp: u64)`.
pub const EVENT_REQUEST_COMMENT: &str = "request_comment";
/// Emitted by `remove_request_comment`. Data: `request_id: u64`.
pub const EVENT_COMMENT_REMOVED: &str = "comment_removed";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Error {
    /// The contract has not been initialized.
    /// Occurs when calling functions that require contract setup before `init` has been executed.
    NotInitialized = 1,

    /// The attestation or signature was not signed by an authorized provider.
    /// Occurs in `verify_attestation` if the provider public key does not match or is unauthorized.
    UnauthorizedSigner = 2,

    /// The contract has already been initialized.
    /// Occurs when `init` is invoked more than once.
    AlreadyInitialized = 3,

    /// The registry contract is not configured in instance storage.
    /// Occurs during cross-contract calls to the registry if the registry address is missing.
    RegistryNotConfigured = 4,

    /// The TEE (Trusted Execution Environment) measurement/hash is unverified.
    /// Occurs when the provided `tee_hash` is not approved in the registry.
    TeeNotVerified = 5,

    /// The specified oracle provider is not registered in the contract.
    /// Occurs when querying, configuring, or recording metrics for an unregistered provider.
    ProviderNotRegistered = 6,

    /// The batch verification request exceeds the maximum allowed batch size.
    /// Occurs in `submit_batch_request` when submitting more items than permitted.
    BatchSizeExceeded = 7,

    /// The verification request with the specified ID was not found.
    /// Occurs when querying, canceling, or resolving a non-existent or expired request ID.
    RequestNotFound = 8,

    /// The caller is not authorized to perform the operation.
    /// Occurs when an administrative or owner action is called without proper permissions.
    Unauthorized = 9,

    /// The request or entity is in an invalid state for the attempted operation.
    /// Occurs when attempting to cancel, verify, or resolve a request that is not in `Pending` state.
    InvalidState = 10,

    /// The provider stake is insufficient.
    /// Occurs when depositing less than `MINIMUM_STAKE` or attempting to withdraw more than staked.
    InsufficientStake = 11,

    /// No stake found for the specified provider.
    /// Occurs when initiating a withdrawal or slashing stake for a provider without a stake record.
    NoStake = 12,

    /// The withdrawal cooldown period has not elapsed yet.
    /// Occurs when attempting to complete a stake withdrawal before `WITHDRAWAL_COOLDOWN_LEDGERS` passes.
    WithdrawalCooldown = 13,

    /// The oracle contract operations are currently paused by the administrator.
    /// Occurs when attempting to submit requests while the circuit breaker is active.
    ContractPaused = 14,

    /// The oracle provider is currently suspended due to SLA violations.
    /// Occurs when attempting operations with a provider whose compliance fell below `SLA_SUSPENSION_THRESHOLD`.
    ProviderSuspended = 15,

    /// Pricing configuration has not been set for the provider.
    /// Occurs in `estimate_cost` when the provider has no configured `ProviderPricing`.
    PricingNotSet = 16,

    /// No eligible oracle provider is available to process the request.
    /// Occurs in `get_next_available_provider` when all providers are unregistered, failed, or cooldown active.
    NoAvailableProvider = 17,

    /// The dispute with the specified ID was not found.
    /// Occurs when attempting to retrieve, resolve, or dismiss a non-existent dispute ID.
    DisputeNotFound = 18,

    /// The dispute has already been resolved or dismissed.
    /// Occurs when attempting to resolve or dismiss an already-finalized dispute.
    DisputeAlreadyResolved = 19,

    /// The provided TTL configuration values are invalid.
    /// Occurs in `update_ttl_config` if any TTL parameter (default, high, or low priority) is 0.
    InvalidTTL = 20,

    /// The provided expiration warning threshold is invalid.
    /// Occurs in `update_warning_threshold` if the ledger threshold is set to 0.
    InvalidThreshold = 21,

    /// #453 — The caller is not the currently-authorized delegate for the principal.
    /// Occurs in `submit_request_as_delegate` if `delegate` doesn't match the
    /// principal's stored delegate (or none was ever authorized).
    NotAuthorizedDelegate = 22,

    /// #792 — Verification policy governance is already held by this address.
    /// Occurs in `set_policy_governance` when handing governance to the current holder.
    PolicyGovernanceUnchanged = 23,
}

// ---------------------------------------------------------------------------
// Storage keys
// #439 — deduplicated and compacted: each variant appears exactly once.
// Variants that only ever hold a single scalar use small fixed-size names to
// keep the on-chain serialisation compact.
// ---------------------------------------------------------------------------

#[contracttype]
pub enum DataKey {
    // ── singleton config (instance storage) ──────────────────────────────
    Registry,
    Provenance,
    Admin,
    Paused,
    RoundRobinIndex,
    NextRequestId,
    LastArchivalLedger,
    RequestTTL,
    ExpirationWarningLedgers,
    NextDisputeId,
    /// #792 — address allowed to change verification policy; admin when unset.
    PolicyGovernance,
    /// #792 — incremented on every verification policy change.
    PolicyVersion,
    // ── per-provider (persistent storage) ────────────────────────────────
    Provider(Address),
    ProviderList,
    ProviderStake(Address),
    ProviderWithdrawalCooldown(Address),
    ProviderMetrics(Address),
    ProviderLastFailureLedger(Address),
    ProviderSLA(Address),
    ProviderSuspended(Address),
    ProviderPricing(Address),
    // ── per-request (temporary storage) ──────────────────────────────────
    Request(u64),
    RequestExpiresAtLedger(u64),
    RequestsByState(RequestState),
    ArchivedRequest(u64),
    // ── dispute tracking ──────────────────────────────────────────────────
    Dispute(u64),
    DisputesByProvider(Address),
    // ── #453 request delegation (persistent storage) ───────────────────────
    /// Principal address → the delegate address currently authorized to
    /// submit verification requests on their behalf.
    Delegate(Address),
    /// Request ids submitted on behalf of a principal via delegation.
    DelegatedRequestsByPrincipal(Address),
    // ── #671 dispute evidence anchoring (persistent storage) ──────────────
    /// Dispute id → ordered list of evidence package hashes anchored for it.
    DisputeEvidence(u64),
}

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RequestState {
    Pending,
    Verified,
    Rejected,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Priority {
    Low,
    Normal,
    High,
    Urgent,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ContentComplexity {
    Simple,
    Moderate,
    Complex,
}

// ---------------------------------------------------------------------------
// Core structs
// ---------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DisputeState {
    Open,
    Resolved,
    Dismissed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DisputeResolution {
    ProviderFault,
    RequesterFault,
    Inconclusive,
    NoFault,
    /// Not yet resolved.
    Pending,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct VerificationRequest {
    pub storage_ref: Bytes,
    pub manifest_hash: Bytes,
    pub requester: Address,
    pub state: RequestState,
    pub priority: Priority,
    // #449 — Optional comments/notes for context during verification
    pub comment: Option<String>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct RequestWithId {
    pub id: u64,
    pub request: VerificationRequest,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PaginatedRequests {
    pub requests: Vec<RequestWithId>,
    pub total_count: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct AttestationData {
    pub provider: Address,
    pub tee_hash: BytesN<32>,
    pub signature: BytesN<64>,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ProviderStakeInfo {
    pub amount: u128,
    pub withdrawal_cooldown_until: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ArchivedRequest {
    pub request: VerificationRequest,
    pub archived_at_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct AggregatedRequest {
    pub primary_id: u64,
    pub member_ids: Vec<u64>,
    pub manifest_hash: Bytes,
    pub total_fee: u128,
}

// ---------------------------------------------------------------------------
// SLA structs  (Feature 1)
// ---------------------------------------------------------------------------

/// Target and actual performance metrics for a single provider.
/// All percentage fields are in the range [0, 100].
/// `actual_response_time` is the rolling average in seconds.
/// `actual_uptime` and `actual_success_rate` are percentages (0–100).
#[contracttype]
#[derive(Clone, Debug)]
pub struct ProviderSLA {
    // ── Targets ────────────────────────────────────────────────────────────
    /// Maximum acceptable average response time (seconds).
    pub target_response_time_seconds: u32,
    /// Minimum uptime percentage the provider must maintain.
    pub target_uptime_percentage: u32,
    /// Minimum success rate the provider must maintain.
    pub target_success_rate: u32,

    // ── Actuals ────────────────────────────────────────────────────────────
    /// Rolling average response time (seconds) based on recent verifications.
    pub actual_response_time: u32,
    /// Measured uptime percentage over the tracking window.
    pub actual_uptime: u32,
    /// Measured verification success rate over the tracking window.
    pub actual_success_rate: u32,

    // ── Counters used to compute actuals ───────────────────────────────────
    pub total_requests: u64,
    pub successful: u64,
    pub total_response_sum: u64,
}

/// SLA compliance summary returned to callers.
#[contracttype]
#[derive(Clone, Debug)]
pub struct SLACompliance {
    pub response_time_ok: bool,
    pub uptime_ok: bool,
    pub success_rate_ok: bool,
    /// Overall compliance percentage (0–100): fraction of targets met × 100.
    pub compliance_percent: u32,
    pub suspended: bool,
}

// ---------------------------------------------------------------------------
// Cost estimation structs  (Feature 2)
// ---------------------------------------------------------------------------

/// Per-provider pricing configuration.
/// All amounts are in stroops (1 XLM = 10_000_000 stroops).
#[contracttype]
#[derive(Clone, Debug)]
pub struct ProviderPricing {
    /// Base cost for a standard verification.
    pub base_fee_stroops: u128,
    /// Extra cost added per KB of content (0 to disable).
    pub per_kb_fee_stroops: u128,
}

/// Detailed cost breakdown returned by `estimate_cost`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct CostEstimate {
    pub base_fee: u128,
    pub size_fee: u128,
    pub priority_fee: u128,
    pub complexity_fee: u128,
    pub total: u128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct TTLConfig {
    pub default_ttl: u32,
    pub high_priority_ttl: u32,
    pub low_priority_ttl: u32,
}

/// Tracks verification performance metrics for a provider.
/// Used by the weighted/round-robin selection algorithm.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ProviderMetrics {
    pub total_verifications: u64,
    pub successful_verifications: u64,
    pub failed_verifications: u64,
    /// Ledger sequence of the last recorded activity.
    pub last_activity: u64,
}

/// Dispute record filed against a provider or about a verification result.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Dispute {
    pub id: u64,
    pub request_id: u64,
    pub provider: Address,
    pub requester: Address,
    pub reason: Bytes,
    pub state: DisputeState,
    pub resolution: DisputeResolution,
    pub filed_at_ledger: u32,
    pub resolved_at_ledger: Option<u32>,
    /// Reputation penalty applied (in basis points, e.g. 500 = 5%).
    pub reputation_penalty: u32,
}

/// #671 — An evidence package hash anchored against a dispute. The package
/// itself lives off-chain; anchoring makes later tampering detectable.
#[contracttype]
#[derive(Clone, Debug)]
pub struct EvidenceAnchor {
    /// SHA-256 of the canonical evidence package.
    pub package_hash: BytesN<32>,
    pub submitter: Address,
    pub anchored_at_ledger: u32,
}

/// #668 — On-chain provider trust score. All components are basis points
/// (0–10_000). Mirrors a subset of the off-chain model in
/// `packages/shared/scoring/providerTrust.ts`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct ProviderTrustScore {
    pub score_bps: u32,
    /// 0 = untrusted, 1 = low, 2 = medium, 3 = high.
    pub tier: u32,
    pub outcome_bps: u32,
    pub dispute_bps: u32,
    pub sla_bps: u32,
    pub stake_bps: u32,
    pub total_verifications: u64,
    pub provider_fault_disputes: u32,
    pub open_disputes: u32,
    pub suspended: bool,
}

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

#[contract]
pub struct OracleContract;

#[contractimpl]
impl OracleContract {
    // -----------------------------------------------------------------------
    // Initialisation
    // -----------------------------------------------------------------------

    pub fn init(
        env: Env,
        registry: Address,
        provenance: Address,
        admin: Address,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Registry, &registry);
        env.storage()
            .instance()
            .set(&DataKey::Provenance, &provenance);
        env.storage().instance().set(&DataKey::Admin, &admin);

        let default_config = TTLConfig {
            default_ttl: DEFAULT_REQUEST_TTL_LEDGERS,
            high_priority_ttl: 200,
            low_priority_ttl: 50,
        };
        env.storage()
            .instance()
            .set(&DataKey::RequestTTL, &default_config);
        env.storage().instance().set(
            &DataKey::ExpirationWarningLedgers,
            &DEFAULT_EXPIRATION_WARNING_LEDGERS,
        );
        Ok(())
    }

    // -----------------------------------------------------------------------
    // Pause / unpause
    // -----------------------------------------------------------------------

    pub fn pause(env: Env) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)?;
        admin.require_auth();
        env.storage().instance().set(&DataKey::Paused, &true);
        env.events()
            .publish((Symbol::new(&env, EVENT_PAUSE),), admin);
        Ok(())
    }

    pub fn unpause(env: Env) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)?;
        admin.require_auth();
        env.storage().instance().remove(&DataKey::Paused);
        env.events()
            .publish((Symbol::new(&env, EVENT_UNPAUSE),), admin);
        Ok(())
    }

    pub fn is_paused(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&DataKey::Paused)
            .unwrap_or(false)
    }

    // -----------------------------------------------------------------------
    // Provider registry
    // -----------------------------------------------------------------------

    pub fn add_provider(env: Env, provider: Address) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .persistent()
            .set(&DataKey::Provider(provider.clone()), &true);

        // Maintain a global provider list for round-robin iteration
        let mut list: Vec<Address> = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderList)
            .unwrap_or(vec![&env]);
        // Only add if not already present
        let mut found = false;
        for i in 0..list.len() {
            if list.get(i).unwrap() == provider {
                found = true;
                break;
            }
        }
        if !found {
            list.push_back(provider.clone());
            env.storage()
                .persistent()
                .set(&DataKey::ProviderList, &list);
        }
        env.events()
            .publish((Symbol::new(&env, EVENT_PROVIDER_ADDED),), provider);
        Ok(())
    }

    pub fn remove_provider(env: Env, provider: Address) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .persistent()
            .remove(&DataKey::Provider(provider.clone()));

        // Remove from provider list
        let list: Vec<Address> = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderList)
            .unwrap_or(vec![&env]);
        let mut new_list: Vec<Address> = vec![&env];
        for i in 0..list.len() {
            let p = list.get(i).unwrap();
            if p != provider {
                new_list.push_back(p);
            }
        }
        env.storage()
            .persistent()
            .set(&DataKey::ProviderList, &new_list);
        env.events()
            .publish((Symbol::new(&env, EVENT_PROVIDER_REMOVED),), provider);
        Ok(())
    }

    pub fn is_provider(env: Env, provider: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Provider(provider))
            .unwrap_or(false)
    }

    // -----------------------------------------------------------------------
    // Staking
    // -----------------------------------------------------------------------

    pub fn deposit_stake(env: Env, provider: Address, amount: u128) -> Result<(), Error> {
        provider.require_auth();
        if amount < MINIMUM_STAKE {
            return Err(Error::InsufficientStake);
        }
        let current: ProviderStakeInfo = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderStake(provider.clone()))
            .unwrap_or(ProviderStakeInfo {
                amount: 0,
                withdrawal_cooldown_until: 0,
            });
        let stake_info = ProviderStakeInfo {
            amount: current.amount.saturating_add(amount),
            withdrawal_cooldown_until: current.withdrawal_cooldown_until,
        };
        env.storage()
            .persistent()
            .set(&DataKey::ProviderStake(provider.clone()), &stake_info);
        env.events().publish(
            (Symbol::new(&env, EVENT_STAKE_DEPOSITED),),
            (provider, amount),
        );
        Ok(())
    }

    pub fn initiate_withdrawal(env: Env, provider: Address, amount: u128) -> Result<(), Error> {
        provider.require_auth();
        let stake_info: ProviderStakeInfo = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderStake(provider.clone()))
            .ok_or(Error::NoStake)?;
        if stake_info.amount < amount {
            return Err(Error::InsufficientStake);
        }
        let current_ledger = env.ledger().sequence();
        let cooldown_until = current_ledger + WITHDRAWAL_COOLDOWN_LEDGERS;
        let updated = ProviderStakeInfo {
            amount: stake_info.amount.saturating_sub(amount),
            withdrawal_cooldown_until: cooldown_until,
        };
        env.storage()
            .persistent()
            .set(&DataKey::ProviderStake(provider.clone()), &updated);
        env.storage().persistent().set(
            &DataKey::ProviderWithdrawalCooldown(provider.clone()),
            &(cooldown_until, amount),
        );
        env.events().publish(
            (Symbol::new(&env, EVENT_WITHDRAWAL_INITIATED),),
            (provider, amount),
        );
        Ok(())
    }

    pub fn complete_withdrawal(env: Env, provider: Address) -> Result<u128, Error> {
        provider.require_auth();
        let (cooldown_until, amount): (u32, u128) = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderWithdrawalCooldown(provider.clone()))
            .ok_or(Error::NoStake)?;
        if env.ledger().sequence() < cooldown_until {
            return Err(Error::WithdrawalCooldown);
        }
        env.storage()
            .persistent()
            .remove(&DataKey::ProviderWithdrawalCooldown(provider));
        Ok(amount)
    }

    pub fn get_provider_stake(env: Env, provider: Address) -> u128 {
        env.storage()
            .persistent()
            .get(&DataKey::ProviderStake(provider))
            .map(|s: ProviderStakeInfo| s.amount)
            .unwrap_or(0u128)
    }

    pub fn slash_stake(env: Env, provider: Address, amount: u128) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)?;
        admin.require_auth();
        let stake_info: ProviderStakeInfo = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderStake(provider.clone()))
            .ok_or(Error::NoStake)?;
        let slashed = if stake_info.amount >= amount {
            amount
        } else {
            stake_info.amount
        };
        let updated = ProviderStakeInfo {
            amount: stake_info.amount.saturating_sub(slashed),
            withdrawal_cooldown_until: stake_info.withdrawal_cooldown_until,
        };
        env.storage()
            .persistent()
            .set(&DataKey::ProviderStake(provider.clone()), &updated);
        env.events()
            .publish((Symbol::new(&env, EVENT_STAKE_SLASHED),), (provider, slashed));
        Ok(())
    }

    // -----------------------------------------------------------------------
    // Provider metrics (used by load-balancing algorithm)
    // -----------------------------------------------------------------------

    /// Record a successful verification by a provider.
    pub fn record_verification_success(env: Env, provider: Address) {
        let mut m: ProviderMetrics = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderMetrics(provider.clone()))
            .unwrap_or(ProviderMetrics {
                total_verifications: 0,
                successful_verifications: 0,
                failed_verifications: 0,
                last_activity: 0,
            });
        m.total_verifications = m.total_verifications.saturating_add(1);
        m.successful_verifications = m.successful_verifications.saturating_add(1);
        m.last_activity = env.ledger().timestamp();
        env.storage()
            .persistent()
            .set(&DataKey::ProviderMetrics(provider), &m);
    }

    /// Record a failed verification by a provider.
    pub fn record_verification_failure(env: Env, provider: Address) {
        let mut m: ProviderMetrics = env
            .storage()
            .persistent()
            .get(&DataKey::ProviderMetrics(provider.clone()))
            .unwrap_or(ProviderMetrics {
                total_verifications: 0,
                successful_verifications: 0,
                failed_verifications: 0,
                last_activity: 0,
            });
        m.total_verifications = m.total_verifications.saturating_add(1);
        m.failed_verifications = m.f