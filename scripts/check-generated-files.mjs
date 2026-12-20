#!/usr/bin/env node
/**
 * Fails when a committed generated file is stale relative to its source inputs.
 * Each entry runs its generator in check mode, so nothing is rewritten.
 * See docs/ci/generated-files.md for what is covered and why.
 *
 * Usage: node scripts/check-generated-files.mjs
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const TARGETS = [
  {
    file: "pnpm-lock.yaml",
    inputs: "the package.json files and pnpm-workspace.yaml",
    check: ["pnpm", "install", "--frozen-lockfile", "--lockfile-only", "--ignore-scripts"],
    fix: "pnpm install --lockfile-only",
  },
];

export function failureMessage({ file, inputs, fix }) {
  return `${file} is stale relative to ${inputs}. Run "${fix}" and commit ${file}.`;
}

function runCommand([command, ...args]) {
  return spawnSync(command, args, { cwd: ROOT, stdio: "inherit" }).status ?? 1;
}

/** Returns the targets whose check failed. */
export function findStale(targets, run = runCommand) {
  return targets.filter((target) => run(target.check) !== 0);
}

function main() {
  const stale = findStale(TARGETS);
  for (const target of stale) {
    const message = failureMessage(target);
    console.error(
      process.env.GITHUB_ACTIONS
        ? `::error file=${target.file},title=Stale generated file::${message}`
        : message
    );
  }
  if (!stale.length) console.log(`Generated files are up to date (${TARGETS.length} checked).`);
  return stale.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
