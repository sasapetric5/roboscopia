# Components + Intelligence — integration contract and staged plan

Status: staged read-only integration adapters and validators; no production runtime or deployment enabled.
Target branch: staging/icm-parol6-pilot (main remains unchanged).
Scope: integrate the Components and Intelligence modules from the 2026-12-04 ZIP archives with the existing ROBOSCOPIA data model without copying canonical records or changing publication state.

## 1. Current repository facts

- Robotics canonical catalog: `data/robots.json`, schema version 2.1.0.
- Robot model identity is the stable `records[].id`; manufacturer and family identity are normalized through `manufacturerId` and `familyId`.
- The same file currently contains the normalized source registry in `sources[]`; specification-level source references use `sourceId` and provenance metadata.
- Evidence-document registry is separate at `data/evidence-document-registry.json`; evidence packages are kept separately.
- Existing comparison runtime is read-only and uses `agents/comparison-compatibility-agent.mjs` and `agents/roboscopia-supervisor.mjs`.
- The current repository listing does not contain `data/robots/models` or `data/cnc/models`. Do not assume either path exists.
- Canonical CNC machine-tool catalog: `data/cnc.json`, schema version 1.0.0; it references the shared Source Registry in `data/robots.json` and currently contains one source-linked, unpublished Haas VF-2SS candidate. CNC research agents are not themselves a canonical CNC catalog.

## 2. Source-of-truth boundaries

| Domain | Authoritative owner | Integration rule |
|---|---|---|
| Robot identity and specifications | `data/robots.json` | Components and Intelligence reference stable robot IDs; never clone or overwrite records. |
| CNC identity and specifications | `data/cnc.json`, schema 1.0.0 | Stable CNC model IDs and claim-level source references; candidate records stay unpublished until reviewed. |
| Manufacturers and families | Canonical domain registry | Reuse existing IDs; no inferred manufacturers or family merges. |
| Sources | Existing Source Registry | Reuse `sourceId`; a URL alone does not make a claim verified. |
| Documents and extracted evidence | Evidence Document Registry / Evidence Packages | Reference document/evidence IDs; do not duplicate source or document registries. |
| Components | New linked domain, pending schema approval | A component has its own identity only when supported by documentation; links to robot/CNC models are foreign references. |
| Intelligence | Read-only derived service | Query canonical records and registries; do not own a parallel catalog. |
| Marketplace | Separate future commercial domain | Seller claims, listing prices and availability must never overwrite canonical technical facts. |

## 3. Proposed shared identifier contract

- `modelRef`: `{ domain: "robot" | "cnc", modelId: string }`. The ID must resolve in the corresponding canonical domain.
- `componentId`: stable, non-recycled component identity. Manufacturer part numbers remain aliases/identifiers, not substitutes for source-backed identity.
- `sourceId`: must resolve in the existing Source Registry. Unknown IDs fail validation.
- `documentId` / `evidencePackageId`: optional references to the existing evidence registries; no duplicate document objects.
- `configurationId`: optional and valid only when the canonical model defines that configuration. Do not infer applicability from the parent model.
- `verificationStatus`: preserve existing states such as `source_linked_unverified`, `verified`, `conflicting`, `outdated`, `missing_source`, and `rejected`. Never upgrade status automatically because a module test passed.

This is a proposed interface contract, not a migration instruction. Exact field names must be reconciled with the ZIP module schemas before implementation.

## 4. Components module integration

1. Keep the ZIP's component taxonomy and UI code isolated while reviewing it; do not copy its sample catalog into canonical data.
2. Replace permissive compatibility-target validation with strict domain-aware resolution. Missing canonical model directories or registries must produce an explicit integration-blocked result, not a successful "target exists" fallback.
3. Keep standalone demo validation separate from strict repository integration validation.
4. Reject production component records whose source IDs do not resolve, whose source URLs are placeholders (including `example.com`), or whose target model/configuration does not exist.
5. Require evidence for technical values and preserve original units, qualifiers, applicability and rights state.
6. Use the existing canonical model IDs and source IDs; do not generate duplicate robot/CNC model records.
7. Only add documented real components after the source, identity and applicability checks pass. Sample manufacturers and records remain test fixtures only.

## 5. Intelligence module integration

