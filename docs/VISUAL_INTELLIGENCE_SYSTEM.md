# Roboscopia Visual Intelligence System

**Status:** canonical taxonomy and output-channel contracts are defined on staging. This is a design/data contract, not a claim that all generators or frontend renderers are implemented.

## Architecture: 18 presentation types + 5 content channels

Roboscopia separates *how technical information is explained* from *the media/content form in which it is delivered*.

### 18 canonical presentation types

The canonical taxonomy is stored in `data/visual-presentation-types.json`. It groups all 31 lower-level formats in `data/visual-presentation-registry.json` into exactly 18 types:

1. Technical specification dashboard
2. Product and configuration comparison
3. Capability profile
4. Performance and reliability analysis
5. Precision, tolerance and surface quality
6. Mechanical assembly and internal structure
7. Kinematic structure
8. Workspace and reach
9. System architecture
10. Connectivity and signal flow
11. Process workflow
12. Safety and control logic
13. CNC machine layout
14. Industry applications
15. Lifecycle and maintenance
16. Media storyboard
17. Interactive digital twin
18. Resource-flow analysis

The 31 registered formats remain available as subformats; the canonical taxonomy maps every registered format exactly once.

### Five independent content channels

- **Text:** technical descriptions, summaries, structured facts and explanations.
- **Images:** rights-cleared photographs, drawings, diagrams and galleries.
- **Video:** demonstrations, operating sequences and tutorials.
- **PDF:** original manuals, datasheets, catalogs, certificates and generated reports.
- **Infographics:** generated visual summaries based on sourced data.

An object can use multiple presentation types and multiple content channels at the same time. For example, a CNC machine profile can combine a specification dashboard, axis layout, tool-magazine map, text explanation, licensed photographs, an authorized demonstration video, source PDFs and a generated infographic.

## Automatic selection and generation

The target pipeline is:

1. Identify the object: robot, CNC machine, component, tooling, accessory or system.
2. Classify its parts, configuration, available data and source assets.
3. Validate evidence, units, configuration applicability and verification status.
4. Evaluate rights separately for retrieval, storage, display, transformation, redistribution and commercial use.
5. Select all presentation types whose data requirements are met and which add distinct value.
6. Select permitted content channels and invoke the appropriate generators/renderers.
7. Store provenance, source references, evidence state, configuration, units, rights decisions and output hashes with each generated artifact.

The selector must not invent missing specifications, measurements, geometry, images or videos. Unverified and conflicting claims remain visibly labelled. If data is insufficient, the system provides a narrower truthful output or reports what is missing.

## Rights and evidence safeguards

- A permission to process text does not automatically grant automated download, public display, derivative, redistribution or commercial rights.
- Third-party image, video, CAD and PDF assets must pass the Universal Acquisition Rights Gate for the exact intended operation.
- Generated infographics and diagrams must use source-linked data; embedded third-party assets require their own clearance.
- Original reconstructions must be labelled explanatory, not represented as official manufacturer drawings.
- Ambiguous evidence, configuration mismatch and unclear rights trigger human review.

## Implementation status

The taxonomy, mapping and selection contract are being added first. The existing visual registry describes format contracts, not shipped renderers. The automatic selector, production renderers and end-to-end text/image/video/PDF/infographic pipelines remain separate implementation work and must be tested before being described as operational.

## Renderer strategy

Prefer generated SVG, HTML and CSS for diagrams, dashboards, timelines and charts. Use WebGL/glTF only when 3D interaction materially adds value, with an accessible static fallback. All outputs must be responsive, accessible and traceable to the same canonical Knowledge Base data.

## First dependency-free diagram renderer

```text
adapters/technical-diagram-svg.mjs
tests/technical-diagram-svg.test.mjs
```

A first reusable SVG renderer is now implemented on the staging branch. It accepts an explicit node/edge graph, preserves supplied labels and status values, escapes XML text, rejects malformed references and duplicate IDs, and enforces graph-size limits. It does not infer relationships or missing technical data. It is an adapter-level capability; it is not yet wired into a public Knowledge Base page or an automatic diagram-selection pipeline. The existing ECharts chart remains the first page-integrated visual component.
