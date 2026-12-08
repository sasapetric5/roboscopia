# Archive reuse audit — 2026-12-08

## Scope and method

Reviewed the non-image Library project archives dated 2026-12-04 through 2026-12-07:
- `roboscopia-main.zip`
- `roboscopia-accounts.zip`, `roboscopia-accounts-hardened.zip`, `roboscopia-accounts-canonical-integration.zip`
- `roboscopia-infrastructure.zip`
- `roboscopia-components.zip`
- `roboscopia-intelligence.zip`
- `roboscopia-cnc-media.zip`
- `roboscopia-robots-kb.zip`
- `roboscopia-marketplace.zip`
- `roboscopia-monetization.zip`

All 11 ZIP archives passed the ZIP CRC integrity test. This establishes archive readability only, not correctness, security, runtime compatibility, or production readiness. The current repository was inspected on `main` at the time of review (including `README.md`, `wrangler.toml`, `data/robots.json`, `data/cnc.json`, `media.js`, and `scripts/autonomous-publication-gate-adapter.mjs`). The current architecture is not identical to the archived standalone modules.

## Findings and decisions

### 1. Accounts — reuse selected policy ideas, do not transplant the application

The three accounts archives are successive variants, not three independent modules. The canonical-integration variant is the most relevant because it adds a read-only `accounts-evidence-gate.mjs` bridge for canonical robot/CNC records, source registry, evidence packages and human decisions.

Useful patterns:
- Centralized RBAC permission map.
- Short-lived, one-time OTP with atomic consumption and rate limits.
- Hashed session tokens, secure host cookies, CSRF checks and recent-authentication checks for sensitive actions.
- Append-only audit log.
- Admin content changes proposed as GitHub pull requests, never direct catalog writes.
- Evidence gate checks source identity, exact document hash, quote/locator, processing permission and review decision; gate itself does not mutate catalog data.

Blocking compatibility/security notes:
- The module is designed for Cloudflare Pages Functions + D1. The current project has a Worker + Durable Objects quarantine architecture and no confirmed D1 account deployment. It is not a drop-in runtime integration.
- Its README explicitly says D1 runtime integration and production configuration have not been run.
- Email delivery, GitHub token scopes, Access protection, D1 schema/bindings and secret configuration would all require separate approval and implementation.
- The evidence adapter uses `node:crypto`; any Worker use must be checked against the actual runtime and test configuration.
- The admin flow includes a final `verified` action for a privileged human role. This must not become a shortcut around the current publication/evidence policy. Keep the current policy: human decisions are explicit evidence inputs, not blanket approval; factual and publication gates remain separate.
- Do not deploy account endpoints, D1, email services, or GitHub write credentials as part of this reuse exercise.

Decision: retain the RBAC, atomic OTP, append-only audit, PR-only catalog-editing and read-only evidence-gate patterns as design references. Reimplement only after a dedicated account/auth product decision and a Worker-compatible architecture review.

### 2. Infrastructure — selectively reuse checks, avoid competing infrastructure

The archive contains integrity/history checks, policy checks, backup verification/runbook, NFR checks, monitoring and JSON-to-SQL migration examples.

Useful candidates:
- Read-only integrity and history check patterns.
- Backup verification and recovery runbook structure.
- NFR baseline/checklist.
- Monitoring target definitions and synthetic checks, if adapted to existing observability.

Do not transplant:
- JSON-to-SQL/D1 migration or D1 schema as an implied infrastructure decision.
- Deployment workflows that can publish or change Cloudflare resources.
- The archive's remediation script until every operation is reviewed and proven non-destructive.

Decision: extract check logic only where it adds a missing invariant to existing CI. Existing current integrity, registry, manifest and data-quality workflows remain authoritative; no second competing pipeline.

### 3. Components — good future schema reference, sample data is not production data

The module defines category applicability/required fields, canonical spec keys and source-backed relationships such as `used_in`, `compatible_with`, `requires` and `alternative_to`. It also builds a reverse index.

Critical restriction: its README says all included component models are fictional samples (`_sample: true`). None may be copied into the public catalog as real products.

Decision: reuse the taxonomy and relationship validation concepts only after mapping them to the canonical catalog/evidence schema. Do not add a parallel components catalog or copy sample records.

### 4. Intelligence — useful deterministic algorithms, but its data model is incompatible

The archived engine includes bilingual token normalization, search ranking, unit conversion, query parsing, constraint evaluation, comparison and deterministic recommendations.

Risks:
- It expects its own `catalog.entities/configs/specs` shape, not current `data/robots.json` and `data/cnc.json`.
- Its trust helper treats a record-level `verification === "verified"` as confirmed; this is weaker than the current claim-level Source Registry + Evidence Package + source verification + evidence matching rules.
- It includes a legacy vocabulary and unit system that must be checked against canonical quantity/unit semantics.
- The assistant endpoint optionally requires a paid external model API key; this must not be enabled by default.

