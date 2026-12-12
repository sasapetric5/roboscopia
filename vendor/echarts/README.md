# Apache ECharts vendored component

- Upstream: https://github.com/apache/echarts
- Pinned release: 6.1.0
- Upstream commit: c5a48f5 (release tag)
- License: Apache-2.0
- Files: `echarts.min.js`, `LICENSE`, `NOTICE`
- Source: upstream `dist/echarts.min.js` distribution build.

## Roboscopia integration boundary

This is a locally vendored, optional chart renderer. It is not yet wired into public pages and does not itself create any Roboscopia chart UI. Load it only on pages that need charts; do not add it to the global site shell. Chart data must come from canonical Roboscopia records and preserve units, configuration IDs, source references and verification states. Unverified or missing values must never be fabricated to fill a chart.

Before a renderer is exposed publicly, add an adapter and tests for:
- empty and missing data;
- mixed units and explicit conversion;
- configuration mismatch;
- source and verification labels;
- mobile layout and accessible textual fallback;
- disposal/resize lifecycle and reduced-motion preferences.

The upstream license and notice are preserved alongside the distribution. Review transitive/bundled third-party notices before any future replacement or rebuild.

## Current staging use

ECharts is now lazy-loaded by `robot-profile.html` only when the profile contains eligible finite numeric specifications. The adapter `adapters/robot-specification-chart.mjs` groups values by exact unit and configuration identity and carries source/verification metadata. The chart remains supplementary to the accessible specification table/cards; no chart is rendered when eligible numeric data is absent.

This integration is on the staging branch and is not a production deployment. It does not imply that every chart family in the visual taxonomy is implemented.
