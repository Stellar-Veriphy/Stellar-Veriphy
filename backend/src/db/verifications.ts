import type { Db, Filter } from "mongodb";
import type { Config } from "../config.js";
import { TtlCache } from "../lib/cache.js";
import type { Logger } from "../lib/logger.js";
import { Collections, type IdempotencyDoc, type VerificationDoc, type VerificationStatus } from "./collections.js";

const MAX_PAGE_SIZE = 100;

/** Only what the status endpoint returns; keeps the hot path's documents small. */
const STATUS_PROJECTION = {
  _id: 0,
  jobId: 1,
  status: 1,
  certId: 1,
  txHash: 1,
  error: 1,
  errorCode: 1,
  createdAt: 1,
  updatedAt: 1,
  completedAt: 1,
  cancelledAt: 1,
} as const;

/**
 * Every verification read goes through here so each query shape maps to exactly one index
 * in src/db/indexes.ts. Add a matching index (and doc entry) before adding a new query.
 *
 * Idempotency: write requests may carry an `Idempotency-Key` header. Records are stored in the
 * `idempotencyKeys` collection, which has a unique index on `{ scope, key }` (see
 * src/db/indexes.ts). A retried submission with the same key returns the original response
 * instead of creating a duplicate verification document.
 */
export class VerificationRepository {
  constructor(private readonly db: Db) {}

  private get col() {
    return this.db.collection<VerificationDoc>(Collections.verifications);
  }

  private get idempotencyCol() {
    return this.db.collection<IdempotencyDoc>(Collections.idempotencyKeys);
  }

  /** Index: jobId_unique */
  getStatus(jobId: string) {
    return this.col.findOne({ jobId, softDeletedAt: { $exists: false } }, { projection: STATUS_PROJECTION });
  }

  /** Index: contentHash_createdAt */
  findLatestByContentHash(contentHash: string) {
    return this.col.findOne({ contentHash, softDeletedAt: { $exists: false } }, { sort: { createdAt: -1 } });
  }

  /**
   * Index: creator_createdAt. Keyset pagination: pass the last item's createdAt as `before`
   * instead of using skip(), which scans and discards every skipped document.
   */
  listByCreator(creator: string, { limit = 20, before }: { limit?: number; before?: Date | undefined } = {}) {
    const filter: Filter<VerificationDoc> = { creator, softDeletedAt: { $exists: false } };
    if (before) filter.createdAt = { $lt: before };
    return this.col
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), MAX_PAGE_SIZE))
      .toArray();
  }

  /** Index: status_updatedAt — e.g. requests stuck in "processing". */
  findStale(status: VerificationStatus, olderThan: Date, limit = 100) {
    return this.col
      .find({ status, updatedAt: { $lt: olderThan } })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .toArray();
  }

  /** Index: certId_unique */
  findByCertId(certId: string) {
    return this.col.findOne({ certId, softDeletedAt: { $exists: false } });
  }

  /** Index: jobId_unique — bulk load for selective reindexing. */
  findByIds(jobIds: string[], limit = MAX_PAGE_SIZE) {
    if (jobIds.length === 0) return Promise.resolve([]);
    return this.col
      .find({ jobId: { $in: jobIds.slice(0, limit) } })
      .limit(Math.min(Math.max(limit, 1), MAX_PAGE_SIZE))
      .toArray();
  }

  /** Index: contentHash_createdAt — bulk load for selective reindexing. */
  findByContentHashes(contentHashes: string[], limit = MAX_PAGE_SIZE) {
    if (contentHashes.length === 0) return Promise.resolve([]);
    return this.col
      .find({ contentHash: { $in: contentHashes.slice(0, limit) } })
      .limit(Math.min(Math.max(limit, 1), MAX_PAGE_SIZE))
      .toArray();
  }

  /**
   * Index: jobId_unique. Rewrites the verification/provenance fields for one record during a
   * reindex. Only the supplied fields are touched; `updatedAt` is always bumped. Returns the
   * updated document, or null when the record no longer exists.
   */
  refresh(
    jobId: string,
    fields: Partial<Pick<VerificationDoc, "status" | "certId" | "txHash" | "error" | "errorCode" | "completedAt">>,
  ) {
    const $set: Record<string, unknown> = { updatedAt: new Date() };
    for (const key of ["status", "certId", "txHash", "error", "errorCode", "completedAt"] as const) {
      if (fields[key] !== undefined) $set[key] = fields[key];
    }
    return this.col.findOneAndUpdate({ jobId, status: { $ne: "cancelled" } }, { $set }, { returnDocument: "after" });
  }

  /** Convenience wrapper for status-only refreshes. */
  updateStatus(jobId: string, status: VerificationStatus, extra: { certId?: string; txHash?: string; error?: string; errorCode?: NonNullable<VerificationDoc["errorCode"]> } = {}) {
    return this.refresh(jobId, { status, ...extra });
  }

  /** Index: scope_key_unique — looks up a previously stored idempotent response. */
  findIdempotencyRecord(scope: string, key: string) {
    return this.idempotencyCol.findOne({ scope, key });
  }

  /**
   * Index: scope_key_unique. Persists the response for an idempotency key. Uses an upsert so a
   * concurrent retry that raced the first insert does not fail; the unique index guarantees only
   * one record per (scope, key) exists.
   */
  async saveIdempotencyRecord(
    scope: string,
    key: string,
    requestHash: string,
    response: Record<string, unknown>,
    ttlMs: number,
  ) {
    const now = new Date();
    await this.idempotencyCol.updateOne(
      { scope, key },
      {
        $setOnInsert: {
          scope,
          key,
          requestHash,
          response,
          createdAt: now,
          expiresAt: new Date(now.getTime() + ttlMs),
        },
      },
      { upsert: true },
    );
  }

  /**
   * Creates a verification document idempotently. When an idempotency record already exists for
   * (scope, key) it is returned instead of inserting a duplicate; otherwise the supplied `insert`
   * callback creates the document and its response is persisted under the key.
   */
  async createVerificationIdempotent<T extends Record<string, unknown>>(opts: {
    scope: string;
    key: string;
    requestHash: string;
    ttlMs: number;
    insert: () => Promise<T>;
  }): Promise<{ response: T; replayed: boolean }> {
    const existing = await this.findIdempotencyRecord(opts.scope, opts.key);
    if (existing) {
      return { response: existing.response as T, replayed: true };
    }
    const response = await opts.insert();
    await this.saveIdempotencyRecord(opts.scope, opts.key, opts.requestHash, response, opts.ttlMs);
    return { response, replayed: false };
  }
}