Decision: algorithm-level reuse only. First build an adapter over the current canonical catalogs and current evidence-aware statuses. Never copy its trust helper or paid assistant setup.

### 5. CNC + media — schema patterns are useful, media examples are not real product assets

Useful:
- Separate media registry with asset identity, publisher/author, licence, permitted uses, attribution, review date and publication status.
- Fail-closed rule: unknown/restricted rights must not publish.
- Lazy media loading and video poster/deferred loading patterns.
- CNC taxonomy and model-to-robot relationships.

Restrictions:
- Included media and CNC models are marked as samples; sample SVGs are placeholders.
- The media module's own rights fields must not override the current independent media-rights decision gate.
- Do not treat a source URL or an archive's `rightsStatus` as independent proof of permission.

Decision: reuse only the registry field design and fail-closed validation ideas after mapping to the current Media Rights evidence model. No sample assets or sample CNC records enter production.

### 6. Robotics KB — structural reference only

The archive describes taxonomy, manufacturer/model files, validators and generated indexes, but explicitly says all included model records are fictional samples.

Decision: do not create a second robotics catalog. Current canonical `data/robots.json` and its Source Registry remain the source of truth.

### 7. Marketplace and monetization — defer

Marketplace contains sample listings/sellers/promotions and a report endpoint requiring a KV binding. Monetization uses D1, admin secrets, lead/affiliate endpoints and commercial audit data. Its README explicitly says price points are hypotheses and privacy/retention text needs legal review.

Decision:
- Keep marketplace and monetization isolated from factual ranking, evidence, verification and comparison.
- Any sponsored placement must be clearly labeled and must never influence technical ranking.
- Do not create KV/D1 resources, secrets, paid lead flows, payment services or public endpoints now.
- Revisit only after the evidence-led catalog and privacy/security requirements are stable.

## PAROL6 and workflow artifact cross-check

The PAROL6 locator report indicates 21/21 locators found in the referenced PDF, but this is locator validation, not factual verification. The evidence review report states that Evidence Matching has not yet been run and the candidates remain review-pending. Therefore no claim is approved and no catalog update is justified by these reports alone.

The archived GitHub Actions ZIP passed its internal manifest/checksum validation, but it is an older artifact. Its Phase 1 report is blocked and must not be represented as the latest CI result or as current readiness evidence.

## Recommended implementation order

1. **PAROL6 end-to-end execution first — do not build another bridge:** the current repository already contains `scripts/parol6-evidence-pipeline.mjs`, `scripts/evidence-package-matching-adapter.mjs`, `scripts/evidence-matching-review-engine.mjs` and the PAROL6 review queue/decision tooling. The existing pipeline is read-only and requires the exact local PDF extraction report, matching SHA-256, canonical source and scoped processing-rights decision. The next gap is an actual reproducible run with extraction output from the exact local PDF, followed by inspection of matching coverage and exceptions. Keep the pilot isolated until catalog-claim links are explicitly validated; no auto-approval and no catalog mutation.
2. **Infrastructure gap analysis:** map each archive integrity/history/backup/NFR check to current scripts and CI. Port only missing, dependency-free checks with regression tests.
3. **Components schema mapping:** draft a mapping from archived taxonomy/relationships to canonical catalog records; validate source-backed relationships and reject sample data.
4. **Intelligence adapter evaluation:** benchmark search/comparison algorithms against current canonical robot/CNC records and ensure claim-level evidence statuses are preserved. Do not copy its weaker record-level trust helper.
5. **Accounts product decision later:** only after a Worker-compatible auth architecture, Access policy, data-storage choice, privacy model and threat review are approved.
6. **Marketplace/monetization later:** after separate product, legal, privacy and security review.

## Acceptance criteria for any future code reuse

- No duplicate canonical catalog or Source Registry.
- No fictional `_sample` records in production data.
- No weakening of source, factual, publication, security or media-rights gates.
- No direct catalog mutation from an account/admin UI.
- No paid external API or new Cloudflare resource by implication.
- Add regression tests and run the full CI suite.
- Report commit, CI result and deployment status separately. Deployment remains a separate, explicitly approved final step.

## Additional current-repository cross-check

The current `main` already has a dedicated PAROL6 pipeline and matcher adapter. This is a stronger and more specific implementation than the generic Accounts archive bridge. Therefore the Accounts archive does not justify replacing or duplicating the current Evidence Matching implementation. The PAROL6 pipeline checks canonical source identity, scoped PROCESS rights, document SHA-256, source URL, page count, model identity and locator coverage, and explicitly returns `automaticApproval: false`, `automaticPublication: false` and `catalogMutationAllowed: false`.

