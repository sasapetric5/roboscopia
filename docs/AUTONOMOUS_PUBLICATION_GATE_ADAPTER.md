# Autonomous publication gate adapter

This adapter connects the existing Source Verification, Evidence Matching and
Rights Decision outputs to three of the ten publication gates.

- Facts pass only when every candidate claim has a prior `supported` source
  verification decision, a verified source registry entry, and exactly one
  matching evidence candidate with exact model/source identity, value match,
  document SHA-256, quote and locator.
- Provenance passes only when every claim points to a verified source and an
  HTTPS source URL.
- Media rights pass only when every individual asset has an exact-document,
  exact-asset, exact-SHA-256 `PUBLIC_DISPLAY` decision with status
  `APPROVED`. Restricted or missing rights are not treated as approval.
- Content, SEO, internal links, external sources, security, duplicates and
  freshness remain the responsibility of their independent evaluators. Missing
  reports remain pending.

A numeric match by itself is never promoted to verified. This adapter reuses
previously supported claim decisions; it does not invent an automatic claim
approval process. New claims without supported evidence remain in verification.
No catalog or media files are mutated.