type StatusResult = NonNullable<Awaited<ReturnType<VerificationRepository["getStatus"]>>>;
type VerificationResult = NonNullable<Awaited<ReturnType<VerificationRepository["findLatestByContentHash"]>>>;

/** Statuses that never change again, so their status/certificate documents are safe to cache longer. */
const TERMINAL_STATUSES: readonly VerificationStatus[] = ["certified", "failed", "cancelled"];

export interface PublicVerificationCaches {
  status: TtlCache<StatusResult>;
  contentHash: TtlCache<VerificationResult>;
  certId: TtlCache<VerificationResult>;
}

export function createPublicVerificationCaches(opts: Config["cache"], log: Logger): PublicVerificationCaches {
  const base = { maxEntries: opts.maxEntries, negativeTtlMs: opts.negativeTtlMs };
  return {
    status: new TtlCache({ ...base, name: "verification_status", ttlMs: opts.statusTtlMs }, log),
    contentHash: new TtlCache({ ...base, name: "verification_content_hash", ttlMs: opts.contentHashTtlMs }, log),
    certId: new TtlCache({ ...base, name: "verification_cert_id", ttlMs: opts.statusTtlMs }, log),
  };
}

/**
 * Cached front for the public (unauthenticated) verification reads (#779). Invalidation rules are
 * documented in docs/operations/public-read-cache.md:
 *
 * - status / certId: only terminal (certified/failed) records are cached, so a cached entry can never
 *   hide a later state change. Pending/processing lookups always reach MongoDB.
 * - contentHash: cached for a short TTL because re-verifying content creates a newer record.
 * - "not found" results are cached for PUBLIC_CACHE_NEGATIVE_TTL_MS only.
 *
 * Code that writes a verification must call `invalidate(doc)` so this instance drops it at once.
 */
export class CachedVerificationReads {
  constructor(
    private readonly repo: VerificationRepository,
    private readonly caches: PublicVerificationCaches,
  ) {}

  getStatus(jobId: string) {
    return this.caches.status.getOrLoad(jobId, () => this.repo.getStatus(jobId), (s) => TERMINAL_STATUSES.includes(s.status));
  }

  findLatestByContentHash(contentHash: string) {
    const key = contentHash.toLowerCase().replace(/^sha256:/, "");
    return this.caches.contentHash.getOrLoad(key, () => this.repo.findLatestByContentHash(contentHash), (v) => TERMINAL_STATUSES.includes(v.status));
  }

  findByCertId(certId: string) {
    return this.caches.certId.getOrLoad(certId, () => this.repo.findByCertId(certId), (v) => TERMINAL_STATUSES.includes(v.status));
  }

  /** Creator history is paginated and changes with every new verification, so it is not cached. */
  listByCreator(...args: Parameters<VerificationRepository["listByCreator"]>) {
    return this.repo.listByCreator(...args);
  }

  /** Drops every cached entry that could describe `doc`. */
  invalidate(doc: Pick<VerificationDoc, "jobId" | "contentHash" | "certId">): void {
    this.caches.status.invalidate(doc.jobId);
    this.caches.contentHash.invalidate(doc.contentHash.toLowerCase().replace(/^sha256:/, ""));
    if (doc.certId) this.caches.certId.invalidate(doc.certId);
  }

  clear(): Record<string, number> {
    return {
      status: this.caches.status.clear(),
      contentHash: this.caches.contentHash.clear(),
      certId: this.caches.certId.clear(),
    };
  }

  stats(): Record<string, number> {
    return { status: this.caches.status.size, contentHash: this.caches.contentHash.size, certId: this.caches.certId.size };
  }
}
