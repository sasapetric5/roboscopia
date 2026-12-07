# Knowledge Base Archive Integration Audit

Date: 2026-12-04
Repository target: `sasapetric5/roboscopia`, branch `main`
Scope: `roboscopia-cnc-media.zip` and `roboscopia-robots-kb.zip`
Decision: **do not import archive records into the canonical catalog yet**.

## 1. Local validation performed

The two archives were extracted into an isolated temporary review directory. Their existing Node.js validators and index builders were executed without changing the source archives.

| Component | Result |
|---|---:|
| CNC model validator | PASS — 7 models, 18 categories |
| Media validator | PASS — 9 media records, 7 marked published |
| CNC index builder | PASS — 7 models |
| Robotics model validator | PASS — 6 models, 2 manufacturers |
| Robotics index builder | PASS — 6 models |

These are local archive checks only. They do not establish that the archive code is part of the current GitHub repository, that GitHub Actions passed, or that the modules are integrated into the live website.

## 2. Import-blocking data quality findings

The archive records are clearly demonstration/seed data, not verified real-world manufacturer records:

- CNC model IDs and manufacturer use the `primer-*` namespace (for example, `primer-u500` and `primer-machine-tools`).
- Robotics model IDs and manufacturers also use `primer-*` names (for example, `primer-a1`, `primer-c5`, `primer-robotics`).
- Model source URLs use `https://example.com/s1` and `https://example.com/s2`.
- CNC media includes demo entries with `https://example.com` URLs.
- The CNC archive has seven model records; the Robotics archive has six. Their passing validators prove schema consistency, not factual accuracy or manufacturer identity.

**Import rule:** none of these sample model records, specifications, manufacturer identities or example source URLs may be merged into `data/robots.json` or treated as published product facts. Reuse their schema ideas and UI patterns only after adaptation and tests.

## 3. Media rights findings

The CNC media registry contains nine entries: seven are marked `rightsStatus: own` and `published: true`; two are marked `unknown` and unpublished. The validator correctly blocks publication for unknown/restricted rights.

However, a passing validator only checks the supplied metadata shape and consistency. It does not independently prove authorship, ownership, license scope, source identity or commercial reuse permission. The seven entries marked `own` therefore require an auditable ownership/provenance record before they can be treated as production-cleared assets.

The Robotics archive stores photos and videos directly on model records using a separate metadata shape. This must not become a second media-rights system. Any retained media should be migrated through the canonical media-rights contract and retain its original URL, attribution, license evidence, permitted uses, rights expiry and review history. Missing fields must remain unknown and block publication.

## 4. Cross-catalog validator gaps

The archive validators are not yet safe as an integrated pair:

1. The CNC validator's cross-catalog existence helper returns `true` when the counterpart catalog directory is absent. A missing Robotics catalog can therefore make a CNC-to-Robotics reference pass without being resolved.
2. The Media validator uses the same permissive fallback when a referenced entity catalog is absent. A media record can pass its entity check even though the target catalog was not supplied to the validator.
3. The Robotics validator does not validate `relatedModels` references against the CNC catalog.
4. The archive workflows run their own catalog validators independently. They do not run one combined cross-catalog integrity check.
5. The archive Robotics verification vocabulary (`unverified`, `verified`, `disputed`) and CNC vocabulary must be mapped explicitly to the canonical claim-level verification model; similarly named labels must not be assumed equivalent.

**Required behavior:** an absent counterpart catalog must produce a validation error or an explicit `not_checked` result that blocks integration readiness. It must never be treated as proof that a reference exists.

## 5. Canonical architecture boundary

The current repository already defines:

- `data/robots.json` as the application-facing canonical robot catalog (schema 2.1.0);
- field-level source provenance and claim-level verification;
- a read-only Data Quality Audit and separate review decisions;
- an Evidence Matching & Review Engine;
- a conjunctive ten-gate Publication Readiness Engine.

The archive packages are not the canonical source of truth and must not introduce a parallel robot catalog, parallel claim-verification engine or independent publication decision.

Proposed target model:

- Keep the existing canonical robot records and their stable IDs.
- Add CNC records through a separately versioned canonical CNC collection/schema; do not overload robot records or rename model identities to fit the archive.
- Use shared manufacturer identity only where an actual organization and canonical manufacturer ID are evidenced.
- Represent robot↔CNC relationships as typed, directional references with explicit relation vocabulary and resolvable target IDs.
- Use one media asset/rights contract for both domains.
- Attach every specification to a source and exact evidence locator where available; archive validation status is not evidence verification.
- Feed both catalog audits, evidence status and media-rights status into the existing publication gates. No successful gate may override a missing or failed gate.

## 6. Shared contract baseline

A design-only shared Manufacturer and Media contract is now documented in `docs/SHARED_MANUFACTURER_MEDIA_CONTRACT.md`. It defines candidate/verified manufacturer identity, a separate CNC collection boundary, typed cross-domain relations, and evidence-backed media rights. It is explicitly not yet wired into production readers or registries.

## 7. Safe integration sequence

1. Define and version the canonical CNC schema and manufacturer/family/model identity rules.
2. Define the shared typed relationship contract and strict cross-catalog resolver.
3. Define one media asset and rights-evidence contract; preserve unknown rights as blocked.
4. Run the new read-only cross-catalog audit (`scripts/knowledge-base-archive-audit.mjs`) against extracted archives. It checks catalog presence, model/manufacturer IDs, bidirectional robot↔CNC references, placeholder sources and media entity/rights references. It emits a report and never writes canonical data.
5. Build format-specific read-only migration adapters only after the archive schemas and real source records are stable. Emit a migration report; do not write canonical data.
6. Add/extend fixtures for duplicate IDs, invalid source URLs, contradictory verification states and expired permissions as the migration adapter is implemented.
7. Keep integration tests proving that unresolved references and uncleared media cannot become publication-eligible.
8. Only after the migration report contains real, attributable records, review each proposed canonical mapping and migrate approved records.
9. Run the complete existing test suite, Data Quality Audit, Evidence Registry audit and Publication Readiness checks.
10. Deployment remains a separate final action requiring explicit approval.


