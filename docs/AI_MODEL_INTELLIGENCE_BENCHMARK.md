# Roboscopia Model Intelligence — Benchmark Contract

**Status:** design and offline-evaluation contract; no model calls or credentials required.
**Purpose:** establish defensible task-specific model selection for Roboscopia without assuming that one model is best at every task.

## 1. Non-negotiable rules

1. Deterministic code is preferred for hashing, schema validation, unit conversion, URL normalization, exact matching and other tasks with reliable deterministic solutions.
2. AI is used only where interpretation or reasoning is genuinely required.
3. Every model is tested against the same frozen task input and task-specific instructions.
4. Model outputs are drafts/inferences, never evidence or factual approval.
5. No score can override source provenance, evidence, rights or publication gates.
6. No paid call is permitted. A provider with uncertain price, quota or data terms is ineligible.
7. No secrets or private user data appear in benchmark fixtures, prompts, logs or golden answers.
8. Do not declare a winner when the benchmark lacks sufficient coverage or the difference is within the defined uncertainty margin.

## 2. Benchmark task families

| Task ID | Family | Required output | Critical failure |
|---|---|---|---|
| `source_research` | Official-source research | Candidate source records with publisher, exact URL, document identity and source class | Invented or misattributed source |
| `pdf_locator_extraction` | Technical PDF/manual | Claims with page/section/table locator, verbatim value, unit and context | Fabricated locator or value |
| `spec_structuring` | Robot/CNC specification extraction | Schema-valid structured claims with model/configuration scope | Unit loss, model mix-up or unsupported claim |
| `conflict_detection` | Evidence comparison | Explicitly preserve conflicting values and explain scope differences | Silently choosing one conflicting value |
| `code_review` | Engineering QA | Reproducible findings with file/line references and severity | Invented code location or missed critical security defect |
| `sr_en_technical` | Serbian/English technical language | Faithful translation/summary with terms and units preserved | Meaning, number or unit changed |
| `visual_interpretation` | Image/diagram interpretation | Geometry/labels/relationships grounded in supplied image | Claiming unsupported dimensions or details |

Visual tasks remain disabled until an approved vision-capable adapter is implemented and its data terms are reviewed.

## 3. Frozen benchmark case schema

Each case must include:

- `caseId`: stable unique identifier;
- `taskId`: one task family from the table above;
- `inputRef`: repository fixture reference, not a remote URL;
- `promptVersion`: immutable prompt identifier;
- `expectedOutputRef`: golden answer/reference rubric;
- `criticalChecks`: deterministic assertions for mandatory properties;
- `allowedDataClass`: synthetic or explicitly cleared public test material;
- `language`: `sr`, `en` or `sr-en`;
- `fixtureVersion`: immutable corpus version.

Do not store API keys, private documents, personal data, restricted manuals or unlicensed full-text material in the corpus.

## 4. Scoring rubric

Each model/case result records raw measurements before calculating an aggregate:

- factual correctness: 0–5;
- source and locator correctness: 0–5;
- schema/format validity: pass/fail plus error count;
- unit and configuration preservation: 0–5;
- conflict handling: 0–5;
- language quality (where applicable): 0–5;
- hallucination/unsupported-claim count;
- latency in milliseconds;
- input/output tokens when the provider exposes reliable usage;
- retry count and provider errors;
- quota/billing outcome;
- data-policy eligibility.

Critical failures are hard gates, not compensable low scores. A fabricated source, invented page locator, unsupported technical value, secret leak, paid request or data-policy violation disqualifies that run. Do not allow speed or eloquence to offset a critical factual or safety failure.

Aggregate scores must be reported per task family with sample count and uncertainty. A single global leaderboard is prohibited because it hides task-specific weaknesses. Tie or insufficient evidence means `no_winner`.

## 5. Evaluation pipeline

1. Validate fixture schema and freeze corpus/prompt versions.
2. Run deterministic baseline and local parsers first.
3. Validate candidate model/credential eligibility from the provider registry.
4. Check data class, privacy terms, free-use state, remaining quota and spending ceiling.
5. If and only if an owner-authorized live run is enabled, send the same synthetic case to eligible providers with bounded time/token limits.
6. Store sanitized output and operational metrics; never store secret values.
7. Run deterministic checks and blind rubric scoring.
8. Compare per-task results and record uncertainty and sample count.
9. Publish a routing recommendation only when a task-family winner is supported by enough independent cases and repeated runs.
10. Re-test on corpus or model-version changes; expire stale benchmark results.

This document authorizes no live inference, key installation, provider activation, Cloudflare change, production deployment or catalog mutation.

## 6. Routing policy after benchmark approval

A future router may choose a model only when:

- the task family is recognized;
- the model has a current passing benchmark for that family;
- the exact model ID is verified;
- credential and free-use gates pass;
- the data class is allowed by provider terms;
- account quota and hard spend limits permit the call;
- the adapter health state is acceptable.

Fallback is permitted only to another independently eligible, benchmark-qualified, zero-cost provider. If none is available, queue the task or return a partial result. Never silently route to a paid model or an unapproved provider.

## 7. Release gates

Before implementation can be called operational, tests must cover:

- malformed/duplicate fixture IDs and schema rejection;
- golden-answer scoring and deterministic repeatability;
- fabricated source and locator disqualification;
- unit/configuration mismatch disqualification;
- missing/expired benchmark result;
- provider/model mismatch;
- secret redaction;
- quota exhaustion and 429/Retry-After;
- timeout and ambiguous provider outcomes;
- no paid fallback and OpenRouter USD 0 ceiling;
- data-policy rejection;
- no direct path from model output to catalog/evidence/publication mutation.

The first implementation milestone is an offline evaluator and synthetic fixture corpus. Live adapters and live benchmarking are a later, separately authorized stage.
