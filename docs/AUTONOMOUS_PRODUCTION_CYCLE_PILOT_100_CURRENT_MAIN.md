# Autonomous Production Cycle — Pilot 100 (current-main integration)

**Status:** isolated integration branch created from current `main` on 2026-12-15.  
**Purpose:** prove deterministic, offline evaluation of a fixed batch of 100 candidate records.  
**Safety boundary:** this pilot does not authorize live crawling, remote downloads, catalog mutation, publication, Cloudflare changes, or deployment.

## Scope

This integration brings forward only the still-missing Pilot 100 modules from historical draft PR #7:

- deterministic candidate manifest and cross-source deduplication (URL, DOI, document ID, SHA-256);
- read-only evaluator composing current publication-readiness, publication-gate and evidence-rights engines;
- non-destructive contradiction register preserving values and locators without choosing a winning claim;
- acquisition-to-extraction provenance binding;
- resumable, hash-chained audit runtime with deterministic event identity and private audit-path guard;
- source-rights review queue and universal, operation-scoped acquisition preflight/postflight gate.

## Current-main reuse

Reuses the versions already on `main` of `autonomous-publication-gate-adapter.mjs`, `publication-readiness-engine.mjs`, `evidence-package-rights-adapter.mjs`, `publication-audit-store.mjs`, `rights-decision-engine.mjs`, and `media-operation-scope-engine.mjs`. Only four pilot lifecycle event types are added to the existing audit-store allowlist.

Historical CNC, ECharts, SVG, PDF, video, and visual-renderer commits are intentionally excluded because newer implementations are already merged.

## Test contract

The Node suite covers a synthetic 100-candidate batch, stable checksums and deduplication, rights/evidence fail-closed cases, contradiction scoping, acquisition/extraction binding, audit-chain replay, interrupted-run recovery, and private-path/symlink checks.

A green CI result proves only this bounded offline integration. It does not prove that 100 real sources were discovered, 100 documents lawfully acquired, claims factually verified, or any candidate publishable.

## Rights and publication policy

- `PROCESS`, `DOWNLOAD`, `PUBLIC_DISPLAY`, and other operations remain independent permissions.
- URL visibility, robots.txt, metadata licences, and provider labels do not themselves grant rights.
- Missing or mismatched evidence/rights remains quarantined or needs verification.
- No candidate is automatically approved, published, or written to the catalog.
- Human review remains limited to rights-cleared quarantine exceptions, not a blanket prerequisite for routine claims.

## Operational constraints

The file-backed audit log is single-writer and must remain outside the public Pages output root. Hash-chain integrity and filesystem path checks do not provide distributed locking, malware scanning, or factual validation. This is a local/offline pilot; no production service or Cloudflare resource is provisioned.
