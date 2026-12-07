# Roboscopia Module Integration Contract

**Contract version:** 1.0.0  
**Status:** Development contract; adapters are not all implemented  
**Target branch:** `staging/icm-parol6-pilot`  
**Authority:** Existing canonical Roboscopia registries and engines  
**Safety:** Read-only integration first; no catalog writes, automatic approval, publication, deployment, or production-data changes.

## 1. Purpose

This contract defines how the separately archived Roboscopia modules can be connected without creating parallel catalogs, duplicate source registries, duplicate evidence stores, or competing business rules.

The ZIP archives are implementation inputs, not production releases. A module is not production-ready merely because its standalone validator passes.

## 2. Canonical owners

| Domain | Canonical owner | Consumers | Mutation rule |
|---|---|---|---|
| Robot models/specifications | `data/robots.json` (`records[].id`) | Robotics KB, Components, Intelligence, React | Existing Data Engine/review path only |
| CNC models/specifications | `data/cnc.json` (`records[].id`) | CNC UI, Components, Intelligence, React | Existing Data Engine/review path only |
| Manufacturers/families | Domain registries in canonical catalogs | All presentation and intelligence modules | Reuse IDs; no inferred merges |
| Sources | `data/robots.json:sources[]` | All technical domains | Reuse `sourceId`; URL is not verification |
| Evidence documents | `data/evidence-document-registry.json` | Evidence Engine, dossier UI, AI retrieval | Existing Evidence workflow only |
| Evidence packages | `data/evidence-packages/**` | Extraction, matching, review | Immutable provenance; no duplicate package store |
| Media assets/rights | Media Asset Registry + Rights Engine | Robotics/CNC galleries, React | Fail closed; no display permission inferred |
| Background jobs | Evidence Job Ledger / Queue | Crawlers, extraction, recovery | Idempotent jobs; bounded retries |
| Accounts | Accounts module + approved identity/session adapter | Marketplace, user workspace, admin | No public enablement until D1/Pages integration tests pass |
| Marketplace | Marketplace module, future commercial domain | React, Accounts, Monetization | Seller claims never overwrite technical facts |
| Monetization | Monetization module | Marketplace, Accounts | No payment provider or paid service without approval |
| Intelligence | Existing agents + read-only adapters | Search, comparison, AI assistant | Derived/read-only; no canonical writes |
| Presentation | Existing website; future React shell | All read APIs/adapters | UI cannot approve evidence or rights |

## 3. Shared reference types

### 3.1 Model reference

```json
{ "domain": "robot", "modelId": "spot" }
```

- `domain` is exactly `robot` or `cnc`.
- `modelId` must resolve to exactly one `records[].id` in the matching canonical catalog.
- Unknown, duplicate, demo, or sample IDs fail closed.
- A model reference does not imply that every configuration or specification is verified.

### 3.2 Source and evidence references

- `sourceId` resolves only against the shared Source Registry.
- `documentId` resolves only against the Evidence Document Registry.
- `evidencePackageId` resolves only against the existing evidence-package records.
- A URL, filename, hash, or model reference alone does not establish verification or reuse rights.
- Preserve source version/date, document hash, page/section locator, extraction method, reviewer, review timestamp, decision basis, and applicable rights state where present.
- Never copy a source/document record into a module-local registry as a second authority.

### 3.3 Component reference

A component may have its own stable `componentId`, but its robot/CNC applicability must use one or more canonical `modelRef` references. Manufacturer part numbers are aliases, not proof of identity or compatibility.

A technical component claim must retain its source/evidence references, original value, unit, qualifier, configuration applicability, and verification state. Compatibility cannot be inferred from a text match.

### 3.4 Verification and rights are separate

Technical verification states and media rights decisions are distinct dimensions. A verified specification does not grant image/video rights; a rights-approved image does not verify a technical specification. Neither a passing software test nor an AI answer may upgrade either state.

## 4. Module-specific adapter boundaries

