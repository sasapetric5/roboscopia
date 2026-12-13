# DeepSeek Harness adoption in Roboscopia

## Decision

Roboscopia does not embed the DeepSeek Harness/Cordis runtime. It adopts selected patterns in native ESM modules, preserving the existing Queue, Durable Object, Source Registry, Evidence Engine, Rights Engine and Node.js 22 CI baseline.

## Adopted patterns

- Explicit job lifecycle, idempotency key, state-transition allowlist and append-only event history.
- Sequential, deterministic workflow orchestration with dependency-injected trusted handlers.
- Per-step timeout, bounded summaries/evidence references and fail-closed result validation.
- Quarantine on unresolved evidence and stop on rights uncertainty.
- No publication operation in the workflow runner.

## New pilot modules

- `adapters/parol6-job-registry.mjs`: storage-adapter-backed registry and Cloudflare Durable Object-compatible HTTP facade.
- `adapters/parol6-workflow.mjs`: fixed five-stage PAROL6 runner.
- Tests: `tests/parol6-job-registry.test.mjs` and `tests/parol6-workflow.test.mjs`.

## Security boundaries

- No eval, VM, shell, dynamic imports, model-generated code, network access or arbitrary plugin loading.
- Handler implementations must be trusted project code supplied by the caller.
- The runner does not fetch, download, approve, mutate catalog records or publish.
- Rights stage must return `passed` to proceed to review; `needs_verification`, `quarantine` or `failed` prevents completion.
- This pilot does not yet bind a new Durable Object into Worker routing or Wrangler configuration.
- Job IDs and idempotency keys are opaque identifiers, not authorization credentials. Any network-facing endpoint must be protected by the existing authenticated internal service boundary before deployment.

## Compatibility

Uses Node.js built-ins and ESM syntax compatible with the repository's Node.js 22 CI workflow. It does not import DeepSeek packages or add npm dependencies.

## Deferred

- In-process subagents and agent teams.
- Generic workflow scripting or PTC/VM execution.
- OS-level sandbox implementation.
- Persistent Worker binding/routing and production rollout.
- Automated human approval integration.

These are deferred until a measured need and an explicit security design exist.
