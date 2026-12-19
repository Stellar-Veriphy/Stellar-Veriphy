#!/usr/bin/env node
/**
 * Validates the compatibility matrix in docs/INTEGRATION_GUIDE.md against
 * package.json and the local runtime versions.
 *
 * Fails (exit code 1) when documented automated guarantees drift from the
 * actual package/runtime configuration.
 *
 * Usage: node scripts/check-compatibility.mjs
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const GUIDE_PATH = resolve(ROOT, 'docs/INTEGRATION_GUIDE.md');
const PKG_PATH = resolve(ROOT, 'package.json');
const CONTRACT_BASELINE_PATH = resolve(
  ROOT,
  'contracts/compatibility-baseline.json'
);
const CONTRACT_CHANGELOG_PATH = resolve(
  ROOT,
  'contracts/BREAKING_CHANGES.md'
);

const errors = [];
const warnings = [];

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}

function readText(path, label) {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    fail(`Unable to read ${label} at ${path}: ${err.message}`);
    return null;
  }
}

/**
 * Extracts the compatibility matrix section from the integration guide.
 * The section is expected to start with a heading containing
 * "Compatibility Matrix" and end at the next heading of the same or
 * higher level.
 */
function extractMatrixSection(markdown) {
  const lines = markdown.split(/\r?\n/);
  let start = -1;
  let startLevel = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (match && /compatibility\s+matrix/i.test(match[2])) {
      start = i;
      startLevel = match[1].length;
      break;
    }
  }

  if (start === -1) {
    return null;
  }

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const match = /^(#{1,6})\s+/.exec(lines[i]);
    if (match && match[1].length <= startLevel) {
      end = i;
      break;
    }
  }

  return lines.slice(start, end).join('\n');
}

/**
 * Parses the first markdown table found in the given section.
 * Returns { headers, rows } where each row is an object keyed by header.
 */
function parseFirstTable(section) {
  const lines = section.split(/\r?\n/);
  const tableLines = [];
  let inTable = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      inTable = true;
      tableLines.push(trimmed);
    } else if (inTable) {
      break;
    }
  }

  if (tableLines.length < 2) {
    return null;
  }

  const splitRow = (row) =>
    row
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());

  const headers = splitRow(tableLines[0]);
  const separator = splitRow(tableLines[1]);

  if (!separator.every((cell) => /^:?-{2,}:?$/.test(cell))) {
    return null;
  }

  const rows = tableLines.slice(2).map((line) => {
    const cells = splitRow(line);
    const row = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? '';
    });
    return row;
  });

  return { headers, rows };
}

function normalizeVersion(version) {
  return String(version).trim().replace(/^v/i, '');
}

function parseMajor(version) {
  const match = /^(\d+)/.exec(normalizeVersion(version));
  return match ? Number(match[1]) : null;
}

function parseMajorMinor(version) {
  const match = /^(\d+)\.(\d+)/.exec(normalizeVersion(version));
  return match ? `${match[1]}.${match[2]}` : null;
}

function findColumn(headers, pattern) {
  return headers.find((header) => pattern.test(header)) ?? null;
}

/**
 * Contract interface compatibility checks.
 *
 * The externally consumed contract surface (public entry points, persisted
 * struct fields, DataKey variants, and privileged entry points) is snapshotted
 * into `contracts/compatibility-baseline.json`. CI compares the current
 * surface against that approved baseline and fails on unintended drift.
 *
 * Intentional breaking changes must be documented in
 * `contracts/BREAKING_CHANGES.md` with a rationale and a migration note, and
 * the baseline must be regenerated in the same change.
 */
