# Roboscopia Visual Intelligence System

**Status:** visual format registry added on staging. This defines supported presentation contracts; it does not claim that every renderer is already implemented in the frontend.

## Why more than infographics

A robotics and CNC knowledge platform needs several distinct forms of visual explanation. A single static infographic cannot responsibly represent a machine's specifications, kinematics, internal structure, control architecture, performance envelope and lifecycle.

The canonical registry is `data/visual-presentation-registry.json`. It groups formats into six families:

1. Technical data: specification dashboards, capability/radar profiles, comparison matrices, performance curves and tolerance plots.
2. Mechanical engineering: exploded views, cutaways, workspace envelopes and kinematic chains.
3. System architecture: block diagrams, signal/data flows, process workflows and safety-zone layouts.
4. CNC/manufacturing: machine-axis maps, tool/spindle maps, machining sequences and surface-finish references.
5. Applications/lifecycle: industry application maps and maintenance/lifecycle timelines.
6. Media/3D: rights-cleared storyboards and interactive digital twins.

## Rendering strategy

- Prefer generated SVG, HTML and CSS for diagrams, dashboards, timelines and charts. This avoids unnecessary image licensing and supports crisp zoom on mobile.
- Use WebGL/glTF only when 3D interaction materially adds value; provide a static accessible fallback.
- Use manufacturer CAD, drawings, photographs and videos only when the exact asset has cleared the Universal Acquisition Rights Gate for the specific operation (download, storage, display, derivative, redistribution or commercial use).
- Label an original reconstruction as an explanatory illustration, never as an official manufacturer drawing.
- Use the same canonical structured data and source references as the Knowledge Base and Competitive Comparison; do not create a second, independently maintained specification dataset.

## Evidence integrity

Every visual carries machine-readable provenance: product and configuration identity, data snapshot hash, source references, claim verification states, units, assumptions, renderer version and rights-decision references.

Unverified claims remain visibly unverified. Conflicting values remain separate with their source and configuration context. No graph may silently normalize incompatible units or merge measurements from different generations/configurations. Missing configuration identity blocks claims that depend on model generation or hardware/software variant.

## Rollout order

1. Responsive specification dashboard and comparison matrix.
2. Workspace/axis maps and kinematic diagrams using configuration-bound values.
3. System block diagrams and workflow/process diagrams.
4. Performance curves and tolerance plots after data quality and units checks.
5. CNC machine-axis, spindle/tool and machining-sequence diagrams.
6. Rights-cleared media storyboards and 3D/digital-twin viewers.

Each renderer needs schema validation, unit validation, provenance tests, mobile/accessibility checks and visual regression tests. The registry is a design/data contract, not evidence that these renderers have shipped.
