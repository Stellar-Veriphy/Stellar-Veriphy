import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { summarizeFailure } from "../ci/run-with-report.mjs";

const runner = fileURLToPath(new URL("../ci/run-with-report.mjs", import.meta.url));

function run(script) {
  const dir = mkdtempSync(join(tmpdir(), "run-with-report-"));
  const log = join(dir, "reports", "suite.log");
  const summary = join(dir, "summary.md");
  const result = spawnSync(
    process.execPath,
    [runner, "--suite", "demo suite", "--log", log, "--", process.execPath, "-e", script],
    { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summary } }
  );
  const read = (file) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return "";
    }
  };
  const output = {
    status: result.status,
    stdout: result.stdout,
    log: read(log),
    summary: read(summary),
  };
  rmSync(dir, { recursive: true, force: true });
  return output;
}

test("a passing suite keeps its log and writes no summary", () => {
  const result = run("console.log('all good')");
  assert.equal(result.status, 0);
  assert.match(result.log, /all good/);
  assert.equal(result.summary, "");
});

test("a failing suite is named, logged and keeps its exit code", () => {
  const result = run("console.error('FAIL lib/a.test.ts'); process.exit(3)");
  assert.equal(result.status, 3);
  assert.match(result.log, /FAIL lib\/a\.test\.ts/);
  assert.match(result.summary, /Failed suite: demo suite/);
  assert.match(result.summary, /FAIL lib\/a\.test\.ts/);
  assert.match(result.stdout, /::error title=Failed suite: demo suite::/);
});

test("output without failure markers falls back to the log tail", () => {
  const summary = summarizeFailure({
    suite: "build",
    output: "step one\nsomething broke\n",
    logPath: "test-reports/build.log",
    exitCode: 1,
  });
  assert.match(summary, /something broke/);
  assert.match(summary, /test-reports\/build\.log/);
});
