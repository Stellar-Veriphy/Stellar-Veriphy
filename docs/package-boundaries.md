# Package boundaries

The workspaces are listed in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml):
`frontend`, `backend` and `packages/*`. A workspace may use another only through
that package's public import paths. Every other file is private and may move or
change without notice.

## Supported public import paths

`frontend` and `backend` are applications: nothing imports from them.

`@stellarveriphy/shared` is public through the `exports` field of its
[`package.json`](../packages/shared/package.json), which is the source of truth.

| Import path (after `@stellarveriphy/shared`)                                                                                      | Contents                        |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| _(none)_                                                                                                                          | Main entry: common types, utils |
| `/types`, `/schemas`, `/factories`                                                                                                | Types, schemas, test factories  |
| `/validation/{fields,hash,manifest,manifestSanitize,manifestSchema,pagination,profile,result,stellar,upload,uploadSession}`       | Input and manifest validation   |
| `/utils/{apiTokens,digest,disputeEvidence,hash,manifestSigning,metadataRedaction,provenanceExport,provenanceReplay,snapshotDiff}` | Utilities                       |
| `/scoring`, `/scoring/providerTrust`                                                                                              | Confidence and provider scoring |
| `/access-policy`, `/ai-labeling`, `/anomaly`, `/failover`, `/governance`, `/policy`, `/recovery`, `/tenant`, `/tracing`           | Feature modules                 |

```ts
import type { ApiResponse } from "@stellarveriphy/shared/types"; // ✅ exported
import { x } from "@stellarveriphy/shared/validation/webhookEvents"; // ❌ not exported
import { y } from "../../packages/shared/utils/hash"; // ❌ relative path into a sibling
```

To make another module public, add it to `exports` and to the table above.

## Check

```bash
pnpm check:boundaries
```

[`scripts/check-package-boundaries.mjs`](../scripts/check-package-boundaries.mjs)
runs in CI and reports each prohibited import with its file and line. It reads
import statements, `import()`, `require()` and `jest.mock()` / `vi.mock()`
calls with a literal path. It does not follow TypeScript path aliases.

### Known exceptions

`backend/src/webhooks/service.ts` imports
`packages/shared/validation/webhookEvents` by relative path. The backend runs
compiled output with `node`, which cannot load the shared package's TypeScript
sources through a package import; fixing it needs a build step for the shared
package. The exception is listed in `KNOWN_EXCEPTIONS` in the check script. Do
not add entries for new code.