| Module | Allowed initial integration | Blockers before production |
|---|---|---|
| Robotics KB | Read canonical robot records; add only evidence-backed supplementary knowledge through review | ZIP's six `primer-*` records are sample fixtures, not canonical models |
| CNC + Media | Read `data/cnc.json`; pass media candidates to discovery/review and Rights Engine | ZIP CNC sample catalog must not replace canonical CNC records; no media display without asset-bound rights |
| Components | Read-only component candidates linked by canonical `modelRef` and `sourceId` | Archived component data is sample/demo; placeholder sources and compatibility IDs are rejected |
| Intelligence | Read-only adapters over robot/CNC catalogs, source registry and evidence | Archived builder expects non-canonical `data/robots/models` and `data/cnc/models`; do not generate a second source of truth |
| Accounts | Integrate only through explicit session, role and audit contracts | Canonical integration ZIP has not proven deployed D1/Pages behaviour; secrets/mail/provider setup remains separate |
| Marketplace | Read listings as commercial records; link seller and target model IDs | Archived listings are fixtures; local form/state is not durable marketplace storage |
| Monetization | Validate lead/affiliate/sponsored metadata and link it to Accounts/Marketplace | No payment processing, paid API, or real transaction claims |
| Infrastructure | Reuse migration/backup/monitoring checks after paths are made repository-relative | Current infrastructure test has a hard-coded external workspace path; repair before relying on it |
| React frontend | Consume versioned read APIs/adapters and render source/verification/rights state | Gemini-generated React source archive has not been independently verified as available |

## 5. Required adapter behaviour

Every adapter must:

1. Declare the contract version and canonical inputs it reads.
2. Validate all referenced IDs against canonical registries.
3. Preserve unknown, conflicting, outdated, rejected, and unverified states.
4. Return explicit `blocked` or `review_required` outcomes instead of silently skipping missing inputs.
5. Be read-only unless a separately reviewed write contract is approved.
6. Be deterministic for the same input snapshot.
7. Avoid network access in pure validators.
8. Emit structured issues with stable codes and JSON paths.
9. Never infer rights, verification, model identity, configuration applicability, or seller legitimacy.
10. Include negative tests for unknown IDs, sample records, empty inputs, malformed records, conflicts, and immutability.

## 6. Readiness states

- `implemented`: source code exists.
- `integrated`: adapter is connected to the canonical owner.
- `tested`: unit, negative, integration, and regression tests pass on the target branch.
- `production_ready`: security, operations, data governance, accessibility, and deployment gates pass.

A module may be `implemented` while remaining `not_integrated`, `review_required`, or `blocked`. CI success for a validator does not automatically mean the module is production-ready.

## 7. Integration gates

1. **Contract gate:** canonical paths, IDs, source references and ownership are explicit.
2. **Read-only adapter gate:** module consumes canonical data without copying it.
3. **Validation gate:** unknown references and sample data fail closed.
4. **Evidence/Rights gate:** claims and media are independently bound to their evidence/rights decisions.
5. **Workflow gate:** jobs are idempotent, retry-bounded and recoverable.
6. **Identity/commercial gate:** Accounts, Marketplace and Monetization pass security and persistence tests.
7. **Presentation gate:** React uses the same contracts; no frontend-owned canonical business logic.
8. **Regression gate:** full existing Roboscopia test suite and module integration matrix pass.
9. **Deployment gate:** separate explicit approval only.

## 8. Current known blockers from archived modules

- The archived Robotics KB contains six `primer-*` sample models.
- The archived Components package contains 11 sample component records and placeholder source URLs.
- The archived Intelligence package contains demo catalog/application records and assumes model-directory paths not used by the canonical repository.
- The archived CNC/media package has its own sample-oriented data layout; canonical CNC records remain in `data/cnc.json`.
- The archived Marketplace package includes static listing/seller JSON and a client-side UI; that is not proof of durable listing persistence.
- The archived Monetization package includes lead and affiliate/sponsored scaffolding; that is not proof of payment or invoicing capability.
- Accounts canonical integration is a code-level adapter and test package; deployed D1/Pages integration remains unproven.
- Infrastructure validation includes an environment-specific absolute path and must be made repository-relative before its full test can be trusted.

These are blockers to integration, not reasons to discard the modules. Preserve useful validators, UI, schemas and adapters while replacing sample data and wiring them to canonical owners.

## 9. Non-goals and safety constraints

This contract does not authorize:
- changing `main`, production data, DNS, Cloudflare configuration, or deployment;
- creating or activating R2, D1, external databases, paid APIs, or payment providers;
- bulk-importing sample catalogs;
- changing technical verification or rights decisions;
- enabling automatic publication;
- treating the Gemini prototype as an authoritative React source tree.

All implementation and CI work in this phase stays on `staging/icm-parol6-pilot`.
