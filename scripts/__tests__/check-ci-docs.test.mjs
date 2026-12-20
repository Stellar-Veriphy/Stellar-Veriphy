import assert from "node:assert/strict";
import { test } from "node:test";
import { findUndocumented, workflowCommands } from "../check-ci-docs.mjs";

const workflow = `
steps:
  - run: pnpm install --frozen-lockfile
  - name: Test
    run: cargo test --lib
  - run: |
      echo multi-line
  - run: cat report.md >> "$GITHUB_STEP_SUMMARY"
  - run: bash smoke.sh "\${{ inputs.url }}"
`;

const doc = (commands) => `## 12. CI\n\n\`\`\`bash\n${commands}\n\`\`\`\n\n## 13. Next\n`;

test("extracts runnable single-line commands", () => {
  assert.deepEqual(workflowCommands(workflow), [
    "pnpm install --frozen-lockfile",
    "cargo test --lib",
    "bash smoke.sh",
  ]);
});

test("accepts env prefixes and trailing comments", () => {
  const commands = 'pnpm install --frozen-lockfile # once\nA="b c" cargo test --lib\nbash smoke.sh';
  assert.deepEqual(findUndocumented({ "ci.yml": workflow }, doc(commands)), []);
});

test("does not accept a longer command as a match", () => {
  const commands = "pnpm install --frozen-lockfile\ncargo test --lib event_compat\nbash smoke.sh";
  assert.deepEqual(findUndocumented({ "ci.yml": workflow }, doc(commands)), [
    { file: "ci.yml", command: "cargo test --lib" },
  ]);
});
