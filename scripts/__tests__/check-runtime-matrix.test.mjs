import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRuntimeMatrix } from "../check-runtime-matrix.mjs";

const input = (overrides = {}) => ({
  pkg: {
    packageManager: "pnpm@10.0.0",
    engines: { node: "^20.0.0 || ^22.0.0", pnpm: "10.0.0" },
  },
  nvmrc: "20\n",
  workflows: {
    "ci.yml": 'env:\n  NODE_VERSION: "20"\nnode-version: ${{ env.NODE_VERSION }}\n',
    "release.yml": "node-version: '22'\n",
  },
  dockerfiles: { Dockerfile: "FROM node:20-slim\nRUN npm i -g pnpm@10.0.0\n" },
  docs: { "README.md": "Node.js 20 or 22. Run it with `node:test`." },
  ...overrides,
});

const expectProblem = (overrides, pattern) =>
  assert.match(checkRuntimeMatrix(input(overrides)).join("\n"), pattern);

test("accepts a consistent matrix", () => {
  assert.deepEqual(checkRuntimeMatrix(input()), []);
});

test("rejects versions that differ between CI, .nvmrc and Docker", () => {
  expectProblem({ workflows: { "ci.yml": "node-version: 18\n" } }, /uses Node\.js 18/);
  expectProblem({ workflows: { "ci.yml": "node-version: 20\n" } }, /no workflow tests it/);
  expectProblem({ nvmrc: "24" }, /\.nvmrc/);
  expectProblem({ dockerfiles: { Dockerfile: "FROM node:24\n" } }, /node:24/);
  expectProblem({ dockerfiles: { Dockerfile: "RUN npm i -g pnpm@9.0.0\n" } }, /pnpm 9\.0\.0/);
  expectProblem(
    { workflows: { "ci.yml": "uses: pnpm/action-setup@v4\n  with:\n    version: 9\n" } },
    /remove "version:"/
  );
});

test("rejects documentation that presents untested versions", () => {
  for (const claim of [
    "Node.js 20+",
    "| **Node.js** | `>= 20.0.0` |",
    "node-%3E%3D20-brightgreen",
    "Node.js 18.x",
  ]) {
    expectProblem({ docs: { "README.md": claim } }, /README\.md:1:/);
  }
});
