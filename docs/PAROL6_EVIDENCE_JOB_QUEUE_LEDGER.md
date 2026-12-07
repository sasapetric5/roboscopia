# PAROL6 Evidence Job Queue and Ledger

## Scope

This is a separate evidence-processing queue. It does not reuse the crawler's Spider Queue or Spider Ledger and does not require Cloudflare activation. It executes the existing local PAROL6 pipeline, which uses the registered Evidence Package, Rights Decision Engine, Poppler `pdftotext`, evidence matching and Publication Readiness.

## Job identity and storage

- The job ID is deterministic: SHA-256 of Evidence Package ID, registered document SHA-256 and pipeline version.
- `events.jsonl` is append-only. Every event includes a sequence, previous-event hash and SHA-256 event hash.
- Job state is reconstructed from the event log; mutable state is not the audit source of truth.
- `queue/`, `delayed/` and `processing/` hold atomic file-backed queue envelopes.
- An exclusive filesystem lock serializes queue claims and event appends.
- Queue entries and reports contain paths and identifiers, not copies of the original PDF.

The hash chain is tamper-evident, not a cryptographic signature or an external immutable-storage guarantee. Production-grade immutability still requires write-restricted storage and an independently retained audit checkpoint.

## Lifecycle

`JOB_CREATED -> JOB_ENQUEUED -> ATTEMPT_STARTED -> ATTEMPT_SUCCEEDED`

A failed attempt is followed by either:
- `ATTEMPT_FAILED -> RETRY_SCHEDULED -> JOB_ENQUEUED -> ATTEMPT_STARTED`, for a classified transient failure within the retry budget; or
- `ATTEMPT_FAILED -> JOB_ESCALATED`, for an integrity, rights, semantic or unclassified failure.

Each attempt is distinct and has its own audit event. The maximum-attempt count includes the first execution. Retry scheduling uses bounded exponential backoff.

## Crash recovery and duplicate protection

Recovery reconciles:
- a job-creation event whose queue-file write was interrupted;
- a missing pending or delayed queue file;
- a queue file moved to `processing/` before the attempt-start event was appended;
- a worker interrupted after attempt start;
- a report written successfully before the completion event was appended.

A completed report is accepted only after its registered document SHA-256, approved PROCESS rights result and `catalogMutationAllowed: false` audit condition are checked. If the report is absent, the pipeline can be replayed because this pilot is read-only and has no external side effects. A report that fails validation is not silently accepted.

## Execute locally

The original PDF must be available locally and match the SHA-256 in the PAROL6 Evidence Package.

```bash
node scripts/run-evidence-jobs.mjs --pdf /path/to/483727036.pdf
```

Useful operations:

```bash
node scripts/run-evidence-jobs.mjs --pdf /path/to/483727036.pdf --enqueue-only
node scripts/run-evidence-jobs.mjs --pdf /path/to/483727036.pdf --drain
node scripts/run-evidence-jobs.mjs --run-next --drain
node scripts/run-evidence-jobs.mjs --recover-only
```

Default ledger: `.roboscopia/evidence-jobs`. Default report directory: `artifacts/parol6`. The runner does not mutate catalog data or publish content.

## CI execution against the original document

The Data Quality workflow downloads the registered official PDF to the ephemeral runner, checks exact byte size and SHA-256, enqueues the deterministic job, executes the real pipeline, validates claim coverage and safety gates, then uploads the report and audit log. The original PDF is not committed or uploaded as an artifact.

## Current boundary

The file-backed queue is a real executable pilot queue suitable for CI and controlled single-host use. It is not a distributed multi-host queue and does not provide Cloudflare Queue durability. Do not place its ledger on a filesystem without reliable atomic rename, exclusive file creation and fsync semantics. Before production-scale multi-worker execution, move the same event/state contract to a dedicated durable service (for example a Roboscopia-owned Durable Object or transactional database) and anchor audit checkpoints outside the worker's write authority.

Deployment, Cloudflare provisioning, catalogue mutation and publication remain disabled.