The current documentation-pilot audit intentionally reports `catalogClaimMatching: false`. The 21 candidates from the Library locator report are therefore not evidence that the pipeline has already run against the exact PDF or that 21 catalog claims matched. The precise next task is to obtain/use the exact local PDF extraction report and run the existing pipeline, then inspect the output and any gaps. Do not write catalog links or claims merely to make the pilot pass.

## Current decision

This audit is documentation and analysis only. No archived application code, sample data, secrets, Cloudflare bindings, D1/KV resources, workflows or deployment configuration have been copied into the current project.

## CI confirmation — commit `e7ff775`

The GitHub Actions run associated with this audit commit completed successfully:
- Workflow run: [ROBOSCOPIA Data Quality #870](https://github.com/sasapetric5/roboscopia/actions/runs/48151378361).
- Both jobs completed successfully: data-quality audit/tests and parallel media-rights regression tests.
- The run uploaded Phase 1 audit reports and the parser benchmark report. The Phase 1 artifact is retained by GitHub until 2027-01-07 (subject to GitHub artifact availability).
- The emitted Phase 1 readiness result was `AUTOMATED_QUARANTINE`, with `executionStatus: completed`, `catalogMutation: false`, 23 sources, 60 claims, 21 evidence candidates, 13 claims without matching evidence, 21 open matching-review items, 0 eligible claims and 60 quarantined claims. Data Quality reported 0 errors and 18 warnings (`SOURCE_NOT_REVIEWED`).
- Owner review actionable count was 0. This is consistent with the rule that rights clearance must exist before owner exception review is requested.

**Execution boundary:** this workflow run confirms the repository's CI matching/audit path and synthetic parser benchmark. It does **not** prove that `scripts/run-parol6-evidence-pipeline.mjs` was executed against the exact 402-page local PAROL6 PDF. The local runner still requires the PDF file as input and verifies its registered SHA-256 before extraction. The PDF was not added to the public repository, and no such local-run result is claimed here.

## Selected reuse patterns implemented in current main

The PAROL6 pilot produced a concrete, tested integration path and transferred these reusable patterns into the current architecture without copying incompatible archive applications:

1. **Exact-source identity propagation:** the local runner now obtains `manufacturerId` from the canonical PAROL6 model record and `documentId` from the registered Evidence Package. It fails closed if canonical model identity is incomplete. This fixes the 41/41 `model_identity_unverified` outcome without weakening the matching engine.
2. **Locator-scoped extraction:** the runner derives allowed PDF pages from registered package locators and filters candidates outside that scope before matching. Excluded rows are preserved in the audit report rather than silently dropped.
3. **Ephemeral document processing:** a dedicated Actions workflow downloads the official PDF to temporary runner storage, verifies the exact registered SHA-256, runs the existing local runner, removes the PDF and uploads only the JSON report.
4. **Read-only and no-auto-approval contract:** the workflow asserts full 21/21 claim locator coverage, identity propagation and no catalog mutation/automatic approval/publication.

Latest verified run: [PAROL6 Local PDF Evidence Pilot #9](https://github.com/sasapetric5/roboscopia/actions/runs/48155679271), commit `f3803daed52d4d7d9c8546c31615c238dc235088`. The run detected 41 raw candidates, retained 33 within registered locator scope and excluded 8 unrelated candidates. All 21 package claims remained covered; all 33 retained comparisons remain open as `non_scalar_review`. No catalog data was changed.

**Archive-code transfer decision remains selective:** no standalone Accounts, D1, marketplace, monetization, sample component catalog or weaker intelligence trust helper was copied. Those archives remain incompatible or unsafe to transplant as-is. The proposed catalog relationship validator is not the next target: current `main` already contains `scripts/components-intelligence-integration-audit.mjs`, a read-only robot/CNC relationship and source-reference audit. The next suitable archive transfer has now been implemented as `adapters/robot-catalog-search-runtime.mjs`: a dependency-free, read-only bilingual lexical search adapter over canonical `data/robots.json`, wired into `knowledge-base.html` for relevance-ranked results. Its tests cover Serbian diacritics, Serbian/English discovery, model/manufacturer lookup, category synonyms, stable behavior and the strict no-verification/no-publication/no-rights-decision boundary. The archive's record-level `trustOf` helper, sample catalog and paid assistant endpoint were not copied. Unit conversion and constraint recommendations remain deferred: the current comparison agent explicitly treats unit conversion as unsupported and does not rank technical performance; no canonical quantity/unit mapping has yet been approved for this catalog schema.
