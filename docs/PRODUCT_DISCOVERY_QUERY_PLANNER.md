# Product discovery query planner

## Purpose

`scripts/product-discovery-query-planner.mjs` creates deterministic, category-aware search-intent records for the Roboscopia taxonomy. It covers robotics, CNC machines, robot/CNC components, tooling and industrial accessories, with English, Serbian or bilingual query terms.

## Input hints

Manufacturer, model and part number are optional. The planner uses them only when explicitly supplied; it never invents a manufacturer, model or part number. Unknown taxonomy IDs are returned in `unknownCategories` and change the plan status to `review_required`.

## Safety boundary

The planner only produces query strings and category metadata. It performs no network request, does not start a crawler, does not consume provider quota, and does not access credentials. It does not check robots rules, licences or rights, verify evidence, approve publication or mutate a catalogue.

A future provider adapter may consume these query plans only after provider configuration, credentials, quota and terms are independently reviewed. Search results remain untrusted references and must pass the existing Source Registry, evidence and Rights Engine workflow.

## Usage

```js
import { planProductDiscoveryQueries } from "../scripts/product-discovery-query-planner.mjs";

const plan = planProductDiscoveryQueries({
  categories: ["robotics.humanoid", "components.robot_grippers_end_effectors"],
  manufacturer: "Example Robotics",
  locale: "both"
});
```

This example creates a plan only; it does not contact a search provider.


## Source-prioritized query strategy

Planner version 1.1.0 adds ordered query plans while preserving the existing `queries` string array for callers that already consume it. Each category prioritizes:

1. Official manufacturer product pages.
2. Manufacturer technical datasheets and specifications.
3. Official manufacturer manuals, catalogues and technical documentation.

Each generated query also carries a source-intent identifier, priority and preferred source types. Serbian plans use Serbian source-intent terms; English and bilingual plans use English source-intent terms. This is a discovery preference, not a trust decision: a result is not verified merely because its title or URL appears official. Publisher identity, exact document, provenance, evidence quality and operation-specific rights still require independent checks. The planner remains offline and has no crawler, network, rights, publication or catalogue side effects.
