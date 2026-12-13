# CNC capability visualizations

## Scope

This unit adds two dependency-free SVG adapters:

- **Axis travel profile:** displays explicitly registered X/Y/Z travel claims by machine and configuration.
- **Spindle capability profile:** displays spindle speed, power and torque as independent metrics, preserving original values, units, source IDs, verification state and qualifiers.

The adapters do not calculate missing values, convert units, infer machine configurations, combine claims across machines, or treat a source link as verification. Axis bar lengths are normalized only within the same unit. Spindle metrics have no shared scale because they represent unlike quantities.

## Data and publication boundary

The adapters accept the canonical CNC catalog shape but are not wired to a public page in this change. Current manufacturer source records have not completed claim-level review and rights assessment. Their current claims remain `source_linked_unverified`, and the catalog records remain candidates with `published: false`.

Public-page integration must wait until the relevant source and display policy checks are complete. These adapters are presentation code only; they do not authorize reuse of manufacturer media or grant public-display, download, redistribution or commercial rights.

## Validation

Run the focused tests:

```sh
node --test tests/cnc-axis-travel-svg.test.mjs tests/cnc-spindle-profile-svg.test.mjs
```

Tests cover provenance, units, configuration separation, missing/invalid values, XML escaping and bounded catalog size.
