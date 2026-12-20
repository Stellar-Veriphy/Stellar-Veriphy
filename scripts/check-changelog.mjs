#!/usr/bin/env node
/**
 * Checks the structure of CHANGELOG.md (see "Changelog entries" in CONTRIBUTING.md).
 *
 * Only the agreed structure is validated: release headings, version numbers,
 * their order, and that releases and sections are not empty. Wording is not.
 *
 * Usage: node scripts/check-changelog.mjs [path/to/CHANGELOG.md]
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Keep a Changelog change types, used for `####` headings. */
const CATEGORIES = ["Added", "Changed", "Deprecated", "Removed", "Fixed", "Security"];

const NUM = "(?:0|[1-9]\\d*)";
const VERSION = `${NUM}\\.${NUM}\\.${NUM}(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?`;
const UNRELEASED = /^## \[Unreleased\]$/;
/** Written by hand: `## [1.2.0] — 2026-01-31` */
const MANUAL = new RegExp(`^## \\[(${VERSION})\\] — (\\d{4}-\\d{2}(?:-\\d{2})?)(?: \\([^)]*\\))?$`);
/** Written by semantic-release: `# [1.2.0](url) (2026-01-31)` */
const GENERATED = new RegExp(
  `^##? (?:\\[(${VERSION})\\]\\([^)]*\\)|(${VERSION})) \\((\\d{4}-\\d{2}-\\d{2})\\)$`
);
const LOOKS_LIKE_RELEASE = /^##? .*(?:unreleased|\bv?\d+\.\d+)/i;

function isValidDate(date) {
  const [year, month, day = 1] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

/** Semantic Versioning precedence: negative when `a` is older than `b`. */
export function compareVersions(a, b) {
  const split = (v) => {
    const dash = v.indexOf("-");
    const core = dash === -1 ? v : v.slice(0, dash);
    return [core.split(".").map(Number), dash === -1 ? [] : v.slice(dash + 1).split(".")];
  };
  const [coreA, preA] = split(a);
  const [coreB, preB] = split(b);
  for (let i = 0; i < 3; i++) {
    if (coreA[i] !== coreB[i]) return coreA[i] - coreB[i];
  }
  // A release outranks its own pre-releases.
  if (!preA.length || !preB.length) return preB.length - preA.length;
  for (let i = 0; i < Math.max(preA.length, preB.length); i++) {
    if (preA[i] === undefined) return -1;
    if (preB[i] === undefined) return 1;
    const order = preA[i].localeCompare(preB[i], "en", { numeric: true });
    if (order) return order;
  }
  return 0;
}

function parse(text) {
  const headings = [];
  const bulletLines = [];
  const linkRefs = [];
  let inFence = false;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trimEnd();
    const number = index + 1;
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) return;
    const heading = line.match(/^(#{1,6}) +(.*)$/);
    if (heading) {
      headings.push({ line: number, level: heading[1].length, title: heading[2], text: line });
    } else if (/^\s*[-*+] +\S/.test(line)) {
      bulletLines.push(number);
    }
    const ref = line.match(/^\[([^\]]+)\]:\s+\S+/);
    if (ref) linkRefs.push({ line: number, label: ref[1] });
  });
  return { headings, bulletLines, linkRefs };
}

/**
 * @param {string} text changelog contents
 * @param {{ packageVersion?: string }} [options]
 * @returns {{ line: number, message: string }[]} problems, empty when valid
 */
export function checkChangelog(text, { packageVersion } = {}) {
  const { headings, bulletLines, linkRefs } = parse(text);
  const problems = [];
  const report = (line, message) => problems.push({ line, message });

  /** True when the section opened by headings[i] contains a list item. */
  const hasEntries = (i, isEnd) => {
    const next = headings.slice(i + 1).find(isEnd);
    const end = next ? next.line : Infinity;
    return bulletLines.some((n) => n > headings[i].line && n < end);
  };

  const releases = [];
  let unreleased;
  let inRelease = false;

  headings.forEach((heading, i) => {
    const { line, level, title, text: source } = heading;

    if (level <= 2) {
      const manual = source.match(MANUAL);
      const generated = source.match(GENERATED);
      inRelease = Boolean(manual || generated) || UNRELEASED.test(source);

      if (UNRELEASED.test(source)) {
        if (unreleased) {
          report(
            line,
            `Second "[Unreleased]" heading. Move its entries under line ${unreleased.line} and delete it.`
          );
          return;
        }
        unreleased = heading;
        const above = releases.find((r) => !r.generated);
        if (above) {
          report(
            line,
            `"[Unreleased]" is below release ${above.version}. Move it above all hand-written releases.`
          );
        }
        return;
      }

      if (manual || generated) {
        const version = manual ? manual[1] : generated[1] || generated[2];
        const date = manual ? manual[2] : generated[3];
        releases.push({ version, line, generated: !manual });
        if (!isValidDate(date)) {
          report(
            line,
            `Release ${version} has an impossible date "${date}". Use YYYY-MM or YYYY-MM-DD.`
          );
        }
        const nextRelease = (h) => h.level <= 2;
        if (!hasEntries(i, nextRelease)) {
          report(
            line,
            `Release ${version} lists no changes. Add a "- " bullet for each user-visible change, or remove the heading.`
          );
        }
        return;
      }

      if (LOOKS_LIKE_RELEASE.test(source)) {
        report(
          line,
          `Unrecognised release heading "${source}". Write "## [Unreleased]" or "## [MAJOR.MINOR.PATCH] — YYYY-MM-DD".`
        );
      }
      return;
    }

    if (!inRelease) return;

    if (level === 4 && !CATEGORIES.includes(title)) {
      report(line, `Unknown change type "${title}". Use one of: ${CATEGORIES.join(", ")}.`);
    }
    if (!hasEntries(i, (h) => h.level <= level)) {
      report(
        line,
        `Section "${title}" is empty. Add a "- " bullet describing the change, or remove the heading.`
      );
    }
  });

  if (!unreleased) {
    report(1, 'Missing "## [Unreleased]" heading. Add it above the newest release.');
  }

  releases.forEach((release, i) => {
    const previous = releases[i - 1];
    if (previous && compareVersions(release.version, previous.version) >= 0) {
      report(
        release.line,
        `Release ${release.version} is listed below ${previous.version}. Versions must be unique and newest first.`
      );
    }
  });

  const known = new Set(releases.map((r) => r.version));
  for (const { line, label } of linkRefs) {
    if (/^v?\d+\./.test(label) && !known.has(label)) {
      report(
        line,
        `Link "[${label}]" points at a version with no release heading. Fix the version or delete the link.`
      );
    }
  }

  if (packageVersion && releases.length && releases[0].version !== packageVersion) {
    report(
      releases[0].line,
      `Newest release is ${releases[0].version} but package.json is at ${packageVersion}. ` +
        'Put unpublished changes under "[Unreleased]", or update both together.'
    );
  }

  return problems.sort((a, b) => a.line - b.line);
}

function main() {
  const path = resolve(process.argv[2] ?? resolve(ROOT, "CHANGELOG.md"));
  const { version } = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
  const problems = checkChangelog(readFileSync(path, "utf8"), { packageVersion: version });
  if (!problems.length) {
    console.log("Changelog structure is consistent.");
    return;
  }
  for (const { line, message } of problems) console.error(`${path}:${line}: ${message}`);
  console.error(
    `\n${problems.length} changelog problem(s). See "Changelog entries" in CONTRIBUTING.md.`
  );
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