1. Replace the ZIP catalog builder's assumption that both `data/robots/models` and `data/cnc/models` exist with explicit adapters to the actual canonical schemas.
2. The builder must fail closed or leave its output untouched when a required source domain is missing; it must never overwrite a non-empty catalog with an empty result after silently skipping missing directories.
3. Prefer a read-only runtime over generating a second canonical catalog. Any derived index must be reproducible and disposable.
4. Reuse the existing comparison agent and supervisor where their contracts fit. Avoid a second comparison policy or a hidden overall score.
5. Preserve model/configuration boundaries, source provenance, qualifiers, units, conflicting claims and evidence status in all comparison results.
6. Recommendations must state their criteria and evidence basis; they must not imply objective ranking when records are incomplete or incomparable.
7. Keep the AI assistant optional and disabled by default until security, rate limiting, budget controls and provider approval are complete.

## 6. Integration test matrix

| Test | Expected result |
|---|---|
| Valid robot model reference | Resolves to exactly one canonical robot record. |
| Missing robot ID | Fails; no synthetic fallback. |
| CNC reference while canonical CNC source is absent | Explicitly blocked; not treated as valid. |
| Unknown source ID | Fails validation. |
| Placeholder `example.com` source | Rejected from production fixture set. |
| Sample manufacturer/model | Remains test-only and cannot enter canonical data. |
| Configuration-specific value without matching configuration evidence | Quarantined / not applicable; never inherited. |
| Conflicting source claims | Both retained with conflict status; no automatic winner. |
| Missing source directory during Intelligence build | Non-zero failure or no-write; existing output preserved. |
| Empty input domain | Explicit empty-input failure unless an intentional empty build is separately authorized. |
| Comparison of incomparable units/conditions | Marked incomparable or qualified; no aggregate score. |
| Runtime query | Read-only; no canonical catalog or registry mutation. |
| AI provider unavailable / secret absent | Assistant remains disabled; core search/comparison still work. |
| AI rate limit exceeded | Request rejected safely; no provider call. |
| Regression run | Existing Data Engine, evidence, rights, matching and catalog tests remain green. |

## 7. AI Assistant security gate

Before any public endpoint is enabled:
- Apply edge/platform rate limiting and per-client quotas.
- Add request-size, schema, timeout and concurrency limits.
- Keep provider credentials in server-side secrets only; never in browser bundles or repository files.
- Add budget ceilings and usage logging with no sensitive prompt retention by default.
- Treat user documents and retrieved content as untrusted data; defend against prompt injection.
- Validate response structure and evidence references; unsupported technical claims must not be emitted as facts.
- Return a safe disabled/unavailable response when configuration is absent.
- Verify the provider, model, pricing and any paid usage with the project owner before activation.

## 8. Delivery sequence and gates

- Gate 0 — confirm canonical robot/source/evidence interfaces and decide the future CNC canonical schema. Documentation only.
- Gate 1 — strict Components integration validator and read-only adapters.
- Gate 2 — source-backed real component candidates, initially quarantined; no automatic publication.
- Gate 3 — read-only Intelligence adapters and fail-closed index builder.
- Gate 4 — integration and negative tests against actual canonical records.
- Gate 5 — AI security and rate-limit review; provider remains disabled until separately approved.
- Gate 6 — full regression audit and artifact review.
- Deployment is a separate final step and requires explicit approval.

## 9. Explicit non-goals

This plan does not authorize:
- replacing or bulk-importing either ZIP catalog;
- modifying canonical robot/CNC records or verification decisions;
- inventing manufacturers, models, part numbers, specifications or source URLs;
- enabling paid Anthropic/API usage;
- creating Cloudflare resources, secrets, rate-limit rules or public endpoints;
- changing DNS, production settings or deployment state;
- automatic approval, publication or catalog mutation.

## 10. Gate 1 implementation — read-only integration audit

Implemented on `staging/icm-parol6-pilot`:
- `scripts/components-intelligence-integration-audit.mjs`
- `tests/components-intelligence-integration-audit.test.mjs`
- CI invocation in `.github/workflows/data-quality.yml`; its JSON report is uploaded with the Phase 1 audit artifacts.

The validator uses a deliberately small integration manifest contract: `components[]`, each with a mandatory stable `componentId`, `modelRef: { domain: "robot" | "cnc", modelId }`, an explicit `applicability` scope, and one or more canonical `sourceIds`. Optional `sourceUrls` are checked for placeholder domains. This is an adapter contract for future integration; it does not assume the ZIP's demo catalog is production-ready or silently translate its records.

