#!/usr/bin/env node
/**
 * Run one test or build suite, keep its output, and name it if it fails.
 *
 * Usage:
 *   node scripts/ci/run-with-report.mjs --suite "<name>" --log <file> -- <command> [args...]
 *
 * Output is streamed as usual and also written to <file>. On failure the suite
 * name, the lines that look like failures and the log location are added to the
 * GitHub job summary, and the command's exit code is preserved.
 */

import { spawn } from "node:child_process";
import { appendFileSync, createWriteStream, mkdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_HIGHLIGHTS = 20;
const TAIL_LINES = 15;

// Jest, Vitest, node:test, cargo, tsc and ESLint failure markers.
const FAILURE_LINE =
  /^\s*(FAIL\b|✖|✗|×|●|not ok\b)|^error(\[\w+\])?:|\berror TS\d+|^test .+ \.\.\. FAILED|panicked at|^\s*\d+:\d+\s+error\b/;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export function summarizeFailure({ suite, output, logPath, exitCode }) {
  const lines = output.replace(ANSI, "").split(/\r?\n/);
  const highlights = [
    ...new Set(
      lines
        .filter((line) => FAILURE_LINE.test(line) && !line.includes("Validation Warning"))
        .map((line) => line.trim())
    ),
  ];
  const excerpt = highlights.length
    ? highlights.slice(0, MAX_HIGHLIGHTS)
    : lines.filter((line) => line.trim()).slice(-TAIL_LINES);

  const summary = [
    `### ❌ Failed suite: ${suite}`,
    "",
    `Exit code ${exitCode}. Full log: \`${logPath}\``,
    "",
    "````text",
    ...excerpt,
    "````",
  ];
  if (highlights.length > MAX_HIGHLIGHTS) {
    summary.push("", `_${highlights.length - MAX_HIGHLIGHTS} more failure lines in the log._`);
  }
  return `${summary.join("\n")}\n\n`;
}

function parseArgs(argv) {
  const separator = argv.indexOf("--");
  const options = {};
  for (let i = 0; i < separator; i += 2) {
    options[argv[i].replace(/^--/, "")] = argv[i + 1];
  }
  const command = separator === -1 ? [] : argv.slice(separator + 1);
  if (!options.suite || !options.log || command.length === 0) {
    throw new Error(
      'Usage: run-with-report.mjs --suite "<name>" --log <file> -- <command> [args...]'
    );
  }
  return { suite: options.suite, log: resolve(options.log), command };
}

function run({ suite, log, command }) {
  mkdirSync(dirname(log), { recursive: true });
  const stream = createWriteStream(log);
  const [bin, ...args] = command;
  const child = spawn(bin, args, {
    stdio: ["inherit", "pipe", "pipe"],
    shell: process.platform === "win32",
  });

  const tee = (target) => (chunk) => {
    target.write(chunk);
    stream.write(chunk);
  };
  child.stdout.on("data", tee(process.stdout));
  child.stderr.on("data", tee(process.stderr));
  child.on("error", (error) => tee(process.stderr)(`error: ${error.message}\n`));

  child.on("close", (code) => {
    // A null code means the command was killed by a signal; -errno means it never started.
    const exitCode = code === null || code < 0 ? 1 : code;
    stream.end(() => {
      if (exitCode !== 0) {
        const logPath = relative(process.env.GITHUB_WORKSPACE ?? process.cwd(), log);
        const output = readFileSync(log, "utf8");
        const summary = summarizeFailure({ suite, output, logPath, exitCode });
        if (process.env.GITHUB_STEP_SUMMARY) {
          appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
          console.log(`::error title=Failed suite: ${suite}::See the job summary and ${logPath}`);
        } else {
          process.stderr.write(`\n${summary}`);
        }
      }
      process.exitCode = exitCode;
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    run(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
