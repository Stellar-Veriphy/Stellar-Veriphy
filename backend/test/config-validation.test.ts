import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const backend = fileURLToPath(new URL("../", import.meta.url));

/** Loads the configuration in a fresh process so only `env` is visible to it. */
function check(env: Record<string, string>) {
  return spawnSync(process.execPath, ["--import", "tsx", "src/scripts/check-config.ts"], {
    cwd: backend,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", ...env },
  });
}

test("starts with defaults and with the documented example file", () => {
  const example = Object.fromEntries(
    readFileSync(new URL("../.env.example", import.meta.url), "utf8")
      .split("\n")
      .flatMap((line) => {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
        return match ? [[match[1]!, match[2]!] as const] : [];
      }),
  );
  for (const env of [{}, example, { JOB_CONCURRENCY: "0" }]) {
    const result = check(env);
    assert.equal(result.status, 0, result.stderr);
  }
});

test("reports every invalid setting at once without printing values", () => {
  const result = check({
    PORT: "hunter2-port",
    MAINTENANCE_MODE: "hunter2-flag",
    MONGODB_URI: "postgres://admin:hunter2@db.internal/app",
    WEBHOOK_ENDPOINTS: "ftp://hunter2@hooks.internal",
    RATE_LIMIT_TRUSTED_TOKENS: "hunter2",
    KMS_HEALTH_URL: "https://user:hunter2@kms.internal",
    JOB_STALL_TIMEOUT_MS: "1",
  });
  assert.equal(result.status, 1);
  for (const setting of [
    "PORT",
    "MAINTENANCE_MODE",
    "MONGODB_URI",
    "WEBHOOK_ENDPOINTS",
    "WEBHOOK_SIGNING_SECRET",
    "RATE_LIMIT_TRUSTED_TOKENS",
    "KMS_HEALTH_URL",
    "JOB_STALL_TIMEOUT_MS",
  ]) {
    assert.match(result.stderr, new RegExp(setting));
  }
  assert.doesNotMatch(result.stderr + result.stdout, /hunter2|\.internal/);
});

test("names the service whose provider override is invalid", () => {
  const result = check({ EXTERNAL_API_IPFS_RETRIES: "9" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /EXTERNAL_API_IPFS_RETRIES/);
});
