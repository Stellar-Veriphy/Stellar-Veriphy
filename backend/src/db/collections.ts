import type { ObjectId } from "mongodb";

export const Collections = {
  verifications: "verifications",
  sessions: "verification_sessions",
  sessionsArchive: "verification_sessions_archive",
  jobs: "jobs",
  locks: "locks",
  settings: "settings",
  webhookDeliveries: "webhook_deliveries",
  rateLimitBuckets: "rate_limit_buckets",
  migrationCheckpoints: "migration_checkpoints",
  softDeletedVerifications: "soft_deleted_verifications",
  accessRequests: "access_requests",
  idempotencyKeys: "idempotency_keys",
} as const;

// --- Verifications -----------------------------------------------------------

/** Mirrors VerificationStatus in packages/shared/types. */
export type VerificationStatus = "pending" | "processing" | "certified" | "failed" | "cancelled";

/** A verification request and its on-chain outcome. Never touched by retention cleanup. */
export interface VerificationDoc {
  _id?: ObjectId;
  /** Public id used by GET /api/verify/status/:jobId. */
  jobId: string;
  contentHash: string;
  manifestHash: string;
  /** Stellar public key (G...). */
  creator: string;
  storageRef: string;
  sharingPolicy?: "public" | "private";
  manifest?: Record<string, unknown>;
  evidenceDownloadAllowed?: boolean;
  status: VerificationStatus;
  certId?: string;
  txHash?: string;
  error?: string;
  errorCode?: import("../verification-errors.js").VerificationErrorCode;
  createdAt: Date;
  updatedAt: Date;
  completedAt?: Date;
  cancelledAt?: Date;
  finalizationStartedAt?: Date;
  /**
   * Soft-delete fields. When set the record is hidden from public reads but
   * recoverable by an authorized operator until permanent retention cleanup runs.
   * See docs/operations/soft-delete-recovery.md.
   */
  softDeletedAt?: Date;
  softDeletedBy?: string;
  softDeleteReason?: string;
}

/**
 * Snapshot of a verification stored in `soft_deleted_verifications` at the
 * moment of soft deletion. Kept until permanent retention cleanup removes it.
 * The original record in `verifications` is marked with `softDeletedAt` and
 * hidden from normal reads; this document preserves the full payload for audit
 * and recovery.
 */
export interface SoftDeletedVerificationDoc extends VerificationDoc {
  /** Original `_id` of the verification, stored for recovery look-ups. */
  originalId: ObjectId;
  softDeletedAt: Date;
  softDeletedBy: string;
  softDeleteReason: string;
  /** Set when an authorized operator recovers the record. */
  recoveredAt?: Date;
  recoveredBy?: string;
}

// --- Verification sessions ---------------------------------------------------

/**
 * open      – creator is uploading / editing the manifest
 * submitted – handed off to a verification job (in flight; never auto-cleaned)
 * completed – linked verification reached a terminal state
 * abandoned – creator cancelled
 * expired   – app marked the session expired
 */
export type SessionState = "open" | "submitted" | "completed" | "abandoned" | "expired";

/** Temporary, per-upload working state. Subject to retention cleanup. */
export interface VerificationSessionDoc {
  _id?: ObjectId;
  sessionId: string;
  creator: string;
  state: SessionState;
  verificationJobId?: string;
  /** Reference to a temporary upload in the storage layer, if any. */
  tempUploadRef?: string;
  createdAt: Date;
  lastActivityAt: Date;
}

export interface ArchivedSessionDoc extends VerificationSessionDoc {
  archivedAt: Date;
  archiveReason: "idle" | "completed";
}

// --- Access requests ---------------------------------------------------------

export type AccessRequestState = "pending" | "approved" | "denied";

export interface AccessRequestDoc {
  _id?: ObjectId;
  requestId: string;
  requester: string;
  scope: string;
  reason: string | null;
  resource: string | null;
  state: AccessRequestState;
  createdAt: Date;
  updatedAt: Date;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  reviewNote: string | null;
}

// --- Idempotency -------------------------------------------------------------

/** Stored response for a retried write, unique per (scope, key). */
export interface IdempotencyDoc {
  _id?: ObjectId;
  scope: string;
  key: string;
  requestHash: string;
  response: Record<string, unknown>;
  createdAt: Date;
  expiresAt: Date;
}

// --- Jobs --------------------------------------------------------------------

