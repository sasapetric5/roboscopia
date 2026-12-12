# ROBOSCOPIA — Open-source reuse audit and integration

**Review date:** 2026-12-12  
**Reviewed repository:** `sasapetric5/roboscopia`  
**Base commit:** `5524f0a169d872eb53aaa970973a010716fc6d12`  
**Scope:** public repository metadata, declared licences, recent activity, existing Roboscopia code and adapter compatibility. This is not a full security audit of every upstream dependency or source file.

## Executive findings

Roboscopia already contains more reusable functionality than a surface-level review suggests. The repository has:
- Local PDF processing adapters for Docling and OpenDataLoader PDF, plus Poppler.
- A parser benchmark that executes all three engines in CI.
- Source discovery and acquisition with bounded downloads, same-host sitemap discovery, robots.txt checks, SSRF-oriented URL rejection and explicit rights authorization.
- A crawler provider router, spider queue/ledger and crawler-to-evidence intake.
- Claim-level source verification, evidence extraction/matching, rights decisions, publication readiness and an audited publication controller.
- Existing SEO crawling/audit integration through Crawlie.

The immediate opportunity is therefore **not** to replace these systems with Scrapy, Crawlee, another parser or a new agent framework. It is to close measured gaps and reuse narrow capabilities behind the current Roboscopia contracts.

## Upstream candidate register

Metadata below was checked against GitHub repository records on 2026-12-12. Stars and issue counts are activity context, not quality or security evidence.

