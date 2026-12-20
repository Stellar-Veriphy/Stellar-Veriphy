#!/usr/bin/env node
/**
 * Fails when a workspace package imports another package's private files.
 *
 * Allowed: the other package's name plus a subpath listed in its "exports"
 * field. Prohibited: relative paths into a sibling package, and package
 * subpaths that are not exported. See docs/package-boundaries.md.
 *
 * Usage: node scripts/check-package-boundaries.mjs [repo-root]
 *
 * Has no dependencies, so CI can run it without installing anything.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const IGNORED_DIRS = new Set([
  "node_modules",
  ".next",
  "dist",
  "build",
  "coverage",
  "playwright-report",
  "test-results",
  ".stryker-tmp",
]);

// from "x", import "x", import("x"), require("x") and jest/vi.mock("x").
const SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\b(?:jest|vi)\.mock\s*\(\s*)(["'])([^"'\n]+)\1/g;

// Violations that predate this check. Remove an entry once its import is fixed:
// the check fails on entries that no longer match anything.
export const KNOWN_EXCEPTIONS = [
  {
    file: "backend/src/webhooks/service.ts",
    specifier: "../../../packages/shared/validation/webhookEvents.js",
    reason:
      "The backend runs compiled output with node, which cannot load the shared package's TypeScript sources through a package import.",
  },
];

/** Workspace directories from pnpm-workspace.yaml ("dir" and "dir/*" entries). */
function findPackages(root) {
  const workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  const patterns = [...workspace.matchAll(/^\s*-\s*["']?([^"'\n#]+?)["']?\s*$/gm)].map((m) => m[1]);

  return patterns
    .flatMap((pattern) => {
      if (!pattern.endsWith("/*")) return [pattern];
      const parent = pattern.slice(0, -2);
      if (!existsSync(join(root, parent))) return [];
      return readdirSync(join(root, parent), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${parent}/${entry.name}`);
    })
    .filter((dir) => existsSync(join(root, dir, "package.json")))
    .map((dir) => {
      const manifest = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
      return { dir: resolve(root, dir), name: manifest.name, exports: manifest.exports };
    });
}

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) yield* sourceFiles(path);
    } else if (SOURCE_FILE.test(entry.name)) {
      yield path;
    }
  }
}

function isExported(exportsField, subpath) {
  // Without an "exports" field only the package root is public.
  if (exportsField === undefined || typeof exportsField === "string") return subpath === ".";
  const keys = Object.keys(exportsField);
  if (!keys.some((key) => key.startsWith("."))) return subpath === ".";
  return keys.some((key) => {
    if (!key.includes("*")) return key === subpath;
    const [prefix, suffix] = key.split("*");
    return subpath.startsWith(prefix) && subpath.endsWith(suffix);
  });
}

const contains = (dir, path) => path === dir || path.startsWith(dir + sep);

function checkSpecifier(specifier, file, owner, packages) {
  if (specifier.startsWith(".")) {
    const target = resolve(dirname(file), specifier);
    const other = packages.find((pkg) => pkg !== owner && contains(pkg.dir, target));
    return other && `relative import into ${other.name}; import it by package name instead`;
  }

  const other = packages.find(
    (pkg) => specifier === pkg.name || specifier.startsWith(`${pkg.name}/`)
  );
  if (!other || other === owner) return undefined;
  const subpath = `.${specifier.slice(other.name.length)}`;
  if (isExported(other.exports, subpath)) return undefined;
  return `"${subpath}" is not listed in the "exports" of ${other.name}`;
}

export function checkBoundaries(root, exceptions = KNOWN_EXCEPTIONS) {
  const packages = findPackages(root);
  const violations = [];
  const used = new Set();

  for (const owner of packages) {
    for (const file of sourceFiles(owner.dir)) {
      // Drop comments so that documented examples are not reported.
      const source = readFileSync(file, "utf8").replace(
        /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm,
        (comment) => comment.replace(/[^\n]/g, "")
      );
      for (const match of source.matchAll(SPECIFIER)) {
        const specifier = match[2];
        const message = checkSpecifier(specifier, file, owner, packages);
        if (!message) continue;
        const path = relative(root, file).split(sep).join("/");
        const exception = exceptions.find((e) => e.file === path && e.specifier === specifier);
        if (exception) {
          used.add(exception);
          continue;
        }
        const line = source.slice(0, match.index).split("\n").length;
        violations.push({ file: path, line, specifier, message });
      }
    }
  }

  const stale = exceptions.filter((exception) => !used.has(exception));
  return { packages, violations, stale };
}

function main() {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const { packages, violations, stale } = checkBoundaries(root);

  for (const { file, line, specifier, message } of violations) {
    console.error(`${file}:${line}  "${specifier}": ${message}`);
  }
  for (const { file, specifier } of stale) {
    console.error(`${file}: stale exception for "${specifier}"; remove it from KNOWN_EXCEPTIONS`);
  }
  if (violations.length || stale.length) {
    console.error("\nPackage boundary check failed. See docs/package-boundaries.md.");
    process.exitCode = 1;
    return;
  }
  console.log(`Package boundary check passed (${packages.length} workspace packages).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
