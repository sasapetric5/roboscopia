# Sculta Capability Mapping and Permissive Alternatives

**Review date:** 2026-12-13  
**Target branch:** `staging/autonomous-production-cycle-pilot-100`  
**Scope:** independent implementation planning only. No third-party source, binary, WASM, package, or model weights imported.

## Decision

Use Sculta as a behavioral and capability reference only. Implement Roboscopia-owned adapters around independently selected permissive components. Do not copy Sculta source or link/bundle its GPL-3.0-or-later engine into the public application without a separate legal review.

This is a technical screening, not legal advice. Every dependency release, transitive dependency, generated asset, font, test fixture and model/file format artifact must receive its own license and provenance review before distribution.

## Capability-to-alternative matrix

| Sculta capability | Candidate | License signal from upstream repository | Fit and limitation | Decision |
|---|---|---|---|---|
| Parametric 2D/3D model authoring in JavaScript | [JSCAD](https://github.com/jscad/OpenJSCAD.org) | GitHub repository metadata: MIT; README says modular browser and Node.js packages | Best frontend-aligned candidate for procedural educational parts and parameterized illustrations. Not a full exact B-rep mechanical CAD kernel or a substitute for all Sculta CAD operations. | First candidate for a small isolated browser prototype; pin package versions and audit package-level licenses. |
| Robust solid-like mesh Boolean operations and manifold output | [Manifold](https://github.com/elalish/manifold) | GitHub repository metadata: Apache-2.0 | JS/TS/WASM package exists. Useful for mesh booleans and watertight mesh generation; input must satisfy manifold assumptions and this is not STEP B-rep import. | Candidate for later geometry validation/mesh operations; benchmark on fixtures before adoption. |
| STEP file reading and AP242 writing | [step-io](https://github.com/elgar328/step-io) | GitHub repository metadata: Apache-2.0; upstream README offers MIT or Apache-2.0 | Rust library with a WASM viewer example. Upstream labels it experimental and warns of breaking API changes. Entity coverage is curated, not universal; schema-derived ISO artifacts have separate terms. | Research/fixture-only candidate; do not make production dependency until entity coverage, WASM support, parser security and maturity are proven. |
| Pure-Rust B-rep kernel | [ogeom-rs](https://github.com/gilbertorconde/ogeom-rs) | GitHub repository metadata currently reports LGPL-2.1 | Despite some secondary search descriptions claiming MIT/Apache-2.0, the authoritative GitHub repository metadata reports LGPL-2.1. | Exclude from the permissive shortlist pending a license clarification from upstream and legal review. |
| 3D rendering / viewing | Existing Roboscopia SVG renderers; consider Three.js separately if an interactive 3D viewer is justified | Three.js is MIT (must verify exact pinned release and dependency notices before use) | Existing site is vanilla HTML/CSS/JS; use a small isolated viewer module rather than migrating the frontend framework. | Reuse current SVG renderers first; evaluate Three.js only for a concrete interactive 3D requirement. |

## Capability boundaries

1. JSCAD is a procedural geometry authoring option; it does not by itself satisfy exact STEP AP203/AP214/AP242 exchange, full NURBS, assembly semantics, PMI, or ISO fit analysis.
2. Manifold is a mesh geometry engine. A manifold mesh Boolean result is not proof that an imported CAD B-rep is dimensionally or manufacturing-correct.
3. step-io is promising for STEP exchange, but its own README calls the project experimental. The curated entity coverage must be tested against a representative, rights-cleared corpus before relying on it.
4. No candidate may invent missing dimensions, tolerances, axes, materials, joints, source provenance or configuration identity.
5. Generated educational geometry must be labeled as a Roboscopia explanatory reconstruction, never as official manufacturer CAD or measured geometry unless independently evidenced.
6. CAD/STEP inputs remain subject to the existing operation-scoped Rights Engine before retrieval, processing, storage, transformation, export or publication.
7. DFM checks are advisory diagnostics only, not certified engineering, safety or manufacturing approval.

## Proposed Roboscopia-owned architecture

```text
Existing catalog / evidence / rights registries
  -> explicit, rights-cleared input + configuration scope
  -> Roboscopia geometry specification (versioned JSON schema)
  -> isolated geometry adapter (JSCAD / Manifold / STEP reader)
  -> quarantined output (GLB / SVG / PNG / STEP where supported)
  -> deterministic validation (schema, bounds, units, topology, hashes)
  -> provenance + renderer version + dependency/license manifest
  -> review and publication-readiness gates
```

External libraries must remain replaceable behind narrow adapters. No library is allowed to decide evidence verification, rights approval, catalog publication or manufacturer authenticity.

## First pilot: no third-party code imported

Create a small synthetic fixture set owned by Roboscopia:
- parametric mounting bracket with explicit dimensions and units;
- two-part assembly with explicit placements and joint metadata;
- simple CNC workpiece with X/Y/Z envelope supplied by the fixture;
- deliberately invalid/non-manifold mesh;
- malformed and oversized geometry input.

Compare candidate outputs against explicit expected properties: bounds, volume within declared tolerance, topology/manifold state, deterministic hashes where stable, error handling, runtime and memory. Never compare against an unlicensed Sculta asset or imply numerical parity beyond the measured fixture.

## Acceptance gates before any dependency adoption

- Exact upstream commit and package version pinned.
- Root and transitive licenses, notices, fonts, fixtures and generated assets recorded.
- No GPL/AGPL dependency or incompatible asset enters the distributable application.
- Browser/mobile payload, memory, CPU and startup costs measured.
- Parser/geometry input limits, timeouts and resource caps enforced.
- Source/configuration identity, units, qualifiers and provenance preserved.
- Negative tests reject malformed, non-finite, unitless, out-of-scope and topology-invalid inputs.
- Focused tests and full Roboscopia CI pass.
- Rollback path documented; no production credentials or external network access in geometry workers.

## Explicit non-actions

This assessment did not clone or vendor any candidate, install packages, run external binaries, download models, alter the catalog, change `main`, merge PR #7, or deploy production.
