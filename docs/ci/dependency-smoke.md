# Dependency update smoke tests

[`.github/workflows/dependency-smoke.yml`](../../.github/workflows/dependency-smoke.yml) runs on pull requests that touch a `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml`.

```bash
pnpm install --frozen-lockfile
pnpm smoke:deps                        # every package
pnpm smoke:deps --package backend      # one package
pnpm smoke:deps --list                 # show the commands without running them
```

## Reading a failure

| Where it fails                        | Meaning                                                               |
| ------------------------------------- | --------------------------------------------------------------------- |
| `Install (clean, frozen lockfile)`    | `pnpm-lock.yaml` disagrees with a `package.json`.                     |
| Job `Smoke (<package>)`               | The package that broke.                                               |
| `<package>:build` annotation          | It no longer compiles (`typecheck` for `shared`, which has no build). |
| `<package>:critical-tests` annotation | It compiles, but a listed behaviour changed.                          |

Every step runs even if an earlier one fails, and the job summary lists the result of each.

## Critical tests

The lists live in [`scripts/dependency-smoke.mjs`](../../scripts/dependency-smoke.mjs): the whole `shared` suite, plus named backend and frontend tests for verification status, retries, security policy, hashing and transactions. It is a smoke path, not a replacement for the full suites.

Backend tests `checksum-scanner`, `security-service` and `verification-cancellation` are not listed because they already fail without any dependency change. Add them once they are fixed.
