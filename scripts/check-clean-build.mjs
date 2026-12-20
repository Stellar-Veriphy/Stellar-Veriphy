#!/usr/bin/env node
/**
 * Proves the production builds work from a clean checkout.
 *
 * Copies only git-tracked files into an empty directory, installs the declared
 * dependencies from the lockfile and builds the backend and frontend. Nothing
 * untracked (node_modules, .next, dist, .env files, generated assets) is
 * carried over, so a build that silently depends on local state fails here.
 *
 * Usage: node scripts/check-clean-build.mjs [--preflight] [--keep]
 *   --preflight  only check prerequisites and source files; no install or build
 *   --keep       keep the temporary checkout for debugging
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { supportedMajors } from "./check-runtime-matrix.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const REQUIRED_FILES = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "backend/package.json",
  "frontend/package.json",
  "packages/shared/package.json",
];
/** Sources that end up in a production build. */
const BUILD_SOURCE = /^(backend|frontend|packages)\/.*\.([cm]?[jt]sx?|css|json)$/;
const CONFLICT_MARKER = /^(<{7}( |$)|={7}$|>{7}( |$))/;

const STEPS = [
  {
    name: "Install declared dependencies",
    args: ["install", "--frozen-lockfile"],
    hint: 'If the lockfile is outdated, run "pnpm install" and commit pnpm-lock.yaml.',
  },
  { name: "Build backend", args: ["build:backend"] },
  { name: "Build frontend", args: ["build:frontend"] },
];

/** COPY sources the Dockerfile expects in the checkout must be tracked. */
export function checkDockerfile(text, files) {
  const problems = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const match = line.match(/^COPY\s+(.+)$/);
    if (!match) return;
    const where = `Dockerfile:${index + 1}`;
    if (/\|\||2>/.test(match[1])) {
      problems.push(`${where}: COPY is not run by a shell; remove "2>/dev/null || true".`);
      return;
    }
    const args = match[1].split(/\s+/);
    if (args.some((arg) => arg.startsWith("--from="))) return;
    for (const source of args.filter((arg) => !arg.startsWith("--")).slice(0, -1)) {
      const path = source.replace(/^\.\//, "").replace(/\/$/, "");
      const found = path === "." || files.some((f) => f === path || f.startsWith(`${path}/`));
      if (!found && !path.includes("*")) {
        problems.push(
          `${where}: copies "${source}", which git does not track. Commit it or drop the line.`
        );
      }
    }
  });
  return problems;
}

/** Problems that would stop a build before it starts, with how to fix them. */
export function preflight({ files, read, nodeVersion, pnpmVersion, pkg }) {
  const problems = [];
  const supported = supportedMajors(pkg);
  const expectedPnpm = pkg.packageManager?.replace(/^pnpm@/, "");

  if (!supported.includes(Number(nodeVersion.split(".")[0]))) {
    problems.push(
      `Node.js ${nodeVersion} is not supported. Switch to ${supported.join(" or ")} (see .nvmrc).`
    );
  }
  if (!pnpmVersion) {
    problems.push(
      `pnpm is not installed. Run "corepack enable && corepack prepare pnpm@${expectedPnpm} --activate".`
    );
  } else if (pnpmVersion !== expectedPnpm) {
    problems.push(
      `pnpm ${pnpmVersion} found, but package.json pins ${expectedPnpm}. Run "corepack prepare pnpm@${expectedPnpm} --activate".`
    );
  }

  const tracked = new Set(files);
  for (const file of REQUIRED_FILES) {
    if (!tracked.has(file)) {
      problems.push(`${file} is required by the build but not tracked by git. Add and commit it.`);
    }
  }

  for (const file of files.filter((f) => BUILD_SOURCE.test(f))) {
    const line = read(file)
      .split(/\r?\n/)
      .findIndex((text) => CONFLICT_MARKER.test(text));
    if (line !== -1) {
      problems.push(
        `${file}:${line + 1}: unresolved merge conflict marker. Resolve the conflict and delete the marker.`
      );
    }
  }

  if (tracked.has("Dockerfile")) problems.push(...checkDockerfile(read("Dockerfile"), files));

  return problems;
}

/** Turns bundler "can't resolve" errors into a statement about what is missing. */
export function explainMissingModules(output) {
  const missing = new Set(
    [...output.matchAll(/(?:Can't resolve|Cannot find module) '([^']+)'/g)].map((m) => m[1])
  );
  return [...missing].map((specifier) =>
    /^[./]|^@\//.test(specifier)
      ? `Missing prerequisite "${specifier}": the file is not in git. Commit it, or make the build generate it.`
      : `Missing prerequisite "${specifier}": not installed from the lockfile. Declare it in the package.json that imports it.`
  );
}

/** Environment for the child builds: no inherited app config or local hooks. */
function cleanEnv() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("NEXT_PUBLIC_") && key !== "NODE_ENV"
    )
  );
  // Binaries from the original checkout must not leak into the clean one.
  env.PATH = (env.PATH ?? "")
    .split(delimiter)
    .filter((entry) => !entry.startsWith(ROOT))
    .join(delimiter);
  return { ...env, CI: "true", HUSKY: "0", NEXT_TELEMETRY_DISABLED: "1" };
}

function pnpm(args, options) {
  return spawnSync("pnpm", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
    ...options,
  });
}

function fail(title, problems) {
  console.error(`\n✖ ${title}`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exitCode = 1;
}

function main() {
  const flags = new Set(process.argv.slice(2));
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    // Skip files deleted locally and submodule directories.
    .filter((file) => file && existsSync(join(ROOT, file)) && statSync(join(ROOT, file)).isFile());
  const read = (file) => readFileSync(join(ROOT, file), "utf8");

  // Asked inside the repository, where pnpm switches to the pinned version itself.
  const version = pnpm(["--version"], { cwd: ROOT });
  const problems = preflight({
    files,
    read,
    nodeVersion: process.versions.node,
    pnpmVersion: version.status === 0 ? version.stdout.trim() : null,
    pkg: JSON.parse(read("package.json")),
  });
  if (problems.length) return fail("Clean build prerequisites are not met:", problems);
  console.log(`✓ Prerequisites present in ${files.length} tracked files`);
  if (flags.has("--preflight")) return;

  const checkout = mkdtempSync(join(tmpdir(), "clean-build-"));
  try {
    for (const file of files) {
      mkdirSync(dirname(join(checkout, file)), { recursive: true });
      copyFileSync(join(ROOT, file), join(checkout, file));
    }

    for (const step of STEPS) {
      console.log(`… ${step.name} (pnpm ${step.args.join(" ")})`);
      const result = pnpm(step.args, { cwd: checkout, env: cleanEnv() });
      if (result.status !== 0) {
        const output = `${result.stdout}\n${result.stderr}`;
        console.error(output.trim().split("\n").slice(-60).join("\n"));
        const reasons = explainMissingModules(output);
        if (step.hint) reasons.push(step.hint);
        reasons.push(`Reproduce with: pnpm check:clean-build --keep (checkout: ${checkout})`);
        return fail(`${step.name} failed from a clean checkout.`, reasons);
      }
      console.log(`✓ ${step.name}`);
    }
    console.log("Production builds succeed from a clean checkout.");
  } finally {
    if (!flags.has("--keep")) rmSync(checkout, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
