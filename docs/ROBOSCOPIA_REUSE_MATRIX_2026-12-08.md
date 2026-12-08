# ROBOSCOPIA — Reuse Matrix and Integration Decisions

**Review date:** 2026-12-08  
**Repository:** `sasapetric5/roboscopia`  
**Reviewed branch:** `main`  
**Reference CI:** run `48144894673`, commit `6261c85a0c2f9e13c6219449b3e4b5cc014aa1c7` — both jobs completed successfully.

## Purpose

Identify which capabilities should remain Roboscopia-owned, which existing integrations should be reused further, and where a mature open-source component could replace future custom development.

This is a repository inspection and reuse decision. It does not authorize production deployment, new paid services, new infrastructure, wholesale framework adoption, or changes to publication policy.

## Executive decision

**Do not add another general-purpose platform or rewrite existing modules.** Roboscopia already has several reusable integrations and purpose-built engines. The highest-return strategy is to improve the existing adapters and connect them through stable contracts.

The key discovery is that Docling and OpenDataLoader are already integrated as local PDF parser adapters and are exercised alongside Poppler by the parser benchmark. Recommending a fresh Docling adoption would duplicate existing work.

## Reuse matrix

| Capability | Current Roboscopia implementation | External project / pattern | Decision | Priority |
|---|---|---|---|---|
| PDF parsing and layout | `adapters/docling_adapter.py`, `adapters/opendataloader_adapter.py`, Poppler in `scripts/parser-benchmark.mjs`; pinned parser dependencies in `requirements-parser.txt` | [Docling](https://github.com/docling-project/docling), [OpenDataLoader PDF](https://github.com/opendataloader-project/opendataloader-pdf), [Poppler](https://poppler.freedesktop.org/) | **Keep and improve existing adapters.** Do not add another parser until representative real documents show a measurable gap. | P0 |
| Evidence candidate extraction | `scripts/technical-evidence-extraction-engine.mjs`, `scripts/parol6-evidence-pipeline.mjs` | Docling/OpenDataLoader structured output; PDF.js as a possible browser-side viewer | **Keep Roboscopia's claim extraction and provenance logic.** Improve table-cell and page/section locators using parser output. PDF.js is only a future viewing/selection candidate. | P0 |
| Parser benchmarking | `scripts/parser-benchmark.mjs`; CI executes Poppler, OpenDataLoader and Docling | Existing parser projects | **Keep the comparative benchmark.** Current synthetic fixture is a regression check, not proof of accuracy on real manuals. Build a small permission-cleared, independently labelled corpus before selecting a winner. | P0 |
| Evidence Registry and lineage | `data/evidence-document-registry.json`, evidence package files, source registry, schemas and integrity audit | [OpenLineage](https://github.com/OpenLineage/OpenLineage) event model | **Keep Roboscopia's registry.** Borrow interoperable lineage fields (source, parser, version, run, output hash, locator) if useful; do not deploy a separate lineage server now. | P1 |
| Data quality and schema | `scripts/data-quality-audit.mjs`, review queue, JSON schemas, integrity tests | [Ajv](https://github.com/ajv-validator/ajv) / JSON Schema Test Suite | **Keep domain-specific checks.** Consider Ajv only for formal schema validation if it reduces custom validation code; it cannot verify factual correctness, source applicability or media rights. | P1 |
| Source verification | `scripts/source-verification-engine.mjs`, source registry and review records | [lychee](https://github.com/lycheeverse/lychee) for bounded link reachability | **Keep claim-to-source verification.** A link checker may identify broken URLs, but a reachable URL is not proof that a source supports a claim. | P1 |
| SEO / GEO / AEO | `.github/workflows/seo-audit.yml` and existing SEO/AEO adapters | [Crawlie](https://github.com/spronta/crawlie), [AEO Toolkit](https://github.com/Advance-Labs/aeo-toolkit) | **Crawlie is already selected for bounded, read-only CI auditing.** Inspect actual reports and map its rules to publication gates before expanding. Evaluate AEO Toolkit package-by-package; do not adopt its hosted/proprietary components. | P1 |
| Durable workflow and retries | Cloudflare Worker/DO quarantine store, outbox, lease/fencing work in progress | [Temporal](https://github.com/temporalio/temporal) concepts; existing Cloudflare Queues/DO | **Reuse state-machine, idempotency and recovery patterns only.** Do not deploy Temporal or another orchestration server for the current workload. Finish the separate recheck queue and consumer safely. | P0 |
| Rights and publication policy | `scripts/rights-decision-engine.mjs`, media rights engine, publication readiness and gate adapters | OPA-style policy-as-code patterns | **Keep the decision authority Roboscopia-owned.** Policy may borrow testable rule patterns, but no third-party tool or AI agent can grant publication/media rights or bypass mandatory gates. | P0 |
| Agents and Skills | Roboscopia workflows and deterministic tools; existing prior evaluation of CEOAI reuse | CEOAI bounded supervisor/Skill patterns; framework-neutral agent patterns | **Do not add another agent framework.** Reuse small, isolated patterns only after module-level compatibility and security tests. Agents remain unable to approve facts, rights or publish. | P2 |
| Marketplace | Requirements and architecture plans; no complete marketplace implementation verified | Aimeos, Spree, Mercur and other commerce engines as future candidates | **Do not select or install one yet.** First compare licence, modularity, lead/referral workflow, seller accounts, transaction-bound ratings, auditability and hosting cost against Phase 2 requirements. | P3 |

## Important evidence and limitations

### What is already integrated

- Parser requirements pin Docling Slim and OpenDataLoader PDF.
- Both parser adapters accept local PDF paths and return structured JSON; the current adapters mark processing as local-only.
- The parser benchmark runs three engines: Poppler, OpenDataLoader and Docling.
- The latest successful CI run completed the actual parser benchmark, required all parser engines to execute, ran the full test suite, checked registry integrity, validated extraction/acquisition CLIs and uploaded Phase 1 audit and parser benchmark artifacts.
- Crawlie has an existing manual, read-only SEO audit workflow with a pinned upstream revision and bounded crawl settings.
- The project already has reuse evaluations for evidence extraction, source verification, data quality, SEO/AEO and autonomous quality.

### What the successful CI does not prove

- Synthetic parser results do not establish production accuracy on manufacturer manuals, scanned documents, multilingual pages or complex real-world tables.
- A parser benchmark does not prove that extracted candidates are factually correct or eligible for publication.
- A passing source-link check does not prove claim support.
- An SEO score does not establish search ranking or AI citation outcomes.
- A successful CI run does not mean the Worker/Queue is deployed or that the quarantine recheck job is executing in production.

## Integration rules

1. Keep one canonical Roboscopia implementation for each policy and data contract.
2. Integrate external parsers behind the existing adapter interface; retain parser name, exact version, document hash, page/line/table locator and extraction status.
3. Compare parser output against a permission-cleared, independently labelled corpus before changing defaults.
4. Keep factual evidence, publication rights and media rights as separate mandatory gates.
5. Treat all extracted or AI-generated values as candidates until the existing verification policy accepts them.
6. Preserve source notices and licences; audit transitive dependencies and bundled models before adding packages.
7. Prefer CLI/CI or isolated local processing where a heavyweight Python/Java/browser runtime is required; do not force such runtimes into Cloudflare Workers.
8. Add only dependencies that reduce total maintenance or materially improve measured accuracy, reliability or security.
9. Keep deployment, DNS, secrets, billing and infrastructure changes outside this reuse review.

## Next execution sequence

### P0 — exploit what is already integrated
- Inspect the latest parser benchmark artifact and Phase 1 audit report contents; record exact engine versions and measured results.
- Check whether the artifact contains useful failure details and confirm manifest/checksum consistency.
- Identify gaps between parser Markdown/table output and Roboscopia's evidence locators.
- Add real-document fixtures only when processing rights and independent expected values/locators are documented.

### P1 — small, low-risk reusable components
- Evaluate Ajv against the existing JSON schemas and current audit; adopt only if it reduces code and passes the full suite.
- Evaluate lychee as an optional, bounded source-link audit, separate from claim verification.
- Map Crawlie output to the existing publication-readiness contract without letting SEO checks override evidence or rights gates.

### P2/P3 — defer until there is a demonstrated need
- Agent framework expansion only after a bounded research workflow shows measurable benefit.
- Marketplace engine selection only after a requirements-to-capabilities and licence comparison.

## Acceptance criteria for any reuse

A candidate is accepted only when all applicable conditions are met:

- Explicit OSI-compatible licence and preserved notices; no ambiguous or missing licence.
- Active maintenance and review of security advisories/releases.
- Dependencies, build requirements, runtime footprint and data handling understood.
- No mandatory paid hosted service, API key or recurring charge.
- Fits behind a Roboscopia-owned adapter or schema.
- Demonstrably improves accuracy, speed, reliability, security or maintenance burden on a reproducible test.
- Passes CI and does not weaken evidence, rights, security or publication gates.

**Current decision:** reuse and improve existing Docling/OpenDataLoader/Crawlie integrations first. No new external framework or parser is approved by this matrix.
