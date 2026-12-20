import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { checkBoundaries } from "../check-package-boundaries.mjs";

function check(files, exceptions = []) {
  const root = mkdtempSync(join(tmpdir(), "boundaries-"));
  const all = {
    "pnpm-workspace.yaml": 'packages:\n  - "app"\n  - "packages/*"\n',
    "app/package.json": JSON.stringify({ name: "app" }),
    "packages/lib/package.json": JSON.stringify({
      name: "@demo/lib",
      exports: { ".": "./index.ts", "./utils/*": "./utils/*.ts", "./types": "./types.ts" },
    }),
    ...files,
  };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  try {
    return checkBoundaries(root, exceptions);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("exported paths and imports within a package are allowed", () => {
  const { violations } = check({
    "app/src/a.ts": [
      'import { a } from "@demo/lib";',
      'import type { T } from "@demo/lib/types";',
      'const h = await import("@demo/lib/utils/hash");',
      'import b from "../b";',
      'import other from "@demo/library/private";',
    ].join("\n"),
    "packages/lib/tests/a.test.ts": 'import { a } from "../internal/secret";',
  });
  assert.deepEqual(violations, []);
});

test("unexported subpaths and relative imports into a sibling are reported", () => {
  const { violations } = check({
    "app/src/a.ts": [
      'import a from "@demo/lib/internal/secret";',
      'export * from "../../packages/lib/internal/secret";',
      'const c = require("@demo/lib/index");',
      'jest.mock("@demo/lib/private");',
    ].join("\n"),
  });
  assert.deepEqual(
    violations.map((v) => v.line),
    [1, 2, 3, 4]
  );
});

test("commented-out imports are ignored", () => {
  const { violations } = check({
    "app/a.ts": '// import x from "@demo/lib/x";\n/*\n * import y from "@demo/lib/y";\n */\n',
  });
  assert.deepEqual(violations, []);
});

test("listed exceptions are tolerated and stale ones are reported", () => {
  const used = { file: "app/a.ts", specifier: "@demo/lib/x" };
  const unused = { file: "app/gone.ts", specifier: "@demo/lib/y" };
  const result = check({ "app/a.ts": 'import x from "@demo/lib/x";\n' }, [used, unused]);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.stale, [unused]);
});
