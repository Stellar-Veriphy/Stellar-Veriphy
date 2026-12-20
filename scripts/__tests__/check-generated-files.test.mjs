import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { failureMessage, findStale, TARGETS } from "../check-generated-files.mjs";

test("every checked file is committed", () => {
  for (const { file } of TARGETS) assert.ok(existsSync(file), `missing: ${file}`);
});

test("only targets whose check fails are reported", () => {
  const targets = [{ check: ["ok"] }, { check: ["stale"] }];
  assert.deepEqual(
    findStale(targets, ([name]) => (name === "stale" ? 1 : 0)),
    [targets[1]]
  );
});

test("the failure message names the file and the command that fixes it", () => {
  const message = failureMessage(TARGETS[0]);
  assert.match(message, /pnpm-lock\.yaml is stale/);
  assert.match(message, /pnpm install --lockfile-only/);
});
