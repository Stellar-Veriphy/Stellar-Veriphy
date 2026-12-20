#!/usr/bin/env node
/**
 * Smoke path for reviewing routine dependency updates: build every package and
 * run its critical tests. See docs/ci/dependency-smoke.md.
 *
 * Usage:
 *   node scripts/dependency-smoke.mjs                      # every package
 *   node scripts/dependency-smoke.mjs --package backend    # one package
 *   node scripts/dependency-smoke.mjs --list               # print the steps
 *
 * Every selected step runs even after an earlier one fails, so one run reports
 * every package and step an update broke.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Critical tests are listed by name so that the smoke path stays fast and a
// failure points at a behaviour, not at the whole suite.
export const STEPS = [
  {
    package: "shared",
    step: "build",
    args: ["--filter", "@stellarveriphy/shared", "run", "typecheck"],
  },
  {
    package: "shared",
    step: "critical-tests",
    args: ["--filter", "@stellarveriphy/shared", "run", "test"],
  },
  { package: "backend", step: "build", args: ["--filter", "backend", "run", "build"] },
  {
    package: "backend",
    step: "critical-tests",
    args: [
      "--filter",
      "backend",
      "exec",
      "node",
      "--import",
      "tsx",
      "--test",
      "test/provider-config.test.ts",
      "test/retention-protection.test.ts",
      "test/retry-policy.test.ts",
      "test/security-policy.test.ts",
      "test/verification-errors.test.ts",
    ],
  },
  { package: "frontend", step: "build", args: ["--filter", "frontend", "run", "build"] },
  {
    package: "frontend",
    step: "critical-tests",
    args: [
      "--filter",
      "frontend",
      "exec",
      "jest",
      "services/__tests__/verificationStatusService",
      "components/__tests__/VerificationStatusTracker.timeout",
      "utils/__tests__/crypto",
      "utils/__tests__/transaction.test",
      "src/services/__tests__/transactionService",
    ],
  },
];

export function selectSteps(packageName) {
  if (!packageName) return STEPS;
  const selected = STEPS.filter((s) => s.package === packageName);
  if (!selected.length) {
    const known = [...new Set(STEPS.map((s) => s.package))].join(", ");
    throw new Error(`Unknown package "${packageName}". Expected one of: ${known}.`);
  }
  return selected;
}

export const commandOf = (s) => `pnpm ${s.args.join(" ")}`;

export function runSteps(steps, run) {
  return steps.map((s) => ({ ...s, ok: run(s) === 0 }));
}

export function summarize(results) {
  const rows = results.map((r) => `| ${r.package} | ${r.step} | ${r.ok ? "pass" : "FAIL"} |`);
  return ["| Package | Step | Result |", "| --- | --- | --- |", ...rows].join("\n");
}

function main(argv) {
  const index = argv.indexOf("--package");
  const steps = selectSteps(index === -1 ? undefined : (argv[index + 1] ?? ""));

  if (argv.includes("--list")) {
    for (const s of steps) console.log(`${s.package}:${s.step}  ${commandOf(s)}`);
    return 0;
  }

  const inCi = Boolean(process.env.GITHUB_ACTIONS);
  const results = runSteps(steps, (s) => {
    const name = `${s.package}:${s.step}`;
    console.log(inCi ? `::group::${name}` : `\n=== ${name} ===`);
    const { status } = spawnSync("pnpm", s.args, { cwd: ROOT, stdio: "inherit" });
    if (inCi) console.log("::endgroup::");
    if (status !== 0) {
      const message = `Dependency smoke failed in ${name}. Reproduce with: ${commandOf(s)}`;
      console.log(inCi ? `::error title=${name}::${message}` : message);
    }
    return status ?? 1;
  });

  const summary = summarize(results);
  console.log(`\n${summary}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  }
  return results.every((r) => r.ok) ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
