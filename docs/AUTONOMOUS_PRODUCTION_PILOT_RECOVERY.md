# Autonomous Production Pilot — durable audit and recovery

The Pilot 100 evaluator remains a deterministic, read-only dry-run. The
`scripts/autonomous-production-pilot-runtime.mjs` adapter now composes
that evaluator with the existing `createPublicationAuditStore` JSONL
hash-chain. It does not create a second audit database or publisher.

## Lifecycle

For each immutable input batch, the runtime records:

1. `pilot_run_started` with run ID, manifest SHA-256, complete input SHA-256,
   candidate count, policy version and original timestamp.
2. One `pilot_candidate_evaluated` event per candidate, with its stable
   candidate ID, dry-run status and readiness reason codes.
3. `pilot_run_completed` only after all candidate events have been recorded.
4. `pilot_run_interrupted` if an audit write fails during the run and the
   interruption event itself can still be persisted.

The audit store fsyncs each append and verifies the previous hash chain before
accepting a new event. Event identities are deterministic and idempotent.

## Resume and conflict rules

- Re-run the same candidate payload, manifest and policy version to resume
  missing audit writes. Already persisted events are accepted idempotently.
- The original run timestamp is reused from the start event so replayed event
  content remains identical.
- A changed candidate payload or policy version is rejected; it cannot silently
  resume under the previous run identity.
- A completed run is reported as `already_completed` and is not written
  again.
- `inspectAutonomousProductionPilotRun` verifies the chain and reports
  completed candidate IDs without changing the log.

## Operational boundary

This remains a local, file-backed, single-writer adapter. The audit file must
live outside the public Pages directory and must be protected by the caller's
private workspace permissions. Do not run multiple writer processes against
the same file. This is not yet a distributed Cloudflare Queue/DO recovery
worker, a live crawler, a remote scheduler or a public publishing runtime.

All candidate events explicitly record `publicationActionPerformed: false`.
The runtime does not download documents, mutate source/evidence registries,
change the catalogue, or publish pages. A real 100-source end-to-end run and
interruption drills at every acquisition/extraction/evidence/rights boundary
remain separate acceptance gates.