Checks include canonical robot IDs, duplicate identities, source IDs on existing robot specifications, source/provenance consistency, component model references, canonical source references, sample/demo flags and `example.com` placeholders. CNC model references fail closed until a canonical CNC database with a `records[]` collection is explicitly supplied. The canonical CNC dataset is now supplied explicitly through `data/cnc.json`; missing or malformed CNC input remains blocked.

The audit is read-only, performs no network access, makes no rights or verification decisions, and does not write to the canonical catalog. Tests cover valid references, unknown robot/source IDs, blocked CNC references, demo placeholders, source mismatches and immutability. The ZIP standalone validators remain separate.

CI execution is the authoritative runtime check; a commit or successful file write is not evidence that the workflow passed. Review the workflow run and its uploaded JSON report before treating Gate 1 as complete.

### 10.1. ZIP schema review and non-vacuous gate

The latest Library ZIPs were re-opened and inspected against the repository contract. The Components ZIP contains 11 component model files, all marked `_sample: true`; its local source IDs (`s1`, `s2`) resolve only to `example.com` placeholders, and its compatibility links include demo robot/CNC/component IDs. The Intelligence ZIP contains 13 catalog entities marked as sample data and 18 application entries, also using demo identifiers/source references. Its catalog builder assumes `data/robots/models` and `data/cnc/models`; these are not the canonical paths currently present in this repository, and a missing input must not be interpreted as an empty production catalog.

Consequently, neither ZIP is eligible for production integration. The CI audit was tightened so an empty component manifest produces `review_required` with `NO_COMPONENT_CANDIDATES`, rather than a misleading `passed` status. The overall GitHub workflow may still pass because this is a non-failing readiness warning; it does not mean component data has been integrated. The ZIPs remain isolated demo packages until real, documented component records and explicit canonical references are available.


## 11. Canonical CNC catalog established (2026-12-05)

The canonical CNC machine-tool catalog now exists at `data/cnc.json` (schema 1.0.0). It is separate from the Robotics model collection and does not import the seven `primer-*` demo records from the earlier ZIP archive. It now contains three manufacturer candidates: Haas VF-2SS, Okuma MU-S600V and Mazak CV5-500.

- Manufacturer identity: Haas Automation (`haas-automation`).
- Initial model candidate: Haas VF-2SS (`haas-vf-2ss`), a vertical machining center.
- Official source: Haas product specifications page, registered as shared Source Registry entry `src-0021`.
- Eleven metric specifications are source-linked to `src-0021`; every claim remains `source_linked_unverified`.
- Both model records remain `candidate`, `published: false`. No image/media was imported.
- Okuma Corporation is registered as manufacturer `okuma`; its MU-S600V candidate has five highlighted specifications linked to shared Source Registry entry `src-0022`.
- Yamazaki Mazak Corporation is registered as manufacturer `yamazaki-mazak`; its CV5-500 candidate has four variant-specific specifications linked to shared Source Registry entry `src-0023`.
- The shared Source Registry entry is `not_reviewed`; source identity is not claim verification or a grant of processing, media, display or redistribution rights.
- The new read-only validator is `scripts/cnc-catalog-audit.mjs`; regression coverage is in `tests/cnc-catalog-audit.test.mjs`.
- The Data Quality workflow runs the CNC audit and supplies `data/cnc.json` to the Components/Intelligence integration audit.

The initial seed is intentionally small: it proves the canonical schema and source-reference path with three real manufacturer models from three manufacturers, not breadth of market coverage. The next data phase should add more models only from manufacturer-owned model pages or official downloadable technical documents, preserving configurations, units, qualifiers, source revision and evidence locators. Do not mark a claim verified until a reviewer has checked the exact value and applicability against the source. CNC records remain outside publication until the existing review/publication gates permit them.


## 12. Shared canonical adapter and strict Components contract (2026-12-06)

The staging integration audit now delegates robot/CNC model resolution to `adapters/canonical-model-reference.mjs`; it no longer maintains a separate permissive model lookup path.

