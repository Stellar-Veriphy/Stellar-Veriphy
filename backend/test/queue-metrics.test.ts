import assert from "node:assert/strict";
import { test } from "node:test";
import type { Db } from "mongodb";
import { QUEUE_NAMES } from "../src/db/collections.js";
import { QueueMonitor } from "../src/jobs/monitor.js";
import { JobQueue } from "../src/jobs/queue.js";
import { logger } from "../src/lib/logger.js";
import { registry } from "../src/lib/metrics.js";
import { WebhookService } from "../src/webhooks/service.js";

const options = { monitorIntervalMs: 1000, stallTimeoutMs: 1000, heartbeatMs: 1000, retryLoopThreshold: 3 };
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);

/** A jobs collection with one delayed job (no ready work) and one running job per queue. */
function jobsDb(): Db {
  const cursor = (items: unknown[]) => {
    const self = { sort: () => self, limit: () => self, toArray: async () => items };
    return self;
  };
  const col = {
    countDocuments: async (query: { status: string; runAt?: unknown }) =>
      query.status === "queued" ? (query.runAt ? 0 : 1) : query.status === "running" ? 1 : 0,
    findOne: async (query: { status: string }) => (query.status === "running" ? { startedAt: ago(30) } : null),
    find: () => cursor([]),
    aggregate: (pipeline: Array<{ $match?: { queue?: string } }>) =>
      cursor(pipeline[0]?.$match?.queue ? [{ since: ago(120) }] : []),
  };
  return { collection: () => col } as unknown as Db;
}

async function values(name: string) {
  return (await registry.getSingleMetric(name)!.get()).values;
}

test("delayed work reports a pending age even when nothing is ready", async () => {
  const queue = new JobQueue(jobsDb(), { defaultMaxAttempts: 3, retryBaseDelayMs: 1, retryMaxDelayMs: 1 }, logger);
  const stats = await queue.stats({ retryLoopThreshold: 3, heartbeatOverdueMs: 1000 });
  for (const q of stats.queues) {
    assert.equal(q.ready, 0);
    assert.equal(q.delayed, 1);
    assert.equal(q.oldestReadyAgeSeconds, 0);
    assert.ok(q.oldestPendingAgeSeconds >= 120);
    assert.ok(q.oldestRunningAgeSeconds >= 30);
  }
});

test("monitor publishes backlog gauges with bounded labels only", async () => {
  const queue = new JobQueue(jobsDb(), { defaultMaxAttempts: 3, retryBaseDelayMs: 1, retryMaxDelayMs: 1 }, logger);
  queue.recoverStalled = async () => 0;
  const webhooks = { backlog: async () => ({ pending: 4, failed: 1, oldestPendingAgeSeconds: 90 }) };
  await new QueueMonitor(queue, options, logger, webhooks).tick();

  for (const name of ["sv_job_oldest_pending_age_seconds", "sv_job_oldest_running_age_seconds"]) {
    const samples = await values(name);
    assert.deepEqual(samples.map((s) => s.labels.queue).sort(), [...QUEUE_NAMES].sort());
    assert.ok(samples.every((s) => Object.keys(s.labels).every((label) => label === "queue")));
  }
  assert.equal((await values("sv_webhook_oldest_pending_age_seconds"))[0]?.value, 90);
  const pending = (await values("sv_webhook_deliveries")).find((s) => s.labels.status === "pending");
  assert.equal(pending?.value, 4);
  assert.deepEqual(
    (await values("sv_backlog_last_sample_timestamp_seconds")).map((s) => s.labels.source).sort(),
    ["jobs", "webhooks"],
  );
});

test("a failing webhook sample does not stop job sampling", async () => {
  const queue = new JobQueue(jobsDb(), { defaultMaxAttempts: 3, retryBaseDelayMs: 1, retryMaxDelayMs: 1 }, logger);
  queue.recoverStalled = async () => 0;
  registry.getSingleMetric("sv_job_oldest_pending_age_seconds")!.reset();
  await new QueueMonitor(queue, options, logger, { backlog: async () => Promise.reject(new Error("down")) }).tick();
  assert.equal((await values("sv_job_oldest_pending_age_seconds")).length, QUEUE_NAMES.length);
});

test("webhook backlog is zero when nothing is pending", async () => {
  const col = { aggregate: () => ({ toArray: async () => [] }), countDocuments: async () => 0 };
  const db = { collection: () => col } as unknown as Db;
  const service = new WebhookService(db, {} as JobQueue, {} as never, { endpoints: [], maxAttempts: 1 }, logger);
  assert.deepEqual(await service.backlog(), { pending: 0, failed: 0, oldestPendingAgeSeconds: 0 });
});
