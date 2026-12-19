# Roboscopia Continuous Improvement

## Purpose

A deterministic, read-only feedback analyzer for aggregate platform-quality signals. It helps prioritize improvement work across evidence freshness, official-source coverage, automated enrichment, parser reliability, Knowledge Wiki integrity, Knowledge Graph shape, publication corrections/withdrawals, and CI reliability.

## Input contract

Import `analyzeContinuousImprovement` from `agents/continuous-improvement.mjs` and provide:

- `snapshotId`: stable identifier (1–128 characters).
- `asOf`: explicit UTC ISO timestamp.
- `metrics`: one or more aggregate metric records. Each record contains only `id`, `value`, and optional `previousValue`.
- Optional `thresholds`: owner-configured warning/critical values keyed by metric ID.

Unknown, duplicate, malformed, negative, or out-of-range metrics fail closed. Missing metrics remain missing; they are never silently treated as zero. No raw documents, user records, credentials, or personal data belong in this input.

## Supported signals

| Metric | Unit | Direction |
| --- | --- | --- |
| processedCandidates | count | observe only |
| autoEnrichmentSuccessRate | percent | higher is better |
| quarantineRate | percent | observe only |
| autoPublicationPassRate | percent | observe only |
| publicationCorrections | count | lower is better |
| publicationWithdrawals | count | lower is better |
| staleEvidenceRate | percent | lower is better |
| sourceCoverageRate | percent | higher is better |
| parserFailureRate | percent | lower is better |
| wikiUnresolvedLinks | count | lower is better |
| wikiUnknownFreshness | count | lower is better |
| graphIsolatedNodes | count | observe only |
| ciFailureRate | percent | lower is better |

Quarantine rate and automatic-publication pass rate are intentionally observational. Neither is assigned an arbitrary target or used to optimize for a predetermined publication percentage. A low pass rate may reflect strict quality gates working correctly; a high quarantine rate may reflect unresolved rights or evidence gaps.

## Evaluation behavior

- Compares current values with a supplied previous value only; no historical data is invented.
- Evaluates warning/critical thresholds only when explicitly configured.
- Enforces threshold ordering according to metric direction.
- Sorts recommendations deterministically by priority and metric ID.
- A worsening trend without a configured threshold creates an observation, not an automatic blocker.
- Outputs advisory actions, not executable tasks.

## Safety boundaries

The analyzer does not fetch data, scan repositories, run parsers, modify catalogs, resolve claims, approve evidence, decide PROCESS/DOWNLOAD/PUBLIC_DISPLAY rights, publish, merge, deploy, access credentials, or mutate production. It cannot replace existing Evidence, Rights, Publication Readiness, CI, or owner gates. A metric is a signal, never proof.

The module has no runtime dependencies and uses only Node.js built-ins. It adds no service, database, backend, paid API, Cloudflare setting, R2 bucket, or external model provider.

## Testing

Run:

```sh
node --test tests/continuous-improvement.test.mjs
node --test tests/*.test.mjs
```
