# Roboscopia Knowledge Graph — Phase 4

## Purpose
The Knowledge Graph is a deterministic, typed relationship layer across manufacturers, robot/CNC models, components, configurations, sources, acquired evidence, claims and processes. It complements the canonical robot/CNC catalogs and the repository-native Knowledge Wiki; it does not replace either.

## Data contract
- Nodes have stable IDs, a declared type and a human-readable label.
- Supported node types: manufacturer, model, component, configuration, source, evidence, claim and process.
- Edges are directed and typed. Initial relations include `manufactured_by`, `has_component`, `component_of`, `configured_as`, `has_claim`, `supported_by`, `evidenced_by`, `derived_from`, `applies_to`, `performs` and `related_to`.
- Every edge must carry at least one source reference. A `verified` edge also requires explicit evidence references.
- Source and evidence references must resolve to graph nodes of the corresponding type. Dangling endpoints and references fail closed.
- Evidence nodes require a document SHA-256 and a precise locator. This proves identity/location metadata only, not the truth of a claim.
- A verified claim requires source and evidence references. The graph validates the declared state; it does not independently verify it.
- Rights scopes PROCESS, DOWNLOAD and PUBLIC_DISPLAY remain independent. PUBLIC_DISPLAY=allowed requires explicit rights evidence references.

## Deterministic operations
`knowledge/knowledge-graph.mjs` provides:
- bounded, deterministic graph validation and normalized node/edge ordering;
- adjacency construction and node/edge type summaries;
- bounded breadth-first path lookup using only explicitly declared edges.

## Safety and scope
- Read-only: no catalog writes, inferred relationships, source discovery, external network, filesystem crawling, LLM, database, backend or paid API.
- No automatic merge of similar entities, claims or components.
- No factual approval, rights adjudication, publication eligibility or bypass of the independent Publication Gate.
- Unknown and unverified states remain visible; conflicts are not silently resolved.
- This foundation does not yet import all canonical catalog records or provide a public graph UI. Those are separate integration steps requiring their own validation and rights review.