function loadContractSurfaceHelpers() {
  const helperPath = resolve(ROOT, 'scripts/lib/contract-surface.mjs');
  if (!existsSync(helperPath)) {
    fail(
      `Missing shared contract-surface helpers at ${helperPath}. Contract compatibility cannot be verified.`
    );
    return null;
  }
  return import(helperPath);
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function diffSnapshots(baseline, current) {
  const changes = [];
  const sections = new Set([
    ...Object.keys(baseline ?? {}),
    ...Object.keys(current ?? {}),
  ]);

  for (const section of sections) {
    const before = baseline?.[section] ?? [];
    const after = current?.[section] ?? [];
    const beforeSet = new Set(before.map(stableStringify));
    const afterSet = new Set(after.map(stableStringify));

    for (const item of before) {
      if (!afterSet.has(stableStringify(item))) {
        changes.push({ section, kind: 'removed', item });
      }
    }
    for (const item of after) {
      if (!beforeSet.has(stableStringify(item))) {
        changes.push({ section, kind: 'added', item });
      }
    }
  }

  return changes;
}

function hasDocumentedBreakingChange(changes) {
  if (!existsSync(CONTRACT_CHANGELOG_PATH)) {
    return false;
  }

  let changelog;
  try {
    changelog = readFileSync(CONTRACT_CHANGELOG_PATH, 'utf8');
  } catch {
    return false;
  }

  const hasRationale = /(?:rationale|reason)\s*[:\-]\s*\S/i.test(changelog);
  const hasMigration = /(?:migration(?:\s+note)?|migrate)\s*[:\-]\s*\S/i.test(
    changelog
  );

  if (!hasRationale || !hasMigration) {
    return false;
  }

  // Every removed/changed surface item must be referenced in the changelog.
  return changes
    .filter((change) => change.kind === 'removed')
    .every((change) => {
      const identifier =
        typeof change.item === 'string'
          ? change.item
          : change.item?.name ?? change.item?.id ?? '';
      return identifier.length > 0 && changelog.includes(identifier);
    });
}

async function checkContractInterfaces() {
  const helpers = await loadContractSurfaceHelpers();
  if (!helpers) {
    return;
  }

  let current;
  try {
    current = await helpers.buildContractSurfaceSnapshot(ROOT);
  } catch (err) {
    fail(`Unable to build contract surface snapshot: ${err.message}`);
    return;
  }

  if (!existsSync(CONTRACT_BASELINE_PATH)) {
    fail(
      `Missing approved contract baseline at ${CONTRACT_BASELINE_PATH}. Generate it with "node scripts/check-compatibility.mjs --update-baseline" and commit the result.`
    );
    return;
  }

  let baseline;
  try {
    baseline = JSON.parse(readFileSync(CONTRACT_BASELINE_PATH, 'utf8'));
  } catch (err) {
    fail(
      `Contract baseline at ${CONTRACT_BASELINE_PATH} is not valid JSON: ${err.message}`
    );
    return;
  }

  const changes = diffSnapshots(baseline, current);
  if (changes.length === 0) {
    return;
  }

  if (hasDocumentedBreakingChange(changes)) {
    warn(
      `Contract interface drift detected (${changes.length} change(s)) and documented in contracts/BREAKING_CHANGES.md.`
    );
    return;
  }

  for (const change of changes) {
    const identifier =
      typeof change.item === 'string'
        ? change.item
        : change.item?.name ?? change.item?.id ?? JSON.stringify(change.item);
    fail(
      `Contract interface drift in "${change.section}": ${change.kind} ${identifier}. If intentional, document the rationale and migration note in contracts/BREAKING_CHANGES.md and regenerate contracts/compatibility-baseline.json.`
    );
  }
}

async function updateContractBaseline() {
  const helpers = await loadContractSurfaceHelpers();
  if (!helpers) {
    report();
    return;
  }

  let current;
  try {
    current = await helpers.buildContractSurfaceSnapshot(ROOT);
  } catch (err) {
    fail(`Unable to build contract surface snapshot: ${err.message}`);
    report();
    return;
  }

  const { writeFileSync } = await import('node:fs');
  writeFileSync(
    CONTRACT_BASELINE_PATH,
    `${JSON.stringify(current, null, 2)}\n`,
    'utf8'
  );
  console.log(
    `Updated contract compatibility baseline at ${CONTRACT_BASELINE_PATH}.`
  );
}

async function main() {
  if (process.argv.includes('--update-baseline')) {
    await updateContractBaseline();
    return;
  }

  await checkContractInterfaces();

  const guide = readText(GUIDE_PATH, 'docs/INTEGRATION_GUIDE.md');
  const pkgRaw = readText(PKG_PATH, 'package.json');

  if (guide === null || pkgRaw === null) {
    report();
    return;
  }

  let pkg;
  try {
    pkg = JSON.parse(pkgRaw);
  } catch (err) {
    fail(`package.json is not valid JSON: ${err.message}`);
    report();
    return;
  }

  const section = extractMatrixSection(guide);
  if (section === null) {
    fail(
      'docs/INTEGRATION_GUIDE.md does not contain a "Compatibility Matrix" section.'
    );
    report();
    return;
  }

  // --- Maintenance owner and review cadence -------------------------------
  const ownerMatch = /(?:maintenance\s+owner|owner)\s*[:\-]\s*(.+)/i.exec(section);
  if (!ownerMatch || ownerMatch[1].trim().length === 0) {
    fail(
      'Compatibility matrix must name a maintenance owner (e.g. "Maintenance owner: @team").'
    );
  }

  const cadenceMatch = /(?:review\s+cadence|cadence)\s*[:\-]\s*(.+)/i.exec(section);
  if (!cadenceMatch || cadenceMatch[1].trim().length === 0) {
    fail(
      'Compatibility matrix must state a review cadence (e.g. "Review cadence: quarterly").'
    );
  }

  // --- Table presence -----------------------------------------------------
  const table = parseFirstTable(section);
  if (!table || table.rows.length === 0) {
    fail('Compatibility matrix section must contain a markdown table with at least one row.');
    report();
    return;
  }

  const { headers, rows } = table;

  const clientCol = findColumn(headers, /client|surface|integration/i);
  const runtimeCol = findColumn(headers, /runtime|node/i);
  const guaranteeCol = findColumn(headers, /guarantee|automated|ci|verified/i);

  if (!clientCol) {
    fail(
      `Compatibility matrix table is missing a client/surface column. Found headers: ${headers.join(', ')}`
    );
  }
  if (!runtimeCol) {
    fail(
      `Compatibility matrix table is missing a runtime column. Found headers: ${headers.join(', ')}`
    );
  }
  if (!guaranteeCol) {
    warn(
      `Compatibility matrix table has no automated-guarantee column; automated claims cannot be verified.`
    );
  }

  // --- package.json engines ----------------------------------------------
  const engines = pkg.engines ?? {};
  const nodeEngine = engines.node;
  const pkgNodeMajor = nodeEngine ? parseMajor(nodeEngine) : null;

  if (!nodeEngine) {
    warn('package.json does not declare an "engines.node" range.');
  }

  // --- Validate runtime claims against package.json engines --------------
  if (runtimeCol) {
    for (const row of rows) {
      const runtimeCell = row[runtimeCol] ?? '';
      const major = parseMajor(runtimeCell);
      if (major === null) {
        fail(
          `Compatibility matrix row "${row[clientCol] ?? '?'}" has an unparseable runtime value: "${runtimeCell}".`
        );
        continue;
      }

      if (pkgNodeMajor !== null && major !== pkgNodeMajor) {
        fail(
          `Runtime drift: matrix row "${row[clientCol] ?? '?'}" claims Node ${major}, but package.json engines.node is "${nodeEngine}" (major ${pkgNodeMajor}).`
        );
      }
    }
  }

  // --- Validate automated guarantees -------------------------------------
  if (guaranteeCol) {
    const automatedRows = rows.filter((row) =>
      /automated|ci|verified|enforced/i.test(row[guaranteeCol] ?? '')
    );

    if (automatedRows.length === 0) {
      warn(
        'No rows in the compatibility matrix state an automated guarantee; nothing for CI to enforce.'
      );
    }

    // Any row claiming an automated guarantee must reference a concrete
    // runtime version that matches package.json engines.
    for (const row of automatedRows) {
      const runtimeCell = runtimeCol ? row[runtimeCol] ?? '' : '';
      const major = parseMajor(runtimeCell);
      if (major === null) {
        fail(
          `Automated guarantee claimed for "${row[clientCol] ?? '?'}" but runtime "${runtimeCell}" is not a concrete version.`
        );
      } else if (pkgNodeMajor !== null && major !== pkgNodeMajor) {
        fail(
          `Automated guarantee drift for "${row[clientCol] ?? '?'}": documented Node ${major} does not match package.json engines.node "${nodeEngine}".`
        );
      }
    }
  }

  // --- Validate client version claims against package.json dependencies --
  const deps = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.peerDependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
  };

  if (clientCol) {
    for (const row of rows) {
      const clientCell = row[clientCol] ?? '';
      const versionMatch = /(\d+\.\d+(?:\.\d+)?)/.exec(clientCell);
      if (!versionMatch) {
        continue;
      }

      const documented = versionMatch[1];
      const depName = Object.keys(deps).find((name) =>
        clientCell.toLowerCase().includes(name.toLowerCase())
      );

      if (!depName) {
        continue;
      }

      const depRange = deps[depName];
      const depMajorMinor = parseMajorMinor(depRange);
      const docMajorMinor = parseMajorMinor(documented);

      if (depMajorMinor && docMajorMinor && depMajorMinor !== docMajorMinor) {
        fail(
          `Client version drift for "${depName}": matrix documents ${documented}, but package.json declares "${depRange}".`
        );
      }
    }
  }

  report();
}

function report() {
  for (const message of warnings) {
    console.warn(`WARN: ${message}`);
  }

  if (errors.length > 0) {
    for (const message of errors) {
      console.error(`ERROR: ${message}`);
    }
    console.error(
      `\nCompatibility check failed with ${errors.length} error(s). Update docs/INTEGRATION_GUIDE.md or package.json so documented guarantees match.`
    );
    process.exit(1);
  }

  console.log('Compatibility matrix check passed.');
}

main().catch((err) => {
  console.error(`ERROR: Unexpected failure: ${err.message}`);
  process.exit(1);
});