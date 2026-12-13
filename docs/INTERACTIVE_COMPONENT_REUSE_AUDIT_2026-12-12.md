# Interactive component reuse audit — 2026-12-12

**Repository:** `sasapetric5/roboscopia`  
**Reviewed ref:** `staging/autonomous-production-cycle-pilot-100`  
**Review baseline:** `7815a44cfff2431b81725afce710151e5cc7e6a0` (visual taxonomy)  
**Policy:** reuse-first, static-site compatible, no new backend, no unapproved paid service, no production changes.

## 1. Repository reality and compatibility

The current website is a static HTML/CSS/JavaScript site. The inspected root contains no `package.json`, Vite/React build configuration or frontend bundler. Existing local media support includes PhotoSwipe under `vendor/photoswipe/`; existing parser and evidence workflows are separate Node/Python/Java tools.

This changes what can be adopted safely:
- Plain browser libraries with a self-hosted distribution can be integrated incrementally.
- React-only packages cannot be dropped into the current pages without a deliberate frontend migration.
- Large libraries should be lazy-loaded on pages that actually need them, never added to every page by default.
- All generated views must consume canonical records and preserve configuration, source, verification and rights metadata.

## 2. Components checked and decisions

| Component/repository | Licence / fit | Decision |
|---|---|---|
| [Apache ECharts](https://github.com/apache/echarts) 6.1.0 | Apache-2.0; browser charting, SVG/Canvas, rich interactive charts; standalone distribution available | **Vendored on staging.** Use for charts after a data-bound adapter and tests exist. |
| [Mermaid](https://github.com/mermaid-js/mermaid) 12.4.1 | MIT; text-defined flowcharts, state diagrams, sequence diagrams and more | **Candidate, not yet vendored.** Need a pinned distributable and strict input sanitization; treat all generated diagram source as untrusted. |
| [Vega-Lite](https://github.com/vega/vega-lite) | BSD-3-Clause; declarative interactive charts | **Do not add alongside ECharts now.** Overlapping chart domain; reconsider only if declarative specification/grammar is a measured requirement. |
| [React Flow / xyflow](https://github.com/xyflow/xyflow) | MIT; interactive node editors and graphs | **Not compatible with current static pages as a drop-in.** Requires React build/runtime; revisit only if Roboscopia commits to a frontend framework. Keep upstream attribution unless separately decided. |
| [Three.js](https://github.com/mrdoob/three.js) | MIT; browser 3D/WebGL | **Candidate for a separate lazy-loaded digital-twin viewer.** Do not load it globally; require licensed or original geometry, mobile/performance tests and a static fallback. |
| [PlayCanvas model-viewer](https://github.com/playcanvas/model-viewer) | MIT; glTF/3D model viewing | **Evaluate as a smaller purpose-built alternative** before adopting Three.js directly; check current maintenance, browser support and bundle size. |
| [PhotoSwipe](https://github.com/dimsemenov/PhotoSwipe) | Existing vendored gallery | **Already present.** Keep; do not add another lightbox. |
| [OpenDataLoader PDF](https://github.com/opendataloader-project/opendataloader-pdf) | Apache-2.0 | **Already integrated in parser workflow.** No duplicate parser. |
| [Docling](https://github.com/docling-project/docling) | MIT | **Already integrated.** Improve real-document benchmark corpus rather than duplicate. |
| [Keepstack](https://github.com/exekyute/keepstack) | Candidate DAM | **Do not deploy as a second DAM.** Its SHA-256, rights metadata, collections and audit patterns overlap Roboscopia's existing media/evidence registries. Borrow metadata ideas only after exact licence and maturity review. |

## 3. What was actually downloaded

Vendored from the Apache ECharts 6.1.0 upstream release distribution:
- `vendor/echarts/echarts.min.js`
- `vendor/echarts/LICENSE`
- `vendor/echarts/NOTICE`
- `vendor/echarts/README.md`

Upstream: https://github.com/apache/echarts  
Release: 6.1.0  
Release commit: `c5a48f5`  
Distribution source: `dist/echarts.min.js`  
Licence and NOTICE are preserved next to the binary distribution.

**Important status:** the library is vendored, not yet connected to public pages. No chart renderer or automatic chart selection is claimed as implemented. The library must be loaded only on pages that need it.

## 4. First useful implementation targets

1. **Specification and comparison charts:** bar/line/radar charts sourced only from canonical model/configuration data; never interpolate missing specifications.
2. **Precision and performance:** curves, tolerance bands and heatmaps only when units, configuration and underlying measured/source-backed values are available.
3. **Technical diagrams:** Mermaid or original SVG for architecture, process, state and decision diagrams; sanitize inputs and expose text alternatives.
4. **Digital twin:** glTF viewer only after geometry rights and configuration identity are verified; clearly label explanatory reconstructions and provide a non-WebGL fallback.
5. **Image galleries:** keep the existing PhotoSwipe implementation; add image/video assets only after operation-specific rights checks.

## 5. Mandatory acceptance tests before public use

- Missing values remain missing; no invented zeroes or interpolated technical facts.
- Mixed units are rejected or converted through an explicit, tested conversion with original values retained.
- Configuration mismatch blocks rendering or clearly separates configurations.
- Every displayed technical value can reveal its source, evidence state and applicable configuration.
- Rights decisions cover the exact operation (retrieve, store, display, transform, redistribute, commercial use); one permission never implies another.
- Charts and diagrams have keyboard-accessible controls, text/table fallback, responsive mobile layout and reduced-motion support.
- External or user-provided diagram markup is sanitized; no HTML/script injection.
- Renderer lifecycle cleans up observers, event handlers and GPU resources.
- Vendor version, source URL, licence, notices, checksum and update policy are recorded.

## 6. Explicit exclusions

Do not introduce a React/Vite migration, new backend, R2 bucket, paid API, new database, separate DAM, duplicate crawler, or new parser service as part of this component reuse pass. Those require separate measured justification and approval.

## 7. Verification boundary

This report records repository inspection and a vendored static library only. A successful GitHub file write does not prove browser rendering, performance, accessibility, security or CI success. The ECharts component is accepted for later integration only after a dedicated renderer adapter, fixture-based tests and browser/mobile validation are completed.

## 3. Follow-up implementation decision — workflow diagrams

The existing dependency-free SVG graph renderer is reused for process workflows rather than vendoring Mermaid immediately. A dedicated adapter, `adapters/process-workflow-svg.mjs`, accepts explicit step records and explicit transitions, and delegates safe SVG generation to `technical-diagram-svg.mjs`.

- No automatic transitions are inferred; an empty transition list produces disconnected steps.
- Each step retains source ID and verification state in its visible label.
- Unknown transition endpoints, malformed steps and graph-size limits are rejected.
- Regression coverage is in `tests/process-workflow-svg.test.mjs`.
- This is a reusable renderer/adapter, not yet a public Knowledge Base workflow UI or an automatic selector.

**Mermaid decision:** keep as an evaluated upstream candidate, not a vendored dependency for now. The native SVG renderer already covers the immediate structured workflow/state-diagram use case without adding a large parser/runtime or introducing diagram-source injection risk. Re-evaluate Mermaid only if sequence-diagram syntax, author-authored diagram text or layout features cannot be met by the native renderer.

**3D decision remains open:** Three.js and PlayCanvas model-viewer are still candidates; no 3D runtime has been vendored. Choose only after comparing real glTF asset support, bundle size, mobile performance, accessibility fallback and licence notices.

## 8. Implementation status update — staging

The earlier "not yet connected to public pages" ECharts note above is historical and superseded by this section.

| Capability | Current implementation | Boundary |
|---|---|---|
| Robot specification chart | ECharts 6.1.0 integrated in `robot-profile.html`; lazy-loaded; exact-unit/configuration grouping; source and verification tooltip; accessible table fallback | Staging implementation; only eligible numeric specs render |
| Technical source lineage map | Dependency-free SVG generator integrated in robot profile | Shows registered manufacturer/model/source links, not technical validation |
| CNC axis travel explorer | SVG adapter integrated in Knowledge Base | Explicit numeric X/Y/Z claims only; source-linked and unverified values remain labelled |
| Process workflow SVG | Adapter reuses the safe bounded SVG graph renderer | Explicit steps and transitions only; no public workflow editor/selector |
| CNC spindle profile | SVG adapter integrated in Knowledge Base; separate metric tiles for speed, power and torque | No common scale across unlike units; numeric claims only; source/verification visible |

New spindle files:
- `adapters/cnc-spindle-profile-svg.mjs`
- `tests/cnc-spindle-profile-svg.test.mjs`

The spindle view intentionally does not treat spindle speed, power and torque as comparable values. It accepts explicit known metric labels, finite numeric values and explicit units, keeps each machine as a separate profile, and escapes untrusted display text.

**Not yet implemented:** automatic selector across the 18 canonical presentation types, general-purpose infographic pipeline, maintenance/lifecycle timeline renderer, 3D digital-twin viewer, media storyboard renderer, and public process-workflow authoring UI.

These statuses describe source implementation only. A successful CI run is still required for each relevant commit; browser/mobile visual QA and rights review remain separate acceptance gates.

### CNC spindle source-format handling

The spindle profile accepts finite numeric values and bounded, non-empty source-provided text values (for example a range or dual rating) when an explicit unit is present. Text values are escaped and displayed verbatim; the renderer does not parse, normalize, convert or infer their meaning. Empty, oversized, object-valued and unitless claims are excluded. This preserves records such as the existing Okuma spindle range and dual motor rating without treating them as verified numeric values.
