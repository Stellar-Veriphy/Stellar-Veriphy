## Summary

<!-- What changed and why. -->

Closes #

## Schema and event contract changes

<!--
Only for PRs that change a manifest schema or validator (packages/shared/validation,
packages/shared/schemas, docs/manifest-schema), an event payload (contract events,
webhook events) or a shared type that others consume. Otherwise delete this section.
-->

- [ ] **Consumers:** listed who reads the changed shape (frontend, backend, indexers, webhooks, external integrators) and whether the change breaks them
- [ ] **Migration:** described how existing stored data and consumers move over, including version bump and deployment order, or why none is needed
- [ ] **Validation examples:** added or updated valid and invalid examples and ran `pnpm validate:manifest-examples` or the event compatibility tests (`cargo test --lib event_compat`)

Compatibility notes:
