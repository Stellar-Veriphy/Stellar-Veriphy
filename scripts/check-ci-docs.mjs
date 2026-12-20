#!/usr/bin/env node
/**
 * Fails when a command run by a CI workflow is missing from the local
 * equivalents in DEVELOPMENT_WORKFLOW.md (section 12).
 *
 * Only single-line `run:` steps are compared; multi-line shell steps are CI
 * plumbing and are described in prose.
 *
 * Usage: node scripts/check-ci-docs.mjs
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOC = "DEVELOPMENT_WORKFLOW.md";
const WORKFLOWS = [
  "ci.yml",
  "frontend-ci.yml",
  "release-assurance.yml",
  "visual-regression.yml",
  "deploy-smoke.yml",
  "dependency-maintenance.yml",
];
/** Steps that only report back to GitHub and have no local meaning. */
const CI_ONLY = /\$GITHUB_/;

export function workflowCommands(yaml) {
  return [...yaml.matchAll(/^\s*(?:- )?run: +(?![|>])(.+)$/gm)]
    .map((match) => match[1].replace(/\s*"?\$\{\{.*?\}\}"?/g, "").trim())
    .filter((command) => !CI_ONLY.test(command));
}

/** Command lines inside the fenced blocks of the CI section, minus env prefixes. */
export function documentedCommands(markdown) {
  const section = markdown.split(/^## 12\. .*$/m)[1]?.split(/^## (?!#)/m)[0] ?? "";
  return new Set(
    [...section.matchAll(/^```bash\r?\n([\s\S]*?)^```/gm)]
      .flatMap((block) => block[1].split(/\r?\n/))
      .map((line) =>
        line
          .replace(/\s+#.*$/, "")
          .replace(/^(?:[A-Z_]+=(?:"[^"]*"|\S*)\s+)+/, "")
          .trim()
      )
  );
}

export function findUndocumented(workflows, markdown) {
  const documented = documentedCommands(markdown);
  return Object.entries(workflows).flatMap(([file, yaml]) =>
    workflowCommands(yaml)
      .filter((command) => !documented.has(command))
      .map((command) => ({ file, command }))
  );
}

function main() {
  const read = (path) => readFileSync(resolve(ROOT, path), "utf8");
  const workflows = Object.fromEntries(
    WORKFLOWS.map((file) => [file, read(`.github/workflows/${file}`)])
  );
  const missing = findUndocumented(workflows, read(DOC));
  if (!missing.length) {
    console.log("Every CI command has a documented local equivalent.");
    return;
  }
  for (const { file, command } of missing) {
    console.error(`.github/workflows/${file}: "${command}" is not in section 12 of ${DOC}.`);
  }
  console.error("\nAdd each command to a ```bash block in that section.");
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
