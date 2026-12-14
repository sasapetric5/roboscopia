# CNC Workspace Viewer — spindle and motion pilot

## Included views

- Interactive proportional X/Y/Z travel envelope from explicit numeric claims in one unit.
- Independent spindle speed, power and torque tiles. Unlike quantities are never plotted on a shared scale.
- A user-started illustrative axis-motion preview with play/pause, reset and a progress slider.
- Source ID, qualifier and verification state remain visible; current catalog claims remain unverified.

## Evidence handling

- Workspace and motion views require three positive finite numeric X/Y/Z travel claims in the same explicit unit.
- Spindle values are displayed verbatim. Numeric ranges and dual ratings remain strings; no range parsing, conversion, interpolation or inferred ratings are performed.
- Every displayed spindle metric retains its unit, source ID and verification status.
- Missing, malformed, unitless, non-positive or non-finite values are omitted.
- No catalog records or claims are changed by rendering.

## Motion-preview boundary

The preview walks the normalized travel limits one axis at a time. It is a presentation-only illustration, not a CNC controller, machine command, G-code interpreter, toolpath, kinematic simulation, machine-specific geometry or collision check. It does not connect to a machine or send commands. Playback is user initiated and respects the browser reduced-motion preference; manual slider inspection remains available.

## Existing workspace limitations

The 3D envelope remains a proportional wireframe, not manufacturer CAD, an enclosure, fixture model or verified physical workspace. Machines without explicit separate X/Y/Z travel claims are excluded rather than inferred from machining volume, axis count or other specifications. Five-axis machines remain excluded until their relevant axis travel claims are registered explicitly.

## Validation

Node tests cover explicit-axis eligibility, unit consistency, provenance retention, spindle value display without parsing, malformed-claim omission, bounded motion progress and the illustrative-only safety boundary. The page uses native browser APIs and adds no runtime dependency.
