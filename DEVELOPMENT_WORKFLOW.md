# Development Workflow

This document describes the end-to-end development workflow for StellarVeriphy — from setting up your local environment to getting code merged into `main`. It covers both the frontend (Next.js) and the smart contracts (Rust/Soroban).

For coding standards and style rules, see [STYLE-GUIDE.md](./STYLE-GUIDE.md). For contribution guidelines and PR process details, see [CONTRIBUTING.md](./CONTRIBUTING.md). If you hit setup or environment problems, see the [troubleshooting guide](./docs/troubleshooting.md) for fixes to common issues.

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Local Setup](#2-local-setup)
3. [Project Structure Overview](#3-project-structure-overview)
4. [Daily Development Cycle](#4-daily-development-cycle)
5. [Frontend Development](#5-frontend-development)
6. [Smart Contract Development](#6-smart-contract-development)
7. [Shared Package Development](#7-shared-package-development)
8. [Git Workflow](#8-git-workflow)
9. [Automated Quality Gates](#9-automated-quality-gates)
10. [Running the Full Stack Locally](#10-running-the-full-stack-locally)
11. [Docker-Based Development](#11-docker-based-development)
12. [Continuous Integration](#12-continuous-integration)
13. [Deployment Pipeline](#13-deployment-pipeline)
14. [Common Commands Reference](#14-common-commands-reference)

---

## 1. Prerequisites

For your first contribution, use the [onboarding guide](docs/onboarding.md). Install tools only for your area: documentation needs Git/editor; TypeScript needs Node.js/pnpm; contracts need Rust/Stellar; the backend needs MongoDB. Wallets and Docker are optional unless your workflow uses them. Use [common contributor tasks](docs/contributor-tasks.md) for focused checks and release validation.

Install the following tools before starting.

| Tool | Minimum Version | Install |
|---|---|---|
| **Node.js** | `20.x` or `22.x` | [nodejs.org](https://nodejs.org) |
| **pnpm** | `10.18.2` (pinned) | Use the [onboarding instructions](docs/onboarding.md#environment-setup) |
| **Rust** | current `stable` | [rustup.rs](https://rustup.rs) |
| **Stellar CLI** | latest | `cargo install --locked stellar-cli --features opt` |
| **Docker** | latest | [docker.com](https://www.docker.com) (optional, for containerised dev) |
| **Freighter Wallet** | latest | Browser extension for Stellar wallet interactions |

After installing Rust, add the WebAssembly target required by Soroban:

```bash
rustup target add wasm32-unknown-unknown
```

Verify everything is in place:

```bash
node -v          # should print v20.x.x or v22.x.x
pnpm -v          # should print 10.18.2
rustc --version  # should print stable toolchain
stellar --version
```

If any of these commands fail or print an unexpected version, see the [troubleshooting guide](./docs/troubleshooting.md) for common setup and environment fixes.

### Supported runtime matrix

Only these versions are tested. Anything else may work but is not supported. `package.json` (`engines`, `packageManager`) is the source of truth and `pnpm check:runtime-matrix` keeps CI, `.nvmrc`, the Dockerfiles and the setup docs in step with it.

| Runtime | Version | What CI runs on it |
|---|---|---|
| Node.js | 20.x (default, `.nvmrc`) | Lint, unit tests, frontend and backend builds, bundle budgets, visual regression |
| Node.js | 22.x | Frontend and backend builds, security header tests, secret and licence scans, release packaging |
| pnpm | 10.18.2 | Every Node.js job; no other version is tested |
| Rust | current stable, `wasm32-unknown-unknown` | Contract format, Clippy, build and tests; no older toolchain is pinned |
| Python | 3.12 | Dependency maintenance script only |
| Operating system | Ubuntu (`ubuntu-latest`), x86-64 | All jobs |

Not tested: any other Node.js major; other package managers (npm, Yarn); macOS and Windows; any particular Stellar CLI release. The event replay and provenance recovery tools need at least release 22.18, and no workflow exercises them. Node.js 20 reached upstream end of life in April 2026.

---

## 2. Local Setup

### 2.1 Clone and install

```bash
git clone https://github.com/Stellar-Veriphy/Stellar-Veriphy.git
cd Stellar-Veriphy
pnpm install
```

`pnpm install` installs all workspace packages (frontend, shared) and registers git hooks via `husky`.

### 2.2 Configure environment variables

```bash
cp frontend/.env.local.example frontend/.env.local
```

Open `frontend/.env.local` and fill in the values relevant to your target network:

```env
# Which Stellar network to connect to
NEXT_PUBLIC_NETWORK=testnet           # testnet | mainnet | futurenet

# RPC endpoints
NEXT_PUBLIC_TESTNET_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_MAINNET_RPC_URL=https://mainnet.stellar.validationcloud.io/v1/soroban/rpc
NEXT_PUBLIC_FUTURENET_RPC_URL=https://rpc-futurenet.stellar.org

# Deployed contract addresses (leave empty until contracts are deployed)
NEXT_PUBLIC_ORACLE_CONTRACT_ID=
NEXT_PUBLIC_PROVENANCE_CONTRACT_ID=
NEXT_PUBLIC_REGISTRY_CONTRACT_ID=

# Enable in-memory mock wallet for local dev and e2e tests
NEXT_PUBLIC_MOCK_WALLET=true
```

### 2.3 Verify the setup

```bash
# Should start the Next.js dev server on http://localhost:3000
pnpm dev:frontend
```

If the dev server fails to start, `pnpm install` errors out, or environment variables are not picked up, check the [troubleshooting guide](./docs/troubleshooting.md) before opening an issue.

---

## 3. Project Structure Overview

```
Stellar-Veriphy/
├── contracts/
│   ├── oracle/        # Verification request orchestration, staking, SLA, disputes
│   ├── provenance/    # Provenance certificate minting and lifecycle
│   └── registry/      # TEE code hash registry, provider management, multisig
├── frontend/
│   ├── app/           # Next.js App Router pages and API routes
│   ├── components/    # Reusable React components
│   ├── features/      # Feature modules (grouped by domain)
│   ├── hooks/         # Custom React hooks
│   ├── services/      # Blockchain and external service clients
│   ├── context/       # React context providers
│   ├── utils/         # Frontend-only helpers
│   ├── types/         # TypeScript type declarations
│   └── e2e/           # Playwright end-to-end tests
├── packages/
│   └── shared/        # Shared TypeScript types and hashing utilities
├── docs/              # Architecture, ADRs, API docs, tutorials
├── scripts/
│   └── deploy/        # blue-green-deploy.sh for production
├── .github/
│   └── workflows/     # CI pipelines (see section 12)
└── .husky/            # pre-commit and pre-push git hooks
```

Each contract is an independent Rust crate. The frontend is a standard Next.js 15 application. The `packages/shared` library is consumed by the frontend and tested independently.

---

## 4. Daily Development Cycle

A typical development day follows this flow:

```
Sync with main
     │
     ▼
Create feature branch
     │
     ▼
Write code (frontend and/or contracts)
     │
     ▼
Run local tests
     │
     ▼
Stage and commit  ← pre-commit hook runs lint-staged automatically
     │
     ▼
Push branch       ← pre-push hook runs full frontend build automatically
     │
     ▼
Open Pull Request → CI runs (see section 12)
     │
     ▼
Review → Merge into main
```

---

## 5. Frontend Development

### 5.1 Starting the dev server

```bash
pnpm dev:frontend
```

The frontend runs at `http://localhost:3000` with Next.js hot module replacement active.

### 5.2 Building for production

```bash
pnpm build:frontend
```

A production build is also triggered automatically by the `pre-push` git hook on every push. If the build fails, the push is blocked.

### 5.3 Linting and type checking

```bash
# Run ESLint with auto-fix
pnpm check:frontend

# TypeScript type check across all workspace packages
pnpm typecheck

# Format all files with Prettier
pnpm format

# Check formatting without writing (CI mode)
pnpm format:check
```

### 5.4 Environment variable contract

- All frontend environment variables must be prefixed with `NEXT_PUBLIC_` to be accessible in the browser.
- `NEXT_PUBLIC_MOCK_WALLET=true` activates an in-memory wallet shim — no Freighter extension is needed for local development or e2e tests.
- Never commit `.env.local`. It is listed in `.gitignore`.

### 5.5 API routes

Health check and backend-facing endpoints live under `frontend/app/api/`. The `/api/health` endpoint is used by Docker's `HEALTHCHECK` directive and the blue-green deployment health polling loop.

---

## 6. Smart Contract Development

StellarVeriphy's three Soroban contracts are independent Rust crates. Each targets `wasm32-unknown-unknown` for on-chain execution.

### 6.1 Building contracts

Build all three contracts in one command:

```bash
pnpm build:contracts
```

Or build individually using the Stellar CLI:

```bash
cd contracts/oracle    && stellar contract build
cd contracts/provenance && stellar contract build
cd contracts/registry  && stellar contract build
```

The compiled `.wasm` files land in each contract's `target/wasm32-unknown-unknown/release/` directory.

### 6.2 Running contract tests

```bash
# Test a single contract
cd contracts/oracle    && cargo test
cd contracts/provenance && cargo test
cd contracts/registry  && cargo test

# Or run all contract tests from the workspace root via Docker
make test-contracts
```

Tests use `soroban-sdk testutils` with `Env::default()` and `env.mock_all_auths()`. The oracle contract's dev dependencies include `ed25519-dalek` for generating real cryptographic signatures in tests.

### 6.3 Generating contract documentation

```bash
pnpm docs:contracts
```

This runs `cargo doc --no-deps` for each contract. No CI workflow publishes the output.

### 6.4 Adding new contract functions

When adding a new public function to any contract:

1. Define the function in `src/lib.rs` with a Rustdoc `///` comment.
2. Add the corresponding error variant(s) to the contract's `Error` enum with an explicit, stable discriminant.
3. Emit a typed event using `#[contractevent]` if the operation produces observable side effects.
4. Write unit tests in `src/test.rs` covering the happy path, error cases, and auth requirements.
5. If the function modifies cross-contract behavior, update the relevant callers (Oracle ↔ Registry ↔ Provenance).

### 6.5 Storage conventions

| Storage type | Use for |
|---|---|
| `env.storage().instance()` | Contract-level singletons: admin address, contract addresses, global config |
| `env.storage().persistent()` | Long-lived per-entity data: certificates, provider records, stakes |
| `env.storage().temporary()` | Short-lived request data that should auto-expire: pending verification requests |

See [contracts/IMPLEMENTATION.md](./contracts/IMPLEMENTATION.md) for full storage, error enum, and event patterns.

### 6.6 Deploying contracts

Contracts are deployed with the `deploy.sh` script at the repository root:

```bash
export STELLAR_NETWORK=testnet
export STELLAR_ACCOUNT=your-account-name
# Optionally: export STELLAR_SECRET_KEY=your-secret-key

./deploy.sh
```

The script builds the WASM, uploads it to the network, and runs the `initialize` entrypoint. See [DEPLOYMENT.md](./DEPLOYMENT.md) for the full contract deployment reference.

---

## 7. Shared Package Development

The `packages/shared` library contains TypeScript types (`ContentManifest`, `ProvenanceCert`, `VerificationStatus`) and hashing utilities shared across the frontend and any future backend services.

```bash
# Run unit tests
cd packages/shared && pnpm test

# Run with coverage
cd packages/shared && pnpm test:coverage

# Run mutation tests (Stryker)
pnpm test:mutation
```

Changes to shared types often require corresponding updates in the frontend. Run `pnpm typecheck` from the workspace root after modifying shared types to catch breakage early.

---

## 8. Git Workflow

### 8.1 Branching strategy

All work happens on topic branches off `main`. Direct commits to `main` are not accepted.

| Branch type | Pattern | Example |
|---|---|---|
| Feature | `feature/<issue>-<slug>` | `feature/200-batch-mint` |
| Bug fix | `fix/<issue>-<slug>` | `fix/215-sla-threshold` |
| Docs | `docs/<issue>-<slug>` | `docs/220-workflow-guide` |
| Refactor | `refactor/<issue>-<slug>` | `refactor/180-provider-list` |
| Hotfix | `hotfix/<issue>-<slug>` | `hotfix/911-auth-bypass` |

```bash
git checkout main
git pull origin main
git checkout -b feature/200-batch-mint
```

### 8.2 Commit messages

Follow the [Conventional Commits](https://www.conventionalcommits.org/) format:

```
<type>(<scope>): <short summary>
```

Common types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`.

Common scopes: `oracle`, `provenance`, `registry`, `frontend`, `shared`, `ci`, `docs`.

Examples:

```
feat(provenance): add batch certificate minting (max 50 per call)
fix(oracle): use saturating_sub to prevent underflow in slash_stake
docs(registry): document TEE hash rotation policy
test(oracle): add SLA auto-suspension edge case coverage
```

### 8.3 Keeping branches up to date

Rebase your branch onto the latest `main` before opening a PR:

```bash
git fetch origin
git rebase origin/main
```

If conflicts arise in contract source files, resolve them carefully — duplicate constant or function definitions in Rust will cause compilation errors.

---

## 9. Automated Quality Gates

Two git hooks run automatically and cannot be bypassed without `--no-verify` (which is strongly discouraged).

### 9.1 pre-commit — `lint-staged`

Runs on every `git commit`. Only staged files are processed:

| File pattern | Actions |
|---|---|
| `frontend/**/*.{ts,tsx}` | `prettier --write` then `eslint --fix` |
| `**/*.{js,jsx,json,css,md,yml,yaml}` | `prettier --write` |
| `contracts/**/*.rs` | `rustfmt --edition 2021` |

If any tool exits with a non-zero code, the commit is aborted.

### 9.2 pre-push — frontend build

Runs the full Next.js production build (`pnpm build:frontend`) before every push. A failed build blocks the push entirely with:

```
❌ Frontend build failed. Fix errors before pushing.
```

This ensures no broken frontend code reaches the remote repository.

---

## 10. Running the Full Stack Locally

With the dev server running and `NEXT_PUBLIC_MOCK_WALLET=true` in `.env.local`, the frontend operates without a real wallet or deployed contracts. To test against real Soroban contracts on testnet:

1. Deploy the three contracts:

   ```bash
   export STELLAR_NETWORK=testnet
   export STELLAR_ACCOUNT=<your-account>
   ./deploy.sh
   ```

2. Copy the printed contract addresses into `.env.local`:

   ```env
   NEXT_PUBLIC_ORACLE_CONTRACT_ID=C...
   NEXT_PUBLIC_PROVENANCE_CONTRACT_ID=C...
   NEXT_PUBLIC_REGISTRY_CONTRACT_ID=C...
   NEXT_PUBLIC_MOCK_WALLET=false
   ```

3. Restart the dev server:

   ```bash
   pnpm dev:frontend
   ```

4. Use Freighter wallet configured for Stellar Testnet to interact with the application.

---

## 11. Docker-Based Development

### 11.1 Development container

```bash
# Start only the dev service (hot reload, port 3001)
docker compose --profile dev up dev

# Or use the Makefile shortcut
make up
```

The dev container mounts `./frontend`, `./packages`, and `./contracts` as live volumes, so file changes are reflected immediately.

### 11.2 Production image

```bash
# Build the production image
make build
# or
docker build -t stellarveriphy:latest .

# Run the production image
make run
# or
docker compose up app
```

The multi-stage `Dockerfile` builds:
1. **Stage 1** (`rust:1-slim`): Compiles all three contracts to `.wasm`.
2. **Stage 2** (`node:20-slim`): Installs pnpm, builds the Next.js frontend.
3. **Stage 3** (`node:20-slim`): Production runtime using a non-root `appuser`, prod-only deps, port 3000.

### 11.3 Makefile reference

```bash
make build            # Build production Docker image
make build-dev        # Build development Docker image
make build-contracts  # Build WASM contracts inside the dev container
make up               # Start docker-compose services
make down             # Stop docker-compose services
make test             # Run frontend tests inside the dev container
make test-contracts   # Run Rust cargo tests inside the dev container
make ci-build         # CI-specific image build
make ci-test          # CI-specific test run
```

---

## 12. Continuous Integration

Run these from the repository root before opening a pull request. They are the commands the workflows in `.github/workflows/` run; `pnpm check:ci-docs` fails when one is missing here.

Start every Node.js check from a frozen install:

```bash
pnpm install --frozen-lockfile
```

### 12.1 CI (`ci.yml`, every pull request)

Repository checks:

```bash
node --test scripts/__tests__/check-changelog.test.mjs
node scripts/check-changelog.mjs
node --test scripts/__tests__/check-ci-docs.test.mjs
node scripts/check-ci-docs.mjs
node --test scripts/__tests__/check-runtime-matrix.test.mjs
node scripts/check-runtime-matrix.mjs
node --test scripts/__tests__/check-clean-build.test.mjs
```

Frontend and backend:

```bash
pnpm check:frontend
pnpm build:frontend
pnpm --filter frontend test:coverage
pnpm build:backend
```

Clean build — copies only git-tracked files to a temporary directory, installs from the lockfile and builds backend and frontend. It reports missing or untracked prerequisites by name; `--preflight` skips the builds and `--keep` keeps the directory.

```bash
node scripts/check-clean-build.mjs
```

Contracts — run inside each of `contracts/oracle`, `contracts/provenance` and `contracts/registry`:

```bash
cargo fmt --check
cargo clippy --target wasm32-unknown-unknown --release -- -D warnings
cargo build --target wasm32-unknown-unknown --release
cargo test --lib
cargo test --lib event_compat
```

### 12.2 Frontend CI (`frontend-ci.yml`, changes under `frontend/`)

```bash
pnpm --filter frontend build
pnpm --filter frontend bundle:check   # BUNDLE_BUDGET_MODE=warn reports without failing
```

### 12.3 Release assurance (`release-assurance.yml`, also called by Deploy Smoke Tests)

CI uses Node.js 22 for this workflow.

```bash
node --test scripts/security/secret-scanner.test.mjs
node scripts/check-test-secrets.mjs
pnpm install --frozen-lockfile --ignore-scripts
node scripts/security/license-inventory.mjs
pnpm build:frontend
PLAYWRIGHT_WEB_SERVER_COMMAND="pnpm start" pnpm --filter frontend exec playwright test e2e/security-headers.spec.ts --project=chromium
```

Deploy Smoke Tests then runs:

```bash
bash scripts/ci/smoke-test.sh   # append a URL to also probe a running deployment
```

### 12.4 Visual regression (`visual-regression.yml`, changes under `frontend/` or `packages/shared/`)

```bash
pnpm --filter frontend exec playwright install --with-deps chromium
CI=true pnpm --filter frontend exec playwright test e2e/visual-regression.spec.ts e2e/record-verification.spec.ts --project=chromium
```

### 12.5 Dependency checks

`dependency-maintenance.yml` (Python 3.12, queries package registries):

```bash
python scripts/security/dependency-maintenance.py
```

`dependency-security.yml` runs Trivy v0.58.2 through GitHub Actions. With that version of the [Trivy CLI](https://trivy.dev) installed, the closest equivalent is:

```bash
trivy fs --scanners vuln --severity HIGH,CRITICAL --exit-code 1 .
docker build --tag stellarveriphy:security .
trivy image --scanners vuln --severity HIGH,CRITICAL --exit-code 1 stellarveriphy:security
```

CI additionally scans every literal image named in `docker-compose*.yml`.

### 12.6 Platform limitations

| Platform or tool | Limitation |
|---|---|
| Windows | Bash scripts (smoke tests, git hooks) need WSL or Git Bash. `NAME=value command` is Bash syntax; in PowerShell set `$env:NAME = "value"` first. |
| macOS and Windows | `playwright install --with-deps` installs Linux system packages; drop `--with-deps`. Screenshot baselines are per operating system, so only Linux results match CI. |
| Apple Silicon and other ARM | Docker builds ARM images by default; add `--platform linux/amd64` to match the GitHub runners. |
| Contracts | CI installs the current stable Rust, so a newer toolchain than yours can report new Clippy warnings. Run `rustup update stable` first. |
| Smoke tests | The Compose check is skipped when Docker is not installed. |

### 12.7 Checks that only run on GitHub

- Staging sign-off (`staging-signoff.yml`) is dispatched by a maintainer against a deployed URL.
- Release provenance (`release-provenance.yml`) signs attestations with the GitHub OIDC token.
- The asset rights reminder (`asset-rights-review.yml`) only writes a review note.
- Build caches are not reproduced locally.

---

## 13. Deployment Pipeline

### 13.1 Contract deployment

Contracts are deployed using `deploy.sh`. Each deployment:
1. Builds the WASM with `cargo build --target wasm32-unknown-unknown --release`.
2. Uploads the WASM to the Stellar network with `stellar contract upload`.
3. Runs the contract's `initialize` (or `init`) entrypoint.

Each contract must be initialized in dependency order: **Registry → Oracle → Provenance**. The Oracle needs both Registry and Provenance addresses at init time. The Provenance contract needs the Oracle address.

For a detailed step-by-step sequence, see [DEPLOYMENT.md](./DEPLOYMENT.md).

### 13.2 Frontend deployment (blue-green)

The frontend is deployed using `scripts/deploy/blue-green-deploy.sh` on the target host. It maintains two Docker containers (`stellarveriphy-blue` on port 8081 and `stellarveriphy-green` on port 8082) behind an nginx upstream.

**Deploy a new version:**

```bash
./scripts/deploy/blue-green-deploy.sh deploy <image-ref>
```

Flow:
1. Pull the new image.
2. Start the *inactive* color container.
3. Poll `/api/health` until healthy (up to 90 seconds).
4. Rewrite the nginx upstream config to point at the new container.
5. Update the state file. The old container stays running for instant rollback.

**Roll back to the previous version:**

```bash
./scripts/deploy/blue-green-deploy.sh rollback
```

Flips the nginx upstream back to the previously active container — no re-pull, no rebuild.

---

## 14. Common Commands Reference

### Frontend

```bash
pnpm dev:frontend          # Start dev server on http://localhost:3000
pnpm build:frontend        # Build for production
pnpm check:frontend        # Run ESLint with auto-fix
pnpm typecheck             # TypeScript type check (all packages)
pnpm format                # Format all files with Prettier
pnpm format:check          # Check formatting without writing (CI)
```

### Contracts

```bash
pnpm build:contracts       # Build all three contracts to WASM
pnpm docs:contracts        # Generate rustdoc for all contracts
cd contracts/<name> && cargo test          # Run tests for a specific contract
cd contracts/<name> && cargo fmt -- --check  # Check Rust formatting
cd contracts/<name> && cargo clippy        # Run Clippy linter
```

### Testing

```bash
pnpm test                  # Run all workspace tests
pnpm test:e2e              # Run Playwright e2e tests
pnpm test:coverage         # Run tests with coverage
pnpm test:mutation         # Run Stryker mutation tests (shared package)
```

### Docker

```bash
make build                 # Build production image
make up                    # Start all services
make down                  # Stop all services
make test-contracts        # Run Rust tests in container
```

### Deployment

```bash
./deploy.sh                                                    # Deploy contracts
./scripts/deploy/blue-green-deploy.sh deploy <image>          # Deploy frontend
./scripts/deploy/blue-green-deploy.sh rollback                # Rollback frontend
```
