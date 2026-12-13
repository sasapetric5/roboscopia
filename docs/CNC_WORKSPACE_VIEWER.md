# CNC Workspace Viewer

## Scope

The CNC Workspace Explorer renders an interactive, orbitable 3D wireframe envelope from explicit X-, Y- and Z-axis travel claims in `data/cnc.json`. It uses the browser's native canvas API to project a normalized 3D wireframe; it adds no third-party runtime dependency.

## Evidence and safety rules

- A machine is included only when all three axis-travel values are finite positive numbers and share the same explicit unit.
- Missing axes are not inferred; unlike units and configuration scopes are not combined.
- Each axis retains its source ID, verification state and qualifier.
- Current catalog claims remain source-linked but unverified; the visualization does not upgrade their verification status.
- The geometry is only a proportional travel envelope, not a machine enclosure, official CAD model, kinematic simulation, collision check or machining guarantee.
- The SVG generator remains available as an accessible fallback.

## Controls

- Drag / touch-drag: orbit the view.
- Mouse wheel or zoom slider: zoom.
- Machine selector: switch between eligible catalog records.
- Reset view: restore the initial camera.

## Deliberate limitations

This release does not import STEP/IGES/GLB files, model machine castings or fixtures, infer workholding, or provide collision detection. Those capabilities require separate geometry inputs and validation. Export is intentionally not offered until asset-level rights and model provenance can be enforced.
