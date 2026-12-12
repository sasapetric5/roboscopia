# Autonomous Production Cycle — Pilot 100

**Status date:** 2026-12-12  
**Baseline:** `main` at `5524f0a169d872eb53aaa970973a010716fc6d12`  
**Working branch:** `staging/autonomous-production-cycle-pilot-100`  
**Scope:** integration and proof of one bounded 100-candidate production cycle. This document does not authorize live crawling, document acquisition, catalog mutation, publication, Cloudflare provisioning or deployment.

## Executive decision

Roboscopia already has most domain engines as separate modules. It does **not** yet have a demonstrated, continuously executable 100-candidate autonomous production cycle.

The main blockers are composition and operational infrastructure, not a need to replace the existing engines:

1. Discovery currently starts from known/registered source records and same-host sitemaps; it is not a broad, autonomous cross-domain discovery service.
2. Document acquisition is deliberately local-file based and requires a pre-existing, reviewed canonical source/document mapping and explicit processing rights. The discovery adapter does not download files.
3. Extraction produces unverified candidates. The existing extractor is conservative and does not OCR scanned PDFs.
4. Evidence matching and source verification exist as separate reports/engines; the orchestration seam accepts these reports but does not itself create or reconcile them.
5. Rights decisions are operation- and document-scoped. A metadata licence URL is not permission evidence.
6. Publication readiness is fail-closed and requires all eleven independent gates. Missing or malformed gates cannot pass.

The pilot now exposes a separate `rightsAssessment` matrix when an Evidence Package and canonical source record are supplied. `processingEligible` is true only when that exact package/source pair returns an `APPROVED` `PROCESS` decision and the candidate record independently matches both the package source ID and exact document SHA-256. This assessment does not grant `AUTOMATED_ACCESS`, `DOWNLOAD`, `PUBLIC_DISPLAY`, `REDISTRIBUTE`, `DERIVATIVE` or `COMMERCIAL_USE`, and it does not replace claim verification or any publication gate. A candidate may therefore be eligible for a narrowly scoped internal processing operation while remaining ineligible for public publication.
7. The publication runtime is file-backed and single-writer. The current Cloudflare spider queue/ledger/Worker bindings are documented as unprovisioned; the Worker health state keeps crawl execution disabled.
8. Recovery is per-job. A scheduled stale-job scanner and provider-status reconciliation are not implemented.
9. No verified run has yet processed 100 newly discovered candidates end to end.

## Existing implementation map

| Stage | Existing implementation | Current boundary / evidence required |
|---|---|---|
| Discovery | `scripts/source-discovery-acquisition.mjs`, `adapters/crawler-provider-router.mjs`, product discovery planner | Known source registry seed; same-host sitemap; robots required; no automatic rights inference. Prove 100 unique candidate intake. |
| Deduplication | DOI normalization in Crossref importer; stable IDs and document hashes in evidence tooling; crawler queue idempotency | No single demonstrated cross-provider, cross-URL, content-hash deduplication report for a 100-item batch. |
| Acquisition | `scripts/evidence-document-acquisition.mjs`, `scripts/source-discovery-acquisition.mjs` | Local authorized copy only in evidence CLI; explicit processing authorization; bounded PDF/HTML. Live unattended download is not enabled. |
| Extraction | `scripts/technical-evidence-extraction-engine.mjs`, Docling/OpenDataLoader/Poppler adapters | Candidate extraction only; unverified; OCR and complex table cases need explicit handling/benchmark. |
| Evidence verification | source verification, evidence matching, evidence registry integrity and PAROL6 pipeline | Must join exact source, document hash, claim and locator; contradictory claims need explicit conflict output. |
| Rights | `scripts/rights-decision-engine.mjs`, evidence package rights adapter, media rights pipeline | Separate decisions for access, download, processing, display, redistribution and commercial use; unknown means blocked. |
| Quality | publication readiness and data quality audits | Eleven hard gates; scoring may rank candidates but must never override a failed/unknown gate. |
| Publication | autonomous publication gate adapter, orchestrator, controller, atomic catalog publisher | Orchestrator composes reports; publisher must be tested idempotently against the exact decision ID and canonical catalog hash. |
| Audit | publication audit store and file-backed runtime | Hash-chained audit and exception queue; local single-writer limitation. |
| Recovery | spider queue/ledger/DO and dead-letter source code | Cloudflare Queue/DO not provisioned; Worker disabled; stale-job scanner/status reconciliation absent. |

## Pilot 100 acceptance contract

The pilot input is a fixed, versioned manifest of exactly 100 candidate IDs. The manifest is immutable during a run. A candidate can be rejected or quarantined; the pipeline must not silently replace it with another item.

### Required per-candidate state