export const QUEUE_NAMES = ["verification", "indexing", "notification", "reindex"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

// --- Reindexing (#854) -------------------------------------------------------

/**
 * Selective reindex request for verification / provenance data (#854).
 * Exactly one of `verificationIds` or `contentHashes` must be provided.
 */
export interface ReindexJobPayload {
  /** Verification jobIds to refresh. */
  verificationIds?: string[];
  /** Content hashes whose verification/provenance records should be refreshed. */
  contentHashes?: string[];
  /** Operator (or service) that requested the reindex; recorded for auditing. */
  requestedBy: string;
  /** How many records to process per batch; defaults to REINDEX_DEFAULT_BATCH_SIZE. */
  batchSize?: number;
}

export const REINDEX_DEFAULT_BATCH_SIZE = 100;
export const REINDEX_MAX_BATCH_SIZE = 1000;

/**
 * queued    – waiting for a worker (ready when runAt <= now, otherwise delayed for retry backoff)
 * running   – claimed by a worker that sends periodic heartbeats
 * succeeded – finished successfully
 * dead      – failed permanently (attempts exhausted or non-retryable error)
 */
export type JobStatus = "queued" | "running" | "succeeded" | "dead" | "cancelled";

export interface JobErrorEntry {
  attempt: number;
  at: Date;
  workerId: string;
  durationMs: number;
  code: string;
  message: string;
  stack?: string;
}

/** Progress a long-running handler reports via ctx.reportProgress (#781). */
export interface JobProgress {
  /** 0–100, when the handler can estimate it. */
  percent?: number;
  /** Short machine-friendly step name, e.g. "hashing", "anchoring". */
  stage?: string;
  /** Units done / total, e.g. chunks hashed. */
  completed?: number;
  total?: number;
  message?: string;
  updatedAt: Date;
}

export interface JobDoc<P = unknown> {
  _id?: ObjectId;
  queue: QueueName;
  type: string;
  payload: P;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  createdAt: Date;
  updatedAt: Date;
  startedAt?: Date;
  finishedAt?: Date;
  cancelledAt?: Date;
  finalizationStartedAt?: Date;
  lockedBy?: string;
  lockedAt?: Date;
  heartbeatAt?: Date;
  /** Ties a job to the entity it serves (e.g. a verification jobId) for tracing. */
  correlationId?: string;
  lastError?: JobErrorEntry;
  /** Most recent failures, newest last (capped). */
  errorHistory: JobErrorEntry[];
  stalledCount: number;
  manualRetries?: number;
  /** Set when an operator requeues a dead job; restarts its pending age. */
  requeuedAt?: Date;
  /** Per-job attempt timeout; overrides JOB_TIMEOUT_MS. */
  timeoutMs?: number;
  progress?: JobProgress;
  /**
   * Handler-defined resume state saved via ctx.saveCheckpoint. Kept across failed, timed-out and
   * stalled attempts so the next attempt resumes instead of starting over (#781).
   */
  checkpoint?: unknown;
  checkpointAt?: Date;
  /** Attempts that started from a saved checkpoint. */
  resumedCount?: number;
}

// --- Locks -------------------------------------------------------------------

export interface LockDoc {
  _id: string;
  owner: string;
  acquiredAt: Date;
  lockedUntil: Date;
}

// --- Runtime settings --------------------------------------------------------

/** Operator-controlled maintenance flag (#787). Stored as settings/_id="maintenance". */
export interface MaintenanceDoc {
  _id: "maintenance";
  enabled: boolean;
  /** Shown to users; falls back to MAINTENANCE_MESSAGE when unset. */
  message?: string;
  /** Expected end of the window; drives Retry-After and the banner countdown. */
  endsAt?: Date;
  /** Also stop workers from claiming new jobs (in-flight jobs finish normally). */
  pauseJobs: boolean;
  startedAt?: Date;
  updatedAt: Date;
  updatedBy: string;
}

// --- Webhook deliveries (#789) -------------------------------------------------

/**
 * pending   – waiting for its first attempt or a retry (the backing job is queued or running)
 * delivered – the endpoint answered 2xx; never sent again
 * failed    – permanent failure (attempts exhausted or a non-retryable response); needs an operator
 */
export type WebhookDeliveryStatus = "pending" | "delivered" | "failed";

export interface WebhookAttemptEntry {
  attempt: number;
  at: Date;
  durationMs: number;
  /** HTTP status, when the endpoint answered. */
  httpStatus?: number | undefined;
  outcome: "delivered" | "retry" | "failed";
  errorCode?: string;
  error?: string;
}

/** One event sent to one endpoint. Unique per (event, endpoint) via idempotencyKey. */
export interface WebhookDeliveryDoc {
  _id?: ObjectId;
  /** sha256(endpoint + eventId); sent as the Idempotency-Key header. */
  idempotencyKey: string;
  eventId: string;
  eventType: string;
  endpoint: string;
  /** Exact JSON body sent on every attempt, so retries are byte-identical. */
  body: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  maxAttempts: number;
  /** Most recent attempts, newest last (capped). */
  attemptHistory: WebhookAttemptEntry[];
  lastError?: { code: string; message: string; httpStatus?: number | undefined; at: Date };
  jobId?: ObjectId;
  manualRedeliveries?: number;
  /** Set when an operator redelivers a failed event; restarts its pending age. */
  requeuedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  deliveredAt?: Date;
  failedAt?: Date;
}

// --- Contract storage migrations (#973) ---------------------------------------

/**
 * pending   – created but no records processed yet
 * running   – a worker is actively processing records
 * paused    – stopped intentionally; safe to resume later
 * completed – every record in the stage has been processed
 * failed    – stopped on an error; resumable from lastProcessedId
 */
export type MigrationCheckpointStatus =
  | "pending"
  | "running"
  | "paused"
  | "completed"
  | "failed";

/**
 * Resumable progress marker for a staged contract storage migration (#973).
 * Unique per (migrationId, stage). Records are processed in ascending id order; on resume the
 * migration continues after `lastProcessedId` so completed records are never reprocessed.
 */
export interface MigrationCheckpointDoc {
  _id?: ObjectId;
  /** Stable identifier of the migration (e.g. "2024-06-contract-storage-v2"). */
  migrationId: string;
  /** Ordered stage within the migration, e.g. "scan", "rewrite", "verify". */
  stage: string;
  /** Id of the last record successfully processed in this stage; resume continues after it. */
  lastProcessedId?: string;
  /** Marker indicating the stage has fully completed (no further records to process). */
  completedIds?: boolean;
  status: MigrationCheckpointStatus;
  /** Number of records processed so far in this stage (for observability). */
  processedCount?: number;
  startedAt: Date;
  updatedAt: Date;
  completedAt?: Date;
  /** Operator (or service) that started / last advanced the migration; recorded for auditing. */
  operator: string;
  /** Last error observed while running, kept for auditing failed checkpoints. */
  lastError?: { code?: string; message: string; at: Date };
}
