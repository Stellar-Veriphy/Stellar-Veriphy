// Keeps monitoring definitions honest: they may only reference metrics and
// routes that exist in the code. Dependency-free so CI can run it directly.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const METRIC_SOURCES = [
  "backend/src/lib/metrics.ts",
  "frontend/lib/server/pipeline-observability.ts",
  "frontend/lib/server/verification-metrics.ts",
];

const exported = new Set(
  METRIC_SOURCES.flatMap((path) => read(path).match(/\bsv_[a-z0-9_]+/g) ?? [])
);

/** Metric names referenced by a document, with histogram suffixes resolved. */
function unknownMetrics(text) {
  const names = text.match(/\bsv_[a-z0-9_]+/g) ?? [];
  return [...new Set(names)].filter(
    (name) => !exported.has(name) && !exported.has(name.replace(/_(bucket|sum|count)$/, ""))
  );
}

test("service-level indicators define numerator, denominator, window, source and exclusions", () => {
  const doc = read("docs/operations/service-level-indicators.md");
  const sections = doc.split(/^### /m).filter((s) => s.startsWith("SLI-"));
  assert.ok(sections.length >= 3, "expected several indicators");
  for (const section of sections) {
    const title = section.split("\n")[0];
    for (const field of ["Numerator", "Denominator", "Window", "Data source", "Exclusions"]) {
      assert.match(section, new RegExp(`\\*\\*${field}:\\*\\*`), `${title} is missing ${field}`);
    }
  }
  assert.deepEqual(unknownMetrics(doc), []);
});

test("the public lookup selector matches the real lookup routes and no admin route", () => {
  const doc = read("docs/operations/service-level-indicators.md");
  const selector = new RegExp(`^(?:${/route=~"([^"]+)"/.exec(doc)[1]})$`);
  const server = read("backend/src/server.ts");
  // Route labels are "<METHOD> <pattern.source>".
  const labels = [...server.matchAll(/method: "(\w+)",\s*pattern: \/(.+)\/,/g)].map(
    ([, method, source]) => `${method} ${source}`
  );
  const matched = labels.filter((label) => selector.test(label));
  assert.ok(matched.includes(String.raw`GET ^\/api\/verifications$`), matched.join(", "));
  assert.ok(matched.some((label) => label.includes("certificates")));
  assert.ok(
    matched.every((label) => !label.includes("admin")),
    matched.join(", ")
  );
});

test("latency objectives name real stages, use bucket boundaries and set a review cadence", () => {
  const doc = read("docs/operations/latency-objectives.md");
  const pipeline = read("frontend/lib/server/pipeline-observability.ts");
  const backend = read("backend/src/lib/metrics.ts");
  assert.match(doc, /## Review cadence/);
  assert.match(doc, /Measurement source/);
  assert.deepEqual(unknownMetrics(doc), []);

  const buckets = (source, pattern) => pattern.exec(source)[1].split(",").map(Number);
  const stageBuckets = buckets(pipeline, /HISTOGRAM_BUCKETS = \[([^\]]+)\]/);
  const httpBuckets = buckets(
    backend,
    /sv_http_request_duration_seconds[\s\S]*?buckets: \[([^\]]+)\]/
  );

  const rows = doc.split("\n").filter((line) => /^\| [UV]\d/.test(line));
  assert.ok(rows.length >= 6, "expected objectives for both journeys");
  for (const row of rows) {
    const stage = /`((?:upload|storage|verification)\.[a-z_]+)`/.exec(row)?.[1];
    if (stage) assert.ok(pipeline.includes(`"${stage}"`), `unknown stage ${stage}`);
    const targets = [...row.matchAll(/≤ ([\d.]+) s/g)].map((m) => Number(m[1]));
    assert.equal(targets.length, 2, `${row} needs a p95 and a p99 target`);
    const allowed = row.includes("sv_http_") ? httpBuckets : stageBuckets;
    for (const target of targets) assert.ok(allowed.includes(target), `${target}s is not a bucket`);
  }
});

test("every alert has an owner role and a documented initial action", () => {
  const rules = read("infra/prometheus/alerts.yml").split("- alert: ").slice(1);
  const doc = read("docs/operations/alert-ownership.md");
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    const name = rule.split("\n")[0].trim();
    const labels = /labels: \{ severity: (\w+), owner: ([a-z-]+) \}/.exec(rule);
    assert.ok(labels, `${name} needs severity and owner labels`);
    const [, severity, owner] = labels;
    assert.ok(doc.includes(`(\`${owner}\`)`), `${name}: role ${owner} is not documented`);

    const [critical, warnings] = doc
      .split("## Critical alerts")[1]
      .split("## Escalation")[0]
      .split("## Warning alerts");
    const table = severity === "page" ? critical : warnings;
    const row = table.split("\n").find((line) => line.startsWith(`| \`${name}\``));
    assert.ok(row, `${name} has no row in the ${severity} table`);
    const [, , role, action] = row.split("|").map((cell) => cell.trim());
    assert.equal(role.toLowerCase().replaceAll(" ", "-"), owner, `${name}: owner mismatch`);
    assert.ok(action, `${name} has no initial action`);
  }
});

test("the failure dashboard separates faults from outcomes using bounded labels only", () => {
  const raw = read("monitoring/grafana/dashboards/verification-failures.json");
  const dashboard = JSON.parse(raw);
  const queries = dashboard.panels.flatMap((panel) => panel.targets.map((t) => t.expr));

  assert.deepEqual(unknownMetrics(queries.join("\n")), []);
  assert.ok(queries.some((q) => q.includes('result="service_fault"')));
  assert.ok(queries.some((q) => q.includes('result="verification_outcome"')));

  // Grouping or legends on anything else could surface record or personal data.
  const allowed = new Set(["result", "category"]);
  for (const query of queries) {
    for (const [, labels] of query.matchAll(/by \(([^)]*)\)/g)) {
      for (const label of labels.split(",")) assert.ok(allowed.has(label.trim()), query);
    }
  }
  for (const panel of dashboard.panels) {
    for (const { legendFormat } of panel.targets) {
      for (const [, label] of legendFormat.matchAll(/\{\{(\w+)\}\}/g))
        assert.ok(allowed.has(label));
    }
  }
});
