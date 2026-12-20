import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkChangelog, compareVersions } from "../check-changelog.mjs";

const VALID = `# Changelog

## [Unreleased]

## [1.1.0] — 2026-02-01

#### Added

- A feature

## [1.0.0] — 2026-01

- First release

## Upgrade notes

[1.0.0]: https://example.test/v1.0.0
`;

const messages = (text, options) => checkChangelog(text, options).map((p) => p.message);
const expectProblem = (text, pattern, options) =>
  assert.match(messages(text, options).join("\n"), pattern);

test("accepts the agreed structure", () => {
  assert.deepEqual(messages(VALID, { packageVersion: "1.1.0" }), []);
});

test("accepts the repository changelog", () => {
  const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const { version } = JSON.parse(read("package.json"));
  assert.deepEqual(messages(read("CHANGELOG.md"), { packageVersion: version }), []);
});

test("accepts entries that semantic-release prepends", () => {
  const generated = `# [1.2.0](https://example.test/compare) (2026-03-01)

### Features

* a generated entry

`;
  assert.deepEqual(messages(generated + VALID, { packageVersion: "1.2.0" }), []);
});

test("rejects invalid versions and dates", () => {
  expectProblem(VALID.replace("[1.1.0]", "[1.1]"), /Unrecognised release heading/);
  expectProblem(VALID.replace("[1.1.0]", "[01.1.0]"), /Unrecognised release heading/);
  expectProblem(VALID.replace("2026-02-01", "2026-02-30"), /impossible date/);
  expectProblem(VALID.replace("[1.0.0]:", "[0.9.0]:"), /no release heading/);
  expectProblem(VALID, /package\.json is at 1\.0\.0/, { packageVersion: "1.0.0" });
});

test("rejects duplicated or misordered releases", () => {
  expectProblem(VALID.replace("[1.1.0]", "[1.0.0]"), /unique and newest first/);
  expectProblem(VALID.replace("[1.1.0]", "[0.9.0]"), /unique and newest first/);
});

test("rejects releases and sections that omit their changes", () => {
  expectProblem(VALID.replace("- First release", ""), /1\.0\.0 lists no changes/);
  expectProblem(VALID.replace("- A feature", ""), /"Added" is empty/);
});

test("rejects unknown change types and a missing Unreleased heading", () => {
  expectProblem(VALID.replace("#### Added", "#### New stuff"), /Unknown change type/);
  expectProblem(VALID.replace("## [Unreleased]", ""), /Missing "## \[Unreleased\]"/);
});

test("reports the offending line", () => {
  const [problem] = checkChangelog(VALID.replace("#### Added", "#### Nope"));
  assert.equal(problem.line, 7);
});

test("orders pre-releases below their release", () => {
  assert.ok(compareVersions("1.0.0-beta.2", "1.0.0-beta.10") < 0);
  assert.ok(compareVersions("1.0.0-beta.10", "1.0.0") < 0);
});
