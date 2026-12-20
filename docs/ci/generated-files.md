# Generated file checks

[`.github/workflows/generated-files.yml`](../../.github/workflows/generated-files.yml) fails a pull request when a committed generated file no longer matches its source inputs.

```bash
pnpm check:generated
```

The check never rewrites files. A failure names the stale file and the command that regenerates it.

| File             | Source inputs                               | Regenerate with                |
| ---------------- | ------------------------------------------- | ------------------------------ |
| `pnpm-lock.yaml` | `package.json` files, `pnpm-workspace.yaml` | `pnpm install --lockfile-only` |

To cover another file, add its check-mode command to `TARGETS` in [`scripts/check-generated-files.mjs`](../../scripts/check-generated-files.mjs).

## Not covered

- **`docs/api/openapi.json`.** `scripts/api-schema.mjs --check` exists but cannot run yet: `backend/src/server.ts` does not load and exports no route table, and the committed file was not produced by the script. Add it once the generator reproduces the committed file.
- **`docs/operations/{api,storage-keys,struct-snapshot}-*.txt`.** These are produced by a script but describe the _deployed_ contracts, and `upgrade-safety-check.sh` compares new source against them. Regenerating them to match current source would hide the changes that check exists to catch.
