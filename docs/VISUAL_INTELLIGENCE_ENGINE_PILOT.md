# Visual Intelligence Engine pilot

This pilot composes the canonical 18 presentation-type contract and the 33 lower-level format registry with a shared selector and dependency-free report/diagram renderers plus the pinned local ECharts runtime.

- \`loadRoboscopiaVisualIntelligenceEngine()\` loads the canonical presentation registry and composes the shared engine with built-in renderers.
- One canonical record feeds presentation selection and renderer calls.
- Every selection retains object/configuration identity, source references, claim verification states, units, data snapshot hash and rights decision references.
- Five independent channels are represented: text, images, video, PDF and infographics.
- External image/video/PDF assets require SHA-256, source identity, a rights decision reference and explicit \`PUBLIC_DISPLAY: true\`.
- Missing data and missing rights produce explicit non-eligible states.
- Renderer execution returns an artifact envelope; it does not publish or mutate catalog data.

The initial built-in renderer set covers technical specifications, system architecture, connectivity/signal flow and process workflow. Other types remain contract-only until their data-specific renderers are implemented and tested.

Deferred: remaining chart-family page integrations, 3D/digital twin, video codec probing/transcoding/thumbnails, storage/playback integration and frontend integration of all 18 types.

ECharts is vendored locally with upstream licensing and a pinned SHA-256; there is no CDN dependency. PDF/SVG generation uses Node standard libraries. No paid service, Worker binding, Cloudflare configuration or production deployment is introduced.
