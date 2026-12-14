# ECharts visualization adapter

Roboscopia uses Apache ECharts as a locally served visualization runtime. The browser does not fetch ECharts from a third-party CDN.

## Pinned runtime

- Upstream: Apache ECharts 6.1.0
- Source tag: https://github.com/apache/echarts/tree/6.1.0
- Distribution: upstream `dist/echarts.min.js`, copied without local edits
- Runtime SHA-256: `b66b25aeb4df84e33199dc21694014d336d222cbd9deb0e5a7c14bd6aa0d0fd0`
- Main license and attribution: `vendor/echarts/LICENSE`, `vendor/echarts/NOTICE`
- Bundled D3 license: `vendor/echarts/licenses/LICENSE-d3`
- Exact source and digest record: `vendor/echarts/UPSTREAM.md`

The repository test suite verifies the pinned runtime bytes, release version, and license files. Do not replace or minify the distribution without updating the source record, digest, and review.

## Integration

The CNC Workspace page loads `vendor/echarts/echarts.min.js` locally and passes the runtime to `mountEChartsVisualization`. Its live chart uses only the Haas VF-2SS X/Y/Z travel claims when all three values have numeric values, the same unit, one machine configuration, and source + verification metadata. The current catalog status remains `source_linked_unverified`; the chart does not imply independent verification.

If the runtime is unavailable, the adapter renders a semantic HTML data table. The chart panel also displays the configuration ID, source IDs, and verification statuses.

## Supported chart contracts

- Bar: finite numeric values, one explicit unit, one configuration, and source + verification status on every row.
- Line: explicitly supplied ordered points; no line is inferred from arbitrary unordered specifications.
- Scatter: finite X/Y pairs with separate explicit axis units and provenance on every point.
- Pie: only an explicitly documented `parts_of_same_whole` relationship; unrelated specifications are rejected.

All chart rows must retain source IDs and verification states. `source_linked_unverified` remains unverified. Configurations and units are not merged or silently converted.

## Rendering and accessibility

The ECharts instance is initialized with the SVG renderer and ARIA enabled. If no instance is supplied, a semantic HTML table is rendered instead. The CNC chart uses a resize observer and disposes the chart when the page rerenders.

## License and attribution

Apache ECharts is maintained by the Apache Software Foundation and is licensed under Apache License 2.0. The upstream LICENSE, NOTICE, and bundled D3 license are retained alongside the runtime. This change does not add a paid service, CDN dependency, or new backend.