The strict component contract is:
- `componentId`: required, stable and unique within the supplied component manifest. Legacy `id` is not silently accepted as a substitute.
- `modelRef`: required and resolved through the shared adapter against `data/robots.json` or `data/cnc.json`. Unknown IDs, duplicate canonical IDs and unavailable domain catalogs fail closed.
- `sourceIds[]`: required and every value must resolve in the shared Source Registry in `data/robots.json:sources[]`. Placeholder URLs remain prohibited.
- `applicability`: required and explicit. `{ scope: "model" }` declares model-wide applicability. `{ scope: "configuration", configurationId }` is accepted only when that exact configuration ID exists on the resolved canonical model. No implicit inheritance or guessed compatibility is allowed.
- A CNC model with no declared configuration registry cannot accept a configuration-scoped component reference.

Regression tests cover missing/duplicate component IDs, known and unknown robot/CNC model IDs, canonical source IDs, sample/placeholder rejection, model-wide scope, valid exact robot configuration, unknown configuration and missing applicability. The audit remains read-only, makes no rights or verification decisions and cannot publish or mutate catalog records.

The Components ZIP's sample records remain excluded. This commit establishes the integration contract and validator wiring only; it does not claim that production component records have been imported or reviewed.


## 13. Intelligence canonical read adapter — staged implementation (2026-12-06)

Added `adapters/canonical-intelligence-read-service.mjs`. It adapts the existing canonical `data/robots.json` and `data/cnc.json` records directly to the existing read-only `agents/comparison-compatibility-agent.mjs` service contract. No `data/robots/models` or `data/cnc/models` directories are scanned or required, and no second catalog is generated.

Safety and data-integrity behavior:
- Both canonical domains must be explicitly supplied and contain non-empty `records[]`; missing or empty input returns an explicit blocked result. It cannot silently convert a missing directory into an empty catalog.
- Duplicate IDs within either catalog and ID collisions across robot/CNC domains block service creation.
- Unknown model IDs return no model/claims; malformed or duplicate specification names fail closed at model inspection / comparison input.
- Specification values retain their original units, qualifiers, source IDs and verification status. No human review is inferred; `humanReview` remains null.
- The service is read-only, makes no network calls, creates no files and exposes no publication or approval operation.
- Existing comparison logic remains the comparison engine; the adapter supplies it canonical data rather than copying or re-implementing its policies.

Regression tests cover both-domain resolution, missing/empty catalog blocking, duplicate/colliding model IDs, preservation of provenance and qualifiers, malformed specifications, unknown IDs, immutability and integration with the existing comparison agent.

This is a staged adapter implementation, not a claim that the Intelligence ZIP's sample application catalogue has been imported or that an AI assistant/API has been activated. The ZIP's demo records remain excluded. Full workflow CI is required before treating this gate as passed.


## 14. Components → Intelligence query bridge — staged implementation (2026-12-06)

Added `adapters/components-intelligence-query-service.mjs`. It accepts an explicit component manifest, runs the strict Components integration audit, resolves model identities through the canonical Intelligence read service, and delegates technical comparisons to the existing comparison/compatibility agent.

The bridge returns three deliberately separate views:
- the existing comparison result, without rewriting its comparison semantics;
- component records grouped by canonical model, with exact `componentId`, `modelRef`, `applicability`, `sourceIds[]`, component verification status and the corresponding shared Source Registry records;
- original claim-level evidence metadata, preserving source IDs, units, qualifiers and verification status that the comparison agent's compact result does not expose.

Configuration rules:
- Model-wide components are included for a model query.
- Configuration-scoped components are excluded from model-wide queries.
- They are included only when the caller selects the exact registered `configurationId`.
- Unknown or ambiguous configuration selections block the comparison rather than silently falling back.

Rights and publication safeguards:
- Source Registry rights/restriction metadata is passed through as metadata only; a source link never grants acquisition, processing, storage, display or redistribution rights.
- Component verification defaults to `source_linked_unverified` only when the record carries no explicit status; existing explicit status is preserved.
- Sample/demo records and invalid model/source references fail closed.
- No network access, source acquisition, catalog mutation, automatic approval, compatibility decision, ranking or publication is performed.

Tests cover robot and CNC component joins, configuration isolation, unknown configuration rejection, provenance preservation, rights metadata pass-through, sample rejection and catalog immutability. The bridge accepts a manifest explicitly; this does not mean the Components ZIP demo records have been imported or that production component data currently exists. Full CI is required before this integration gate is considered passed.