Each candidate must have:
- stable candidate ID and discovery provider;
- canonical source ID or an explicit unregistered-source proposal;
- canonical URL and normalized URL;
- discovery timestamp and retrieval provenance;
- duplicate decision with matching key and original candidate ID, where applicable;
- document ID, byte size, MIME/signature and SHA-256 for acquired content;
- separate operation-scoped rights decisions and evidence references;
- extraction engine/version and extraction report identity;
- each technical claim's exact text/value/unit, model/configuration scope, document hash and page/section/table/line locator;
- source verification and claim matching outcomes;
- contradiction/conflict records and resolution state;
- quality score with component explanations;
- eleven publication gate statuses and deterministic readiness decision ID;
- audit event IDs, attempts, retry state and final terminal state.

### Required aggregate outputs

The run must produce:
1. immutable input manifest and checksum;
2. discovery and deduplication report;
3. acquisition report including skipped/blocked items and hashes;
4. extraction report with claim/locator coverage;
5. source verification and evidence-matching report;
6. contradiction register;
7. document and media rights report by operation;
8. quality ranking report with reason codes;
9. publication readiness report for all 100 candidates;
10. publication receipt list, if publication is explicitly enabled;
11. append-only audit chain and integrity verification;
12. recovery drill report proving interrupted jobs resume idempotently;
13. final machine-readable manifest with counts reconciling to 100.

### Safety invariants

- Unknown source, rights, evidence, contradiction or gate status never counts as approval.
- A licence URL, robots.txt allowance, manufacturer domain or AI confidence score is not a rights grant.
- Processing permission does not imply public display or redistribution.
- Extracted values remain unverified until supported by exact source locators and successful claim-level verification.
- Contradictions are preserved; the system must not silently choose a preferred value.
- A duplicate is linked to its canonical record; it is not discarded without an audit event.
- Publication requires every mandatory gate to be explicitly `passed`.
- Publication retries use the deterministic readiness decision ID and must not create duplicate public records.
- A failed or ambiguous provider start must not be automatically replayed.
- The pilot defaults to dry-run. Public publishing is a separately controlled mode and cannot be activated by a test fixture.

## Work plan and exit gates

### P0 — composition audit (current)
- Confirm contracts and report schemas for every existing engine.
- Identify missing adapters, fields and state transitions.
- Produce a no-side-effect integration test plan.

**Exit:** every pipeline stage maps to an existing module or a named, bounded implementation task.

### P1 — deterministic local batch runner
- Accept a fixed manifest of 100 candidate records.
- Run normalization, cross-source deduplication and state accounting.
- Invoke only existing local/offline processing adapters.
- Persist run state and audit events outside the public site directory.
- Emit a reconciled report for all 100 candidates.

**Exit:** repeatable offline run; same input and policy produce the same decisions; no catalog mutation.

### P2 — evidence and rights composition
- Connect acquisition receipts, document hashes, extraction candidates, source verification and matching decisions.
- Preserve claim-to-locator traceability.
- Add explicit contradiction detection and resolution states.
- Evaluate operation-scoped rights independently for each operation. A scoped `PROCESS` approval may permit the authorized local processing of the exact acquired document, but never implies download, automated access, public display or redistribution. Public media remains subject to its own exact-asset rights gate.

**Exit:** every accepted claim is traceable to an exact document and locator; unknowns are blocked.

### P3 — interruption and recovery drills
- Inject termination at queue-send, acquisition, extraction, evidence, rights, audit and publication boundaries.
- Verify idempotency, retry bounds, DLQ envelopes and no duplicate side effects.
- Add stale-job scanning and provider-status reconciliation before enabling unattended remote execution.

**Exit:** all defined interruption scenarios recover or quarantine safely, with complete audit continuity.

### P4 — controlled production enablement
- Provision isolated Roboscopia Queue/DO resources only after infrastructure and cost review.
- Configure provider adapters, source authorizer, secrets and quotas.
- Run a non-public canary and verify outputs.
- Require explicit owner approval before enabling any public catalog writer or deployment.

**Exit:** a signed/recorded owner approval, all checks green, rollback plan and verified production safeguards.

## Immediate implementation priorities

1. Build the deterministic 100-item manifest and batch accounting runner in dry-run mode.
2. Build a cross-provider deduplication report that combines normalized URL, DOI, canonical source/document ID and SHA-256 without deleting source records.
3. Add a contradiction register over normalized claim identity while preserving raw values and units.
4. Add an end-to-end composition test using synthetic fixtures for all 100 candidates, including duplicates, missing rights, conflicting claims, malformed locators, parser failures, interrupted jobs and publish retries.
5. Keep the production writer disabled in this pilot until the above tests and the recovery drills pass.

## Verification statement

CI passing is evidence that the repository's current automated tests pass; it is not evidence that a live 100-item production cycle has run. This pilot is complete only when the aggregate outputs above are generated from one reproducible run and independently reconciled to the immutable 100-item input manifest.
