# Visual Intelligence Engine pilot

This pilot composes the canonical 18 presentation-type contract and the 31 lower-level format registry with a shared selector and dependency-free renderers.

- \`loadRoboscopiaVisualIntelligenceEngine()\` loads the canonical presentation registry and composes the shared engine with built-in renderers.
- One canonical record feeds presentation selection and renderer calls.
- Every selection retains object/configuration identity, source references, claim verification states, units, data snapshot hash and rights decision references.
- Five independent channels are represented: text, images, video, PDF and infographics.
- External image/video/PDF assets require SHA-256, source identity, a rights decision reference and explicit \`PUBLIC_DISPLAY: true\`.
- Missing data and missing rights produce explicit non-eligible states.
- Renderer execution returns an artifact envelope; it does not publish or mutate catalog data.

The initial built-in renderer set covers technical specifications, system architecture, connectivity/signal flow and process workflow. Other types remain contract-only until their data-specific renderers are implemented and tested.

Deferred: ECharts integration and the remaining chart families, CNC axis/spindle/workspace page integration, 3D/digital twin, video processing, PDF report generation and frontend integration of all 18 types.

No new runtime dependency, paid service, Worker binding, Cloudflare configuration or production deployment is introduced.
