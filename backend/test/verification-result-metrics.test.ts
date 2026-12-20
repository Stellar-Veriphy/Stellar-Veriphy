import assert from "node:assert/strict";
import { test } from "node:test";
import { ObjectId, type Db } from "mongodb";
import { JobError } from "../src/jobs/errors.js";
import { JobQueue } from "../src/jobs/queue.js";
import type { Logger } from "../src/lib/logger.js";
import { verificationResults } from "../src/lib/metrics.js";

const log: Logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => log };
const collection = {
  updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
};
const queue = new JobQueue(
  { collection: () => collection } as unknown as Db,
  { defaultMaxAttempts: 3, retryBaseDelayMs: 1, retryMaxDelayMs: 1 },
  log
);

const job = (overrides: Record<string, unknown> = {}) =>
  ({
    _id: new ObjectId(),
    queue: "verification",
    type: "verify",
    attempts: 1,
    maxAttempts: 3,
    correlationId: "private-job-id",
    ...overrides,
  }) as never;

async function count(result: string, category: string): Promise<number> {
  const { values } = await verificationResults.get();
  return (
    values.find((v) => v.labels.result === result && v.labels.category === category)?.value ?? NaN
  );
}

test("terminal verification results are counted by bounded category", async () => {
  assert.equal(await count("succeeded", "none"), 0);
  assert.equal(await count("service_fault", "provider_timeout"), 0);

  await queue.complete(job(), "worker", 10);
  await queue.fail(job(), "worker", new JobError("rejected", "VERIFICATION_REJECTED", false), 10);
  await queue.fail(job({ attempts: 3 }), "worker", new JobError("slow", "TIMEOUT"), 10);

  assert.equal(await count("succeeded", "none"), 1);
  assert.equal(await count("verification_outcome", "verification_rejected"), 1);
  assert.equal(await count("service_fault", "provider_timeout"), 1);
});

test("retries, other queues and cancellations are not counted", async () => {
  const before = (await verificationResults.get()).values.map((v) => v.value);

  await queue.fail(job(), "worker", new JobError("slow", "TIMEOUT"), 10);
  await queue.fail(job(), "worker", new JobError("stop", "CANCELLED", false), 10);
  await queue.complete(job({ queue: "notification" }), "worker", 10);

  assert.deepEqual(
    (await verificationResults.get()).values.map((v) => v.value),
    before
  );
});