## 9. Latest CI and Phase 1 artifact verification (2026-12-04)

The corrected fixture commit was followed by GitHub Actions workflow **#347** (47421247904) on commit 701aa70529af9cd08aaf86a9d3ccf33d27b636d4; conclusion: **success**. All 23 principal job steps completed successfully, including the full test suite, Evidence Registry integrity audit, report generation, readiness calculation, extraction/acquisition CLI validation and artifact uploads. Workflow #346 (47421218147) for the fixture-fix commit was cancelled; #347 is the successful run to use for this checkpoint.

The uploaded roboscopia-phase1-audit-reports ZIP was downloaded and inspected. Its authoritative readiness result is **BLOCKED_NO_EVIDENCE**, not ready:

- 7 catalog records; 0 audit errors; 15 data-quality warnings.
- 20 registered sources; 39 catalog claims.
- 10 document-registry entries; 9 still report DOCUMENT_NOT_ACQUIRED.
- 0 evidence packages and 0 extracted evidence candidates in the standard Phase 1 run.
- 39 claims without evidence; 0 eligible; 39 quarantined.
- Review Queue: 22 open items; none resolved or in review.
- No canonical catalog mutation; automatic approval remains disabled.

The parser benchmark ZIP was also inspected. It executed Poppler, OpenDataLoader 2.5.23 and Docling 2.151.1 against **one synthetic two-page fixture**. All three found the five expected snippets and four expected table rows in that fixture. This is a successful execution/fixture-recall check only; it is not a production-document accuracy benchmark and does not establish PAROL6 extraction coverage.

### PAROL6 integration boundary

scripts/parol6-evidence-pipeline.mjs already contains a read-only bridge for Evidence Package → scoped Rights Decision → extraction report → Evidence Matching → review queue. It checks document SHA-256/source identity/page count, candidate document/source/model identity, page locators and claim coverage; it does not approve claims or mutate the catalog. However, the current documentation-pilot-audit.mjs deliberately keeps the PAROL6 pilot separate from catalog claims (catalogClaimMatching: false), and the standard #347 Phase 1 run did not execute this bridge with a real extraction report. The pilot audit's 21 candidates and zero structural errors therefore must not be represented as 21 matched or verified claims.

**Next implementation gate:** run the bridge against an extraction report produced from the exact locally held PAROL6 PDF (matching SHA-256 e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f), inspect every candidate's field, value, qualifier and printed-page locator, then resolve any matcher/locator gaps. Keep results in a pilot-only report and review queue until a separate decision explicitly authorizes catalog mapping. The original PDF must remain outside the public repository.
## 8. Current outcome

- Archive-local validators and index builders: **passed**.
- Archive factual/source verification: **not established**.
- The initial audit implementation expected the wrong model-directory level; that defect was found during source inspection and corrected before claiming a valid archive-wide audit result.
- The earlier provisional warning/error totals must not be used as an audit result; a fresh run against the actual archive directories is required.
- Read-only cross-catalog archive audit: **implemented; implementation was corrected to match the actual archive layout** (`data/<domain>/models/*.json` plus generated `index.json`).
- GitHub Actions run #344 failed in the full suite: 314 passed, 5 failed, 1 skipped out of 320. The five failures were the new archive-audit tests; the fixture relationship objects omitted the now-required relation label. The fixtures were corrected in commit `9e423dbb01c3d561bcf6a8f43f7b2a6797194ffd`. A post-fix Actions result has not yet been returned; do not mark the suite green.
- Media ownership/permission proof: **not established by the archive validator**.
- Production publication readiness: **not established**.
- Canonical catalog mutation: **none performed**.
- Deployment, DNS, paid services and infrastructure changes: **none performed**.

This audit is a guardrail for the next implementation phase, not a declaration that either archive is production-ready.

## 10. Local PAROL6 execution path added (2026-12-04)

Added `scripts/run-parol6-evidence-pipeline.mjs` (commit `f54dc060303ed8cd840879c1dc8dd9d1120e704c`). This is a local-only runner: it accepts a local PDF path, verifies the complete file SHA-256 against the registered Evidence Package before extraction, uses the existing `pdftotext`-based extraction engine, applies the scoped PROCESS rights decision, runs deterministic Evidence Matching and produces a pilot-only JSON report. It refuses a different PDF, does not fetch URLs, does not use OCR, does not approve claims and cannot mutate the catalog. Output creation is exclusive (`wx`) with restrictive file mode.

The Library copy `483727036.pdf` was materialized for a read-only source check. Its actual SHA-256 is `e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f`, byte size 13,776,175 and page count 402, matching the Evidence Package metadata. `pdfinfo` and `pdftotext -layout` succeeded. Pages 53–55 and 215 were inspected directly: the specifications table, joint-range table, multi-column speed table, and the explanatory payload passage are present at the registered locators. This validates the local source file and its page structure; it is not yet a completed run of the repository's Node pipeline against the real PDF.

**Execution status:** the new runner commit has no associated GitHub Actions run visible through the workflow-run lookup. Do not mark its automated tests or real-PDF matching as passed until a run is observed or the runner is executed in a checkout with the local PDF available. The original PDF remains outside the repository.
