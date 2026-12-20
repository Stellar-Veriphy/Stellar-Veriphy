import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(root + path, "utf8");
const reference = read("docs/deployment/environment-reference.md");

/** Table rows as { key: exampleCell }. */
const documented = new Map(
  [...reference.matchAll(/^\| `([A-Z0-9_]+)`.*\|([^|\n]*)\|\s*$/gm)].map((m) => [m[1], m[2].trim()]),
);

/** Test-runner and CI variables, which are not deployment configuration. */
const IGNORED = /^(CI|ANALYZE|BENCH.*|E2E_.*|PLAYWRIGHT_.*|BROWSERSTACK_.*|GITHUB_.*|BUNDLE_BUDGET_MODE|VERCEL_ENV)$/;

const SECRETS = [
  "ADMIN_TOKEN",
  "API_TOKENS",
  "API_TOKEN_BOOTSTRAP_SECRET",
  "DATABASE_URL",
  "ERROR_TRACKING_DSN",
  "ERROR_TRACKING_TOKEN",
  "MONGODB_URI",
  "NEXT_PUBLIC_ERROR_TRACKING_DSN",
  "RATE_LIMIT_TRUSTED_TOKENS",
  "REDIS_URL",
  "STAGING_DB_PASSWORD",
  "STAGING_GRAFANA_PASSWORD",
  "STAGING_REDIS_PASSWORD",
  "STELLAR_SECRET_KEY",
  "SV_ADMIN_TOKEN",
  "SV_BOOTSTRAP_SECRET",
  "WEBHOOK_SIGNING_SECRET",
  "WEBHOOK_SIGNING_SECRET_PREVIOUS",
];

function sources(dir) {
  return readdirSync(root + dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      return /^(node_modules|\.next|__tests__|e2e|coverage)$/.test(entry.name) ? [] : sources(path);
    }
    return /\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [path] : [];
  });
}

function keysReadByCode() {
  const keys = new Set();
  const patterns = [
    /process\.env\.([A-Z][A-Z0-9_]+)/g,
    /\b(?:env|str|int|bool|list|seconds|readEnvThreshold)\(\s*"([A-Z][A-Z0-9_]+)"/g,
  ];
  for (const file of [...sources("backend/src"), ...sources("frontend")]) {
    const text = read(file);
    for (const pattern of patterns) for (const match of text.matchAll(pattern)) keys.add(match[1]);
  }
  for (const file of readdirSync(root).filter((name) => /^docker-compose.*\.yml$/.test(name))) {
    for (const match of read(file).matchAll(/\$\{([A-Z][A-Z0-9_]+)/g)) keys.add(match[1]);
  }
  return [...keys].filter((key) => !IGNORED.test(key)).sort();
}

describe("environment configuration reference", () => {
  it("lists every key read by the backend, frontend and Compose files", () => {
    const keys = keysReadByCode();
    assert.ok(keys.length > 100, `expected to find the configuration keys, found ${keys.length}`);
    assert.deepEqual(
      keys.filter((key) => !documented.has(key)),
      [],
      "add these keys to docs/deployment/environment-reference.md",
    );
  });

  it("never gives a secret an example value", () => {
    for (const key of SECRETS) assert.equal(documented.get(key), "Secret: none shown", key);
  });

  it("keeps secrets empty or commented in the example env files", () => {
    for (const file of ["backend/.env.example", "frontend/.env.local.example"]) {
      for (const line of read(file).split("\n")) {
        const [, key, value] = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim()) ?? [];
        if (!SECRETS.includes(key) || key === "MONGODB_URI") continue;
        assert.equal(value, "", `${file} must not set ${key}`);
      }
    }
    assert.doesNotMatch(read("backend/.env.example"), /^MONGODB_URI=.*\/\/[^/\n]*@/m, "no credentials in MONGODB_URI");
  });
});
