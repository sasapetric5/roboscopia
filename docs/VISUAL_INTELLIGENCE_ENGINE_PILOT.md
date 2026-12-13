# Visual Intelligence Engine pilot

This pilot composes the canonical 18 presentation-type contract and the 31 lower-level format registry with a shared selector and dependency-free renderers.

- One canonical record feeds presentation selection and renderer calls.
- Every selection retains object/configuration identity, source references, claim verification states, units, data snapshot hash and rights decision references.
- Five independent channels are represented: text, images, video, PDF and infographics.
- External image/video/PDF assets require SHA-256, source identity, a rights decision reference and explicit \`PUBLIC_DISPLAY: true\`.
- Missing data and missing rights produce explicit non-eligible states.
- Renderer execution returns an artifact envelope; it does not publish or mutate catalog data.

Reused renderers include deterministic SVG technical diagrams, process workflow diagrams, robot provenance diagrams and specification grouping. The full CNC workspace, axis and spindle renderers remain a subsequent integration slice.

Deferred: ECharts page integration, remaining chart families, 3D/digital twin, video transcoding, PDF report generation and frontend integration of all 18 types.

No new runtime dependency, paid service, Worker binding, Cloudflare configuration or production deployment is introduced.
