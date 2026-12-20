#!/usr/bin/env node

/**
 * Test runner script for verifying implementations
 * This script runs Jest tests and outputs results
 *
 * Usage:
 *   node run-tests.js           # Run the default test suite
 *   node run-tests.js --bench   # Run the render-path benchmark suite
 *   node run-tests.js bench     # Alias for --bench
 *
 * Each suite's output is kept in frontend/test-reports/<suite>.log, and a
 * failure names the suite (in the job summary when run in GitHub Actions).
 */

const { spawnSync } = require("child_process");
const path = require("path");

const args = process.argv.slice(2);
const benchMode = args.includes("--bench") || args.includes("bench");

const reporter = path.join(__dirname, "..", "scripts", "ci", "run-with-report.mjs");

function runSuite(name, jestArgs) {
  const log = path.join(__dirname, "test-reports", `${name}.log`);
  const result = spawnSync(
    process.execPath,
    [reporter, "--suite", name, "--log", log, "--", "npm", "test", "--", ...jestArgs],
    { stdio: "inherit", cwd: __dirname }
  );
  return result.status === 0;
}

let suites;
if (benchMode) {
  console.log("⏱️  Running render-path benchmarks...\n");
  suites = [["renderBenchmark", ["--selectProjects", "benchmarks", "--forceExit"]]];
} else {
  console.log("🧪 Running tests for Issue #444-447 implementations...\n");
  suites = ["requestDeduplicator", "logger", "performance"].map((pattern) => [
    pattern,
    [`--testPathPattern=${pattern}`, "--forceExit"],
  ]);
}

// Run every suite so that one failure does not hide the others.
const failed = [];
for (const [name, jestArgs] of suites) {
  console.log(`\n📋 Testing ${name}...`);
  if (!runSuite(name, jestArgs)) failed.push(name);
}

if (failed.length > 0) {
  console.error(`\n❌ Failed suites: ${failed.join(", ")}`);
  console.error("Logs are in frontend/test-reports/");
  process.exit(1);
}
console.log("\n✅ All tests passed!");
