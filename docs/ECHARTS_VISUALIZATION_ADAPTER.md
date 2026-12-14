# ECharts visualization adapter

This adapter defines the Roboscopia boundary for Apache ECharts without introducing a CDN dependency or silently loading a third-party script at runtime.

## Current integration stage

- Apache ECharts 6.1.0 is the reviewed upstream target; upstream declares Apache-2.0.
- The adapter accepts an explicitly supplied ECharts instance. It does not download code, access a CDN, or alter the static Pages build.
- Until a locally vendored, license-attributed distribution is added, the adapter renders a safe accessible data-table fallback.
- The production bundle is intentionally not claimed as delivered in this stage.

## Supported chart contracts

- Bar: finite numeric values, one explicit unit, one configuration, and source + verification status on every row.
- Line: explicitly supplied ordered points; no line is inferred from arbitrary unordered specifications.
- Scatter: finite X/Y pairs with separate explicit axis units and provenance on every point.
- Pie: only an explicitly documented `parts_of_same_whole` relationship; unrelated specifications are rejected.

All chart rows must retain source IDs and verification states. `source_linked_unverified` remains unverified. Configurations and units are not merged or silently converted.

## Rendering and accessibility

The ECharts instance is initialized with the SVG renderer. If no instance is supplied, a semantic HTML table is rendered instead. This is an intentional offline-safe fallback, not a claim that ECharts itself has already been bundled into the website.

## License and attribution

Apache ECharts is a third-party project maintained by the Apache Software Foundation and is licensed under Apache License 2.0. The adapter code in this repository is original integration code; no ECharts source or compiled distribution is copied in this change.

Upstream:
- https://github.com/apache/echarts
- https://echarts.apache.org/en/handbook/en/basics/import/

Before vendoring a distribution, include the exact upstream LICENSE and NOTICE files, pinned version, upstream URL, SHA-256, and a reproducible build/import record.
