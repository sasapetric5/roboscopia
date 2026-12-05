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

The initial candidates are Haas Automation VF-2SS (`haas-vf-2ss`) and Okuma MU-S600V (`okuma-mu-s600v`). Haas is sourced from the manufacturer's [VF-2SS product specification page](https://www.haascnc.com/machines/vertical-mills/vf-series/models/small/vf-2ss.html); Okuma is sourced from its [MU-S600V product page](https://www.okuma.com/products/mu-s600v). Haas has eleven metric specifications linked to `src-0021`; Okuma has five highlighted specifications linked to `src-0022`.

The manufacturer page identifies the machine as a 3-axis Super-Speed vertical mill and provides axis travels, spindle, table, feedrate, tool-changer, coolant and shipping information. The catalog currently includes only a subset of those fields; optional configurations and price data are deliberately excluded.

Current state:
- CNC models: 2
- Manufacturers: 2
- Claims: 16
- Source review: `not_reviewed`
- Claim verification: `source_linked_unverified`
- Record state: `candidate`
- Published: `false`

These are a functional initial seed, not comprehensive CNC coverage. Both manufacturer sources remain `not_reviewed`, and every claim remains `source_linked_unverified`.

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
