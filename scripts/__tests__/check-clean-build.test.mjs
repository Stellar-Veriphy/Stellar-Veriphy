import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDockerfile, explainMissingModules, preflight } from "../check-clean-build.mjs";

const pkg = { packageManager: "pnpm@10.0.0", engines: { node: "^20.0.0 || ^22.0.0" } };
const files = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "backend/package.json",
  "frontend/package.json",
  "packages/shared/package.json",
];
const input = (overrides = {}) => ({
  files,
  read: () => "",
  nodeVersion: "20.1.0",
  pnpmVersion: "10.0.0",
  pkg,
  ...overrides,
});

const expectProblem = (overrides, pattern) =>
  assert.match(preflight(input(overrides)).join("\n"), pattern);

test("passes with all prerequisites present", () => {
  assert.deepEqual(preflight(input()), []);
});

test("reports unsupported tools", () => {
  expectProblem({ nodeVersion: "24.0.0" }, /Node\.js 24\.0\.0 is not supported/);
  expectProblem({ pnpmVersion: "9.0.0" }, /pins 10\.0\.0/);
  expectProblem({ pnpmVersion: null }, /pnpm is not installed/);
});

test("reports untracked prerequisites", () => {
  expectProblem(
    { files: files.filter((f) => f !== "pnpm-lock.yaml") },
    /pnpm-lock\.yaml is required/
  );
});

test("reports merge conflict markers with their line", () => {
  expectProblem(
    {
      files: [...files, "backend/src/a.ts"],
      read: (f) => (f.endsWith("a.ts") ? "a\n=======\n" : ""),
    },
    /backend\/src\/a\.ts:2: unresolved merge conflict/
  );
});

test("explains unresolved modules once each", () => {
  const output =
    "Can't resolve '../public/a.woff2'\nCan't resolve '../public/a.woff2'\nCannot find module 'left-pad'";
  const [file, dependency, ...rest] = explainMissingModules(output);
  assert.match(file, /a\.woff2.*not in git/);
  assert.match(dependency, /left-pad.*Declare it/);
  assert.equal(rest.length, 0);
});

test("reports Dockerfile copies that a clean checkout cannot satisfy", () => {
  const dockerfile = [
    "COPY package.json ./",
    "COPY backend/ ./backend/",
    "COPY generated.json ./",
    "COPY missing/ ./missing/ 2>/dev/null || true",
    "COPY --from=builder /app/.next ./.next",
  ].join("\n");
  const problems = checkDockerfile(dockerfile, files);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /Dockerfile:3: copies "generated\.json"/);
  assert.match(problems[1], /Dockerfile:4: COPY is not run by a shell/);
});
