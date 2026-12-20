#!/usr/bin/env node
/**
 * Keeps the supported runtime matrix consistent.
 *
 * package.json is the source of truth: `engines.node` lists the supported
 * Node.js majors and `packageManager` pins pnpm. CI, .nvmrc, the Dockerfiles
 * and the setup documentation must agree with it.
 *
 * Usage: node scripts/check-runtime-matrix.mjs
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const DOCS = [
  "README.md",
  "CONTRIBUTING.md",
  "DEVELOPMENT_WORKFLOW.md",
  "STAGING_ENVIRONMENT.md",
  "DOCKER.md",
  "docs/onboarding.md",
  "docs/deployment-guide.md",
  "docs/INTEGRATION_GUIDE.md",
  "frontend/README.md",
];

/** "Node.js 18+", "Node.js | `>= 20.0.0`", "node-%3E%3D20" and similar. */
const NODE_CLAIM =
  /\bnode(?:\.js)?(?![\w:/@=])[\s*|`-]*(>=|≥|%3E%3D)?\s*v?(\d{2})(?:\.(?:\d+|x))*(\+)?/gi;

export function supportedMajors(pkg) {
  return (pkg.engines?.node ?? "")
    .split("||")
    .map((range) => Number(range.match(/\d+/)?.[0]))
    .filter(Boolean);
}

/** Node majors a workflow installs, resolving `${{ env.NODE_VERSION }}`. */
export function workflowNodeMajors(yaml) {
  const env = yaml.match(/^\s*NODE_VERSION:\s*["']?(\d+)/m)?.[1];
  return [
    ...yaml.matchAll(/^\s*node-version:\s*["']?(\$\{\{\s*env\.NODE_VERSION\s*\}\}|\d+)/gm),
  ].map((match) => Number(match[1].startsWith("$") ? env : match[1]));
}

/**
 * @param {{ pkg: object, nvmrc: string, workflows: Record<string,string>,
 *           dockerfiles: Record<string,string>, docs: Record<string,string> }} input
 * @returns {string[]} problems, empty when consistent
 */
export function checkRuntimeMatrix({ pkg, nvmrc, workflows, dockerfiles, docs }) {
  const problems = [];
  const supported = supportedMajors(pkg);
  const list = supported.join(" and ");
  const pnpm = pkg.packageManager?.match(/^pnpm@(.+)$/)?.[1];

  if (!supported.length)
    return ["package.json: declare the supported Node.js majors in engines.node."];
  if (!pnpm) return ["package.json: pin pnpm in packageManager."];
  if (pkg.engines.pnpm !== pnpm) {
    problems.push(`package.json: engines.pnpm must equal the packageManager pin ${pnpm}.`);
  }

  const tested = new Set();
  for (const [file, yaml] of Object.entries(workflows)) {
    for (const major of workflowNodeMajors(yaml)) {
      tested.add(major);
      if (!supported.includes(major)) {
        problems.push(`${file}: uses Node.js ${major}, but engines.node only supports ${list}.`);
      }
    }
    if (/pnpm\/action-setup@[^\n]*\n\s*with:\s*\n\s*version:/.test(yaml)) {
      problems.push(`${file}: remove "version:" from pnpm/action-setup; it reads packageManager.`);
    }
  }
  for (const major of supported) {
    if (!tested.has(major)) {
      problems.push(`package.json: engines.node lists ${major}, but no workflow tests it.`);
    }
  }

  if (!supported.includes(Number(nvmrc.trim().replace(/^v/, "").split(".")[0]))) {
    problems.push(`.nvmrc: must name a supported Node.js major (${list}).`);
  }

  for (const [file, text] of Object.entries(dockerfiles)) {
    for (const [, major] of text.matchAll(/^FROM node:(\d+)/gm)) {
      if (!supported.includes(Number(major))) {
        problems.push(`${file}: base image node:${major} is not a supported major (${list}).`);
      }
    }
    for (const [, version] of text.matchAll(/pnpm@([\d.]+)/g)) {
      if (version !== pnpm) problems.push(`${file}: installs pnpm ${version}, expected ${pnpm}.`);
    }
  }

  for (const [file, text] of Object.entries(docs)) {
    text.split(/\r?\n/).forEach((line, index) => {
      for (const [claim, atLeast, major, plus] of line.matchAll(NODE_CLAIM)) {
        if (atLeast || plus || !supported.includes(Number(major))) {
          problems.push(
            `${file}:${index + 1}: "${claim.trim()}" presents untested Node.js versions as supported. Name ${list} explicitly.`
          );
        }
      }
    });
  }

  return problems;
}

function main() {
  const read = (path) => readFileSync(resolve(ROOT, path), "utf8");
  const readAll = (paths) => Object.fromEntries(paths.map((path) => [path, read(path)]));
  const workflows = readdirSync(resolve(ROOT, ".github/workflows"))
    .filter((file) => /\.ya?ml$/.test(file))
    .map((file) => `.github/workflows/${file}`);

  const problems = checkRuntimeMatrix({
    pkg: JSON.parse(read("package.json")),
    nvmrc: read(".nvmrc"),
    workflows: readAll(workflows),
    dockerfiles: readAll(["Dockerfile", "Dockerfile.dev"]),
    docs: readAll(DOCS),
  });

  if (!problems.length) {
    console.log("Runtime versions agree across package.json, CI, Docker and documentation.");
    return;
  }
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
