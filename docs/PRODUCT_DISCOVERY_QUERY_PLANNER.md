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
