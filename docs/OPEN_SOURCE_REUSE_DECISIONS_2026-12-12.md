# Open-source reuse decisions for Roboscopia production readiness

**Date:** 2026-12-12  
**Repository baseline:** `main@5524f0a169d872eb53aaa970973a010716fc6d12`  
**Pilot branch:** `staging/autonomous-production-cycle-pilot-100`  
**Decision type:** reuse-first; no blind repository cloning, no new runtime service without a measured gap.

## Principle

Roboscopia should reuse mature, permissively licensed components where they close a demonstrated production gap. It should not import entire platforms that duplicate its existing Source Registry, Evidence Engine, Rights Engine, publication gates, queue/ledger, or catalog. A repository being popular, open source, or labelled production-ready does not prove it is compatible with Roboscopia's evidence and rights rules.

The safe reuse unit is normally a narrowly scoped adapter, algorithm, schema pattern, test corpus, or operational practice—not an entire application.

## Existing reuse already present

| Project / component | Existing status | Decision |
|---|---|---|
| Docling | Already integrated and pinned in the extraction path | Keep; improve representative robotics/CNC benchmark corpus and regression thresholds. |
| OpenDataLoader PDF | Already integrated and tested | Keep as a complementary parser; compare output against Docling on the same corpus. |
| Crossref metadata | Local JSON importer added on PR #6 | Keep as a metadata discovery adapter; DOI/title/publisher metadata is not evidence or a licence grant. |
| Crawlee | Not adopted | Existing crawler provider router, source authorizer, queue and ledger overlap. Revisit only for a measured browser-rendering gap. |
| Scrapy | Not adopted | Broad overlap with existing discovery/acquisition; a second crawler framework increases operational complexity. |
| OpenLineage | Pattern-level reuse only | Borrow run/job/dataset lineage concepts and event naming; do not introduce a separate lineage server yet. |
| Ajv | Conditional | Add only if existing schema validation is insufficient and a dependency review shows a concrete benefit. |
| lychee | Conditional | Optional, bounded link-reachability check only. Reachability is not evidence validity or rights permission. |

## Additional candidates evaluated

### 1. GROBID — conditional parser adapter

Repository: https://github.com/grobidOrg/grobid  
License reported by upstream: Apache-2.0.

Useful capabilities:
- structured scholarly PDF parsing into TEI/XML;
- bibliographic metadata, references, sections and citation markers;
- document copyright/license metadata extraction;
- batch processing and client support.

Potential Roboscopia value:
- improve provenance and locator extraction for manufacturer whitepapers, standards-related papers, research papers and technical reports;
- supply section/reference structure to the existing Evidence Engine;
- provide a third parser opinion for difficult scholarly PDFs.

Decision: **do not add it to the default runtime now**. It requires a Java 21 service and optional Python/JEP/deep-learning components. First run a labelled benchmark showing that current Docling + OpenDataLoader miss important fields or locators. If justified, isolate GROBID behind an optional parser adapter and preserve raw parser output; never let it verify claims or decide rights.

### 2. Docling Pipelines — selective pattern reuse, not platform adoption

Repository: https://github.com/docling-project/docling-pipelines  
Upstream README identifies MIT licensing and describes ingestion, document extraction, deduplication, incremental processing, DAG execution, quality operators, reporting, lineage and observability.

Potential value:
- incremental processing patterns;
- deterministic document IDs and deduplication operators;
- micro-batch execution and run reports;
- quality operator contracts and lineage event concepts.

Decision: **do not install the full platform**. It introduces a Python 3.12/FastAPI/Node toolchain and optional databases, orchestrators and storage backends, duplicating Roboscopia's existing architecture. Reuse design patterns and test ideas only. If a specific operator is needed, port a small independently reviewed algorithm with attribution and preserve the upstream license notice.

### 3. Dagster — do not adopt as runtime orchestrator

Repository: https://github.com/dagster-io/dagster  
Upstream license: Apache-2.0.

Useful ideas:
- explicit asset dependencies;
- run observability and lineage;
- testable orchestration boundaries.

Decision: pattern reference only. A Python orchestration service is not justified while Roboscopia's existing Node/Cloudflare job flow is being completed. Do not create a second control plane.

### 4. Workflow engines (Temporal, Prefect, Airflow, Kestra)

Decision: do not add any at this stage. They are credible orchestration projects, but would add a separate runtime, operational footprint and potentially a database/service deployment. Roboscopia already has a queue/ledger design and per-job recovery semantics. First close the concrete gaps: stale-job scanning, provider-status reconciliation, durable batch manifest, bounded retries and end-to-end recovery tests. Re-evaluate only if the current design cannot meet measured durability or throughput targets.

### 5. OpenLineage / OpenTelemetry patterns

Decision: adopt schema and instrumentation concepts incrementally:
- stable run ID, job/step name, input/output dataset identity;
- start, complete, fail and retry events;
- correlation IDs across discovery, acquisition, extraction, evidence, rights and publication;
- metrics for queue age, retry count, parser failure, rights-block rate and publication rejection.

Do not log document contents, secrets, credentials or personal data. Audit evidence remains immutable and separate from ordinary telemetry.

## Priority implementation backlog

| Priority | Reuse item | Roboscopia implementation | Acceptance evidence |
|---|---|---|---|
| P0 | OpenLineage-style run identity | Add common run ID, stage ID and candidate ID to pilot reports/events | Every event can be joined to one run and one candidate |
| P0 | Docling Pipelines incremental/dedup patterns | Cross-provider dedup keys: DOI, normalized canonical URL, registered document ID, SHA-256 | Duplicate report preserves canonical record and audit link |
| P0 | Quality-operator contracts | Explicit machine-readable stage result and reason codes | Unknown/error never becomes pass |
| P0 | Run reports | Immutable 100-item input manifest and reconciled terminal-state report | Input count = terminal state count = 100 |
| P1 | OpenTelemetry concepts | Stage duration, queue age, attempts, failure and recovery metrics | No sensitive payloads in telemetry |
| P1 | GROBID benchmark | Label 30–50 representative scholarly/technical PDFs and compare locator/metadata recall | Adopt only if measurable improvement |
| P2 | Optional link checker | Bounded, opt-in reachability report | Cannot change source trust, evidence status or rights status |

## Dependency and licensing controls

Before vendoring or adapting any external code:
1. pin the exact upstream commit/tag;
2. verify the license file at that revision (not just a GitHub API label);
3. preserve copyright and license notices;
4. review transitive dependencies and their licenses;
5. record modified files and upstream origin;
6. add isolated tests and a rollback path;
7. do not add network calls, telemetry, credentials, paid APIs or new infrastructure without explicit approval.

No source code is copied by this decision record. The current change is documentation and architecture decisions only.

## Production readiness is not a percentage of cloned repositories

A component is accepted only when it measurably improves one of:
- correctness of claim-to-source and claim-to-locator mapping;
- permission-safe acquisition and publication;
- idempotency and recovery;
- throughput under bounded resources;
- observability and audit completeness;
- security and maintainability.

The 100-item pilot remains the acceptance test. A green CI run or successful parser benchmark alone does not prove a production autonomous cycle.