| Candidate | GitHub licence | Last push (UTC) | Fit and limitations | Decision |
|---|---|---:|---|---|
| [Docling](https://github.com/docling-project/docling) | MIT | 2026-12-12 | Rich PDF layout/table/document parsing; Python and model/runtime footprint. Already pinned and tested in Roboscopia. | **Already integrated — improve benchmark corpus, do not duplicate.** |
| [OpenDataLoader PDF](https://github.com/opendataloader-project/opendataloader-pdf) | Apache-2.0 | 2026-12-11 | Java-based PDF parsing and structured output. Already integrated and executed in CI. | **Already integrated — retain as comparison engine.** |
| [Crawlee](https://github.com/apify/crawlee) | Apache-2.0 | 2026-12-11 | Mature TypeScript crawler, queues, browser automation and session handling; adds a broad runtime/dependency surface. | **Do not add yet.** Existing Roboscopia crawler router, queue, ledger and intake cover core workflow needs. Revisit only for a measured browser-rendering gap. |
| [Scrapy](https://github.com/scrapy/scrapy) | BSD-3-Clause | 2026-12-03 | Mature Python crawling framework and middleware; introduces a second crawler runtime and Python project surface. | **Do not add.** Overlaps existing discovery/acquisition and crawler orchestration. |
| [GROBID](https://github.com/grobidOrg/grobid) | Apache-2.0 | 2026-12-11 | Strong scholarly PDF metadata, section, citation and reference extraction; Java service and model operations. | **Research candidate only.** Consider only if a labelled scholarly-paper corpus shows Docling/OpenDataLoader cannot provide needed bibliographic/section locators. |
| [OpenLineage](https://github.com/OpenLineage/OpenLineage) | Apache-2.0 | 2026-12-11 | Standard event vocabulary for job/run/dataset lineage; does not itself prove factual correctness or rights. | **Reuse data-contract ideas only.** Existing evidence registry and immutable audit are authoritative; no separate lineage server. |
| [Ajv](https://github.com/ajv-validator/ajv) | MIT | 2026-09-06 | Fast JSON Schema validator for JavaScript/TypeScript. | **Optional future dependency.** Current repository has no root package manifest and already has domain-specific validators. Adopt only if a schema-validation gap and dependency review justify it. |
| [lychee](https://github.com/lycheeverse/lychee) | Apache-2.0 | 2026-12-12 | Fast Rust link checker for HTTP/HTML/Markdown. Link reachability is not evidence support. | **Optional, opt-in audit only.** Do not add network probes to standard CI or conflate HTTP success with source verification. |
| [PyAlex](https://github.com/J535D165/pyalex) | MIT | 2026-10-05 | Python client for OpenAlex scholarly metadata. | **Not selected.** OpenAlex API now has usage-based pricing after its free daily allowance; cursor paging at scale requires a key. Avoid a potentially billable API path without explicit approval. |
| [Habanero](https://github.com/sckott/habanero) | MIT | 2026-12-06 | Python client for Crossref scholarly metadata. | **Do not add the Python client.** A small offline JSON importer is sufficient and adds no runtime dependency or network call. |
| [ScanCode Toolkit](https://github.com/aboutcode-org/scancode-toolkit) | GitHub API: NOASSERTION | 2026-12-11 | Software licence/copyright scanner; substantial Python tooling. | **Do not adopt until exact licence and dependency review.** It is for software compliance, not media-rights clearance. |
| [REUSE Tool](https://github.com/fsfe/reuse-tool) | GitHub API: no SPDX licence reported | 2026-11-28 | Helps maintain copyright/licensing metadata in source repositories. | **Reference only pending licence-file verification.** Not a substitute for the Media Rights Engine. |
| [Crawlie](https://github.com/spronta/crawlie) | GitHub API: NOASSERTION | 2026-10-26 | SEO-oriented crawler/auditor. | **Already used by the bounded SEO audit workflow.** Preserve the pinned revision and inspect report semantics before adding publication gates. |

## Important cost and policy finding

OpenAlex data is open, but its current API is a metered service: the free daily usage allowance is limited, and additional API usage can be charged. Its current documentation says a free key increases the allowance and is required for cursor paging beyond the first page. This makes it unsuitable as an unattended production dependency under Roboscopia's no-unapproved-paid-service rule.

Crossref's REST API exposes scholarly metadata without registration and provides a public anonymous pool, but it applies rate and concurrency limits. The new Roboscopia importer deliberately does **not** call Crossref. It accepts a locally acquired Crossref JSON response and converts metadata to pending proposals only.

## Implemented narrow reuse

### Crossref metadata import adapter

Added:
- `adapters/crossref-metadata-import.mjs`
- `scripts/import-crossref-metadata.mjs`
- `tests/crossref-metadata-import.test.mjs`

The importer:
- Accepts a local Crossref `/works` JSON response.
- Normalizes DOI, title, publisher, journal, publication date, author names, landing URL and licence URL references.
- Deduplicates DOI identifiers and rejects incomplete records.
- Does not retain abstracts.
- Marks licence URLs as metadata references only; they are not treated as permission evidence.
- Leaves processing, redistribution and publication permissions unknown/false.
- Produces source-discovery proposals only; it does not write the Source Registry, evidence packages or product catalogue.
- Makes no network requests and adds no third-party package.

Usage:

```sh
node scripts/import-crossref-metadata.mjs --input ./crossref-works.json --output ./crossref-proposals.json --max-records 100
```

The output path must not already exist. Importing the report is a separate, reviewed workflow; the CLI never edits canonical Roboscopia data.

## Integration decisions

1. Keep Docling, OpenDataLoader and Poppler as the current parser comparison set.
2. Build a permission-cleared real-document benchmark before changing parser defaults or adding GROBID.
3. Keep the existing crawler provider router, queue, ledger and source-intake contracts; do not add Crawlee or Scrapy as competing frameworks.
4. Keep the canonical Evidence Engine, Rights Engine and Publication Readiness as the only decision authorities.
5. Keep OpenLineage as a possible event-schema reference, not a second persistence system.
6. Consider Ajv only after a gap analysis of existing JSON Schema checks and a dependency/license review.
7. Consider lychee only as a separately triggered, bounded reachability report with domain allowlists and rate limits.
8. Do not add OpenAlex API access without an explicit owner decision on usage budgets and billing controls.
9. Do not use ScanCode/REUSE results as permission to publish manufacturer documents, images or videos.
10. No external source code is vendored in this change; the Crossref importer is a small original adapter over a locally supplied metadata export.

## Verification limits

- Unit tests cover normalization, duplicate DOI handling, missing fields, metadata-only licence references, abstract exclusion and no-publication policy.
- The repository CI must execute the new tests before this integration is considered verified.
- This does not prove scholarly metadata completeness, document authenticity, factual claim support, copyright permission, publication eligibility, browser acceptance or production readiness.
- No external API request, document download, deployment, infrastructure change or catalogue mutation is performed.
