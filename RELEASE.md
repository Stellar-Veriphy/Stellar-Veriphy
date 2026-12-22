# Automated Release Process

This project uses [semantic-release](https://semantic-release.gitbook.io/) to automate versioning and package releases based on commit messages.

## How It Works

Semantic-release automatically:

- Analyzes commit messages using the [Angular commit convention](https://github.com/angular/angular/blob/master/CONTRIBUTING.md#-commit-message-guidelines)
- Determines the next version number (major, minor, or patch)
- Creates a changelog with all changes since the last release
- Creates a git tag for the release
- Publishes a GitHub release
- Updates `CHANGELOG.md` and `package.json`

## Commit Message Format

Commits must follow the Angular commit convention to trigger releases:

### Format

```
<type>(<scope>): <subject>

<body>

<footer>
```

### Types

- **feat**: A new feature (triggers MINOR version bump)
- **fix**: A bug fix (triggers PATCH version bump)
- **BREAKING CHANGE**: In the footer indicates MAJOR version bump
- **docs**: Documentation only (no version bump)
- **style**: Code style changes (no version bump)
- **refactor**: Code refactoring (no version bump)
- **perf**: Performance improvements (no version bump)
- **test**: Adding or updating tests (no version bump)
- **chore**: Maintenance tasks (no version bump)
- **ci**: CI/CD changes (no version bump)

### Examples

**New feature:**

```
feat(contracts): add new verification method
```

**Bug fix:**

```
fix(frontend): resolve memory leak in certificate list
```

**Breaking change:**

```
feat(api): redesign contract interface

BREAKING CHANGE: Old contract interface no longer supported
```

## Automated Releases

Releases are automatically triggered on push to:

- `main` - Production releases
- `beta` - Beta releases
- `alpha` - Alpha pre-releases

The release workflow:

1. Runs on every push to main/beta/alpha branches
2. Analyzes commits since last release
3. Determines version and changelog
4. Creates GitHub release and tags
5. Updates repository with version changes

## Manual Releases

To trigger a release manually (if needed):

```bash
# Install semantic-release if not already installed
pnpm install

# Run the release process
pnpm release
```

Environment variables required for manual releases:

- `GITHUB_TOKEN` - GitHub personal access token with repo and release permissions

## Release candidate validation

Cut a candidate as `release/vX.Y.Z`. Pushes to `release/**` and pull requests
targeting it run two workflows; both can also be started manually from the
Actions tab.

**Required** — [`release-validation.yml`](.github/workflows/release-validation.yml).
Do not publish unless its **Release gate** job passes.

| Job               | Checks                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| Assurance         | Secret scan, dependency-license inventory, security headers                                         |
| Repository checks | Package boundaries, CI tooling and deployment config tests, manifest examples, compatibility matrix |
| Node suites       | Frontend lint, typecheck, shared, backend and frontend tests, frontend and backend builds           |
| Contracts         | `cargo fmt`, `clippy`, release Wasm build and tests for each contract                               |

**Optional** — [`release-optional-checks.yml`](.github/workflows/release-optional-checks.yml):
Playwright browser tests and Stryker mutation tests. Failures are worth reading
but do not block the release.

To enforce the gate, add a branch protection rule for `release/**` that requires
the **Release gate** status check.

## Release Notes

Before moving a tested candidate to production, complete the [staging-to-production promotion checklist](docs/operations/promotion-checklist.md). Attach the completed record to the release, including environment configuration differences and rollback readiness.

## Container image metadata

The final `Dockerfile` runtime image carries these public OCI labels:

| Label | Value |
| --- | --- |
| `org.opencontainers.image.source` | Canonical repository URL |
| `org.opencontainers.image.revision` | `VCS_REF`: full source commit SHA |
| `org.opencontainers.image.version` | `VERSION`: release tag/version, or a unique candidate identifier |

Release image builders must pass `--build-arg VCS_REF=<full-commit-sha> --build-arg VERSION=<release-tag>` to the Docker build. Local builds default to `unknown` and `development`; these defaults are not acceptable promotion evidence. No automatic release metadata injection is implied by these defaults.

Operators can read labels without starting the image using `docker image inspect <image@sha256:digest> --format '{{json .Config.Labels}}'`. Compare the revision and version with the approved release and record the immutable digest as well; labels provide traceability, not proof of authenticity. Follow the release assurance procedure below for artifact verification. Only public identifiers belong in labels or build arguments: never pass tokens, credentials, connection strings, or environment dumps. The same image may move between environments, so the deployment record identifies its environment.

## Release artifact evidence

Supported releases must pass the [release assurance and artifact verification
procedure](docs/security/release-assurance.md). The release provenance workflow
attaches application build archives, source revision, SHA-256 checksums, an
integrity statement, and a signed provenance bundle after publication. Do not
promote a release until that workflow succeeds. Link its run and attached
verification assets in the release notes, alongside the dependency-license
inventory and security-header results. Manual local semantic-release execution
alone does not produce this evidence.

Release notes are automatically generated from:

- Commit messages
- Pull request titles and descriptions
- Labels on merged pull requests

The changelog is updated in `CHANGELOG.md` with each release.

## Release Notes Template

Use the following template when summarizing milestone work for a release. Copy it into the GitHub release description (or a milestone summary) and fill in the placeholders. Both contributors and maintainers can use it to keep release communication consistent.

```markdown
# Release vX.Y.Z

**Release date:** YYYY-MM-DD
**Milestone:** [Milestone name](link-to-milestone)
**Compare:** [vPREVIOUS...vX.Y.Z](link-to-compare)

## Features

- Description of the feature ([#PR](link-to-pr))

## Fixes

- Description of the fix ([#PR](link-to-pr))

## Known Issues

- Description of the known issue and any workaround ([#ISSUE](link-to-issue))

## Additional Links

- Changelog: [CHANGELOG.md](link-to-changelog)
- Documentation: [docs](link-to-docs)
```

### How to use it

- **Contributors:** When your work is part of a milestone, add a short entry under the relevant section (Features or Fixes) in the milestone's release notes draft, linking the PR. Flag anything unresolved under Known Issues.
- **Maintainers:** Before publishing a release, copy the template into the GitHub release, replace the version, date, and link placeholders, group merged PRs under Features and Fixes, and list any open or deferred items under Known Issues.
- Keep entries concise and user-facing, and always include links so readers can trace changes back to PRs and issues.

## Data migration releases

Releases that include schema changes or indexed data migrations must attach the completed **release data migration checklist** to the release notes (see the [release data migration checklist](docs/operations/release-data-migration-checklist.md)). The checklist must explicitly cover:

- **Backups** — verified backups taken before the migration runs
- **Validation** — pre- and post-migration validation steps and expected results
- **Rollback** — tested rollback procedure and decision criteria
- **Data ownership** — the data owner accountable for the migration
- **Approvals** — sign-off from the required approvers before deployment

Link the completed checklist in the release notes and follow the deployment procedures in [DEPLOYMENT.md](DEPLOYMENT.md).

## Contract release checklist

Use this checklist before shipping any contract revision. Every item must be checked and its evidence attached to the release notes or the linked pull request before the release is promoted.

### Verification

- [ ] **Cargo tests pass** — run `cargo test` for the affected contract crates and attach the CI run link.
- [ ] **Contract smoke tests pass** — run `scripts/contracts-smoke.sh` and attach the CI run link or terminal output.
- [ ] **Contract read-only tests pass** — run the contract read-only test suite and attach the CI run link.
- [ ] **Deployment verification passes** — run `scripts/verify-deployment.sh` against the target network and attach its output.

### Address records

- [ ] **Deployment log updated** — add an entry for the new contract revision to the deployment log, including network, contract ID, revision/commit, and date.
- [ ] **Per-network contract IDs validated** — run `scripts/validate-contract-deploy-config.mjs` and attach the output confirming all configured contract IDs match the deployed addresses.

### Release notes

- [ ] **Release notes drafted** — include the contract revision, affected contract IDs per network, breaking changes, migration steps (if any), and links to the evidence artifacts below.
- [ ] **Evidence linked** — link the CI runs, `scripts/verify-deployment.sh` output, and deployment log entries in the release notes.

### Approvals

- [ ] **Contract maintainer approval** — a contract maintainer has reviewed the diff and the evidence above.
- [ ] **Operations approval** — an operations reviewer has confirmed the address records and deployment verification output.
- [ ] **Security approval (if applicable)** — required when the revision changes access control, upgrade authority, or verification logic.

### Evidence artifacts

Attach or link the following so reviewers can identify them:

- CI run URLs for cargo tests, `scripts/contracts-smoke.sh`, and contract read-only tests
- Output of `scripts/verify-deployment.sh`
- Output of `scripts/validate-contract-deploy-config.mjs`
- Deployment log entry (commit or PR link)
- Reviewer approval links (PR reviews or signed-off checklist)

## Branches

- **main**: Production-ready releases
- **beta**: Beta releases (prerelease versions)
- **alpha**: Alpha releases (prerelease versions)

All branches support automatic releases when commits are pushed.

## GitHub Secrets

The following secrets must be configured in the GitHub repository for automatic releases:

- `GITHUB_TOKEN` - Automatically available (provided by GitHub Actions)
- `NPM_TOKEN` - (Optional) For publishing to npm registry

## Troubleshooting

### No release created

- Check that commits follow the Angular convention
- Ensure the commit type triggers a version bump (feat, fix, or BREAKING CHANGE)
- Review GitHub Actions logs for semantic-release errors

### Release failed

- Verify GitHub token has correct permissions
- Check branch protection rules allow releases
- Ensure `package.json` and `CHANGELOG.md` are writable

## References

- [Semantic Release Documentation](https://semantic-release.gitbook.io/)
- [Angular Commit Convention](https://github.com/angular/angular/blob/master/CONTRIBUTING.md#-commit-message-guidelines)
- [Conventional Commits](https://www.conventionalcommits.org/)
