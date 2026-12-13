# Exploded Assembly Studio

## Purpose

This release adds an interactive exploded-view renderer for explicitly described mechanical components. It is a reusable presentation component, not a CAD importer or automatic machine reverse-engineering system.

## Geometry contract

Each assembly declares an ID, title, unit, explicit geometry basis and 1–24 uniquely identified components. Each component has a supported primitive shape, finite positive dimensions, finite position and explode-offset vectors, source references and a verification state.

Two geometry bases are accepted:
- illustrative_template: every component has no source references and the exact state illustrative_only; the UI labels the drawing conceptual and uses relative units.
- source_documented: every component has at least one explicit source reference and a non-empty verification state. The renderer preserves the state and never upgrades it.

## Safety and rights

- No manufacturer CAD, STEP, IGES, GLB or third-party geometry is bundled.
- The example is a generic educational linear-axis arrangement with arbitrary relative units, not a specific CNC machine or validated assembly.
- A source reference is provenance metadata, not proof that a file can be downloaded, modified, displayed or redistributed. The operation-specific Rights Engine gate remains mandatory for external assets.
- The renderer does not infer missing components, dimensions, fasteners, fits, tolerances or kinematic relationships.
- SVG labels are escaped; component counts and numeric bounds are enforced.

## Controls and limitations

- Explode-distance slider separates components along their declared offsets.
- Reset restores the default exploded state.
- This release supports simple box primitives only. It does not provide STEP/IGES parsing, mesh loading, collision checking, manufacturing validation or CAD export.
