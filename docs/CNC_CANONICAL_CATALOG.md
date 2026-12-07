# Roboscopia canonical CNC machine-tool catalog

Status: canonical data boundary established; initial record is a review candidate, not publication-ready.
Schema: `data/cnc.json` version `1.0.0`.
Shared Source Registry: `data/robots.json#sources`.

## Why this is a curated catalog, not a universal manufacturer database

There is no single manufacturer-issued global catalog that contains all CNC machine tools and their authoritative specifications. Each machine builder publishes its own model pages, brochures, manuals and technical documents. Roboscopia therefore maintains one normalized canonical catalog and links each claim to the exact manufacturer-controlled source that supports it.

Manufacturer product pages and official technical documents are primary sources for manufacturer-declared specifications. They are not independent performance tests, and the presence of a URL does not mean a claim has been reviewed or that media/document reuse is permitted.

## Canonical data contract

- `manufacturers[]`: stable manufacturer identity, website, source references and identity status.
- `records[]`: stable CNC model ID, manufacturer ID, model/family, machine type, category, axes, configuration scope, publication state and source references.
- `specifications[]`: named value, unit, qualifier, shared `sourceId`, and claim-level provenance.
- Shared Source Registry records live in `data/robots.json#sources`; CNC data must not fork or duplicate the source registry.
- Model IDs are Roboscopia identities, not manufacturer part numbers. Do not reuse archive `primer-*` IDs.
- Configuration-specific values must remain attached to the configuration to which the source applies. Do not infer options or values across variants.

## Verification and publication

Allowed claim states follow the existing data-quality policy: `source_linked_unverified`, `verified`, `conflicting`, `outdated`, `missing_source`, and `rejected`.

A claim remains `source_linked_unverified` until a reviewer checks the exact value, unit, qualifier, model/configuration applicability and source revision. A successful schema test is not claim verification. A source being manufacturer-primary is not independent validation.

A CNC record may not be published unless its publication state and claims have passed the existing review and publication gates. Unknown or unreviewed rights must remain restrictive. No product images or media are seeded by the initial catalog.

## Initial seed

The initial candidates are Haas Automation VF-2SS (`haas-vf-2ss`), Okuma MU-S600V (`okuma-mu-s600v`) and Yamazaki Mazak CV5-500 (`mazak-cv5-500`). Their manufacturer pages are registered as shared sources `src-0021`, `src-0022` and `src-0023`, respectively. Haas has eleven specifications, Okuma five highlighted specifications, and Mazak four variant-specific specifications.

The Haas page identifies the VF-2SS as a 3-axis Super-Speed vertical mill; the Okuma page describes a compact five-axis vertical machining centre with OSP-P500 configuration; the Mazak page lists CV5-500 as a simultaneous five-axis vertical machining centre. The catalog preserves each model's variant/configuration scope and excludes price data and optional configurations not explicitly tied to the candidate.

Current state:
- CNC models: 3
- Manufacturers: 3
- Claims: 20
- Source review: `not_reviewed`
- Claim verification: `source_linked_unverified`
- Record state: `candidate`
- Published: `false`

These are a functional initial seed spanning three manufacturers and both standard and five-axis vertical machining centres, not comprehensive CNC coverage. Both manufacturer sources remain `not_reviewed`, and every claim remains `source_linked_unverified`.

## Validation and integration

Run:

```sh
node scripts/cnc-catalog-audit.mjs
node --test tests/cnc-catalog-audit.test.mjs
node scripts/components-intelligence-integration-audit.mjs --cnc data/cnc.json
```

The audit is read-only. It checks stable IDs, manufacturer references, shared source references, claim provenance, verification states and publication restrictions. CI stores `cnc-catalog-audit.json` with the Phase 1 artifacts.

## Expansion sequence

1. Add model families from manufacturer-owned model pages and official brochures/manuals.
2. Capture document title, revision/date, exact page/table/section and configuration scope for downloadable technical documents.
3. Keep source-linked claims unverified until exact claim review is complete.
4. Preserve contradictions and variant differences instead of selecting a convenient value.
5. Add robot↔CNC and component↔CNC links only through canonical IDs and resolvable source references.
6. Expand CNC turning centers, horizontal/vertical machining centers, 5-axis machines, mill-turn, grinding, EDM, routers and other categories only when source evidence is available.
7. Keep commercial listings, seller claims, used-machine condition and pricing separate from canonical manufacturer specifications.

No archive sample data, inferred specifications, unlicensed media, automatic approval, catalog publication or deployment is authorized by this schema.
