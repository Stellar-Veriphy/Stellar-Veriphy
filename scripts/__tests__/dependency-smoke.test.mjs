import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { runSteps, selectSteps, STEPS, summarize } from "../dependency-smoke.mjs";

test("every package has a build step and a critical-tests step", () => {
  for (const name of ["shared", "backend", "frontend"]) {
    assert.deepEqual(
      selectSteps(name).map((s) => s.step),
      ["build", "critical-tests"]
    );
  }
});

test("an unknown package is rejected", () => {
  assert.throws(() => selectSteps("nope"), /Unknown package "nope"/);
});

test("every listed test file exists", () => {
  for (const s of STEPS.filter((s) => s.step === "critical-tests" && s.package !== "shared")) {
    for (const arg of s.args.filter((a) => a.includes("__tests__/") || a.startsWith("test/"))) {
      const base = `${s.package}/${arg.replace(/\.test$/, "")}`;
      const found = ["", ".test.ts", ".test.tsx"].some((ext) => existsSync(base + ext));
      assert.ok(found, `missing critical test: ${base}`);
    }
  }
});

test("a failure does not stop later steps and is attributed in the summary", () => {
  const results = runSteps(STEPS, (s) => (s.package === "backend" && s.step === "build" ? 2 : 0));
  assert.equal(results.length, STEPS.length);
  assert.match(summarize(results), /\| backend \| build \| FAIL \|/);
  assert.equal(results.filter((r) => !r.ok).length, 1);
});
