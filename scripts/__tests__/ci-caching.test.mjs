/**
 * Enforces the CI caching rules in docs/ci/caching.md on every workflow.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const DIRECTORY = ".github/workflows";
const workflows = readdirSync(DIRECTORY)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(`${DIRECTORY}/${name}`, "utf8") }));

// One entry per workflow step, split on the "- " that starts a list item.
const steps = workflows.flatMap(({ name, text }) =>
  text
    .split(/^ {6}- /m)
    .slice(1)
    .map((body) => ({ name, body }))
);

// Manifests of every workspace package, derived from pnpm-workspace.yaml.
const manifests = readFileSync("pnpm-workspace.yaml", "utf8")
  .split("\n")
  .map((line) => line.match(/^\s*-\s*["']?([^"'\s]+)/)?.[1])
  .filter(Boolean)
  .map((directory) => `${directory}/package.json`);
const inputs = ["pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", ...manifests];

test("workspace manifests are derived from pnpm-workspace.yaml", () => {
  assert.ok(manifests.length > 0);
  for (const manifest of manifests.filter((m) => !m.includes("*"))) {
    assert.ok(existsSync(manifest), manifest);
  }
});

test("pnpm store cache keys cover every dependency input", () => {
  const cached = steps.filter((s) => /^\s*cache: ['"]?pnpm/m.test(s.body));
  assert.ok(cached.length > 0);
  for (const { name, body } of cached) {
    const lines = body.split("\n").map((line) => line.trim());
    for (const input of inputs) {
      assert.ok(lines.includes(input), `${name}: cache-dependency-path is missing ${input}`);
    }
  }
});

test("build cache keys cover every dependency input", () => {
  for (const { name, body } of steps.filter((s) => s.body.includes("actions/cache@"))) {
    const keys = body.split("\n").filter((line) => /^\s*(key:|nextjs-)/.test(line));
    assert.ok(keys.length > 0, `${name}: no cache key found`);
    for (const key of keys) {
      for (const input of inputs) {
        assert.ok(key.includes(`'${input}'`), `${name}: cache key is missing ${input}`);
      }
    }
  }
});

test("every install is an unconditional frozen-lockfile install", () => {
  const installs = steps.filter((s) => /run: .*pnpm install/.test(s.body));
  assert.ok(installs.length > 0);
  for (const { name, body } of installs) {
    assert.match(body, /pnpm install .*--frozen-lockfile/, `${name}: install is not frozen`);
    assert.doesNotMatch(body, /^\s*if:/m, `${name}: install must not depend on a condition`);
  }
});

test("node_modules is never cached", () => {
  for (const { name, body } of steps.filter((s) => s.body.includes("actions/cache"))) {
    assert.doesNotMatch(body, /path:[^\n]*node_modules/, name);
  }
});

test("pnpm version comes from packageManager only", () => {
  for (const { name, body } of steps.filter((s) => s.body.includes("pnpm/action-setup@"))) {
    assert.doesNotMatch(body, /^\s*version:/m, `${name}: remove the pinned pnpm version`);
  }
});
