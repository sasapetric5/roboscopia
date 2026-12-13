# CNC Process Workflow SVG Adapter

## Purpose

`adapters/process-workflow-svg.mjs` renders a self-contained, accessible SVG from process steps and transitions explicitly supplied by the caller. It is a presentation adapter, not a CAM system, process planner, postprocessor, or machining-parameter recommender.

## Data contract

Each step requires:
- a unique `id`;
- a non-empty `label`;
- a supported `verificationStatus`;
- a non-empty `sourceId` for every status other than `illustrative_only`.

Supported statuses are `illustrative_only`, `extracted_unverified`, `source_linked_unverified`, `source_verified`, and `verified`. A source-linked or verified status is displayed as supplied; this adapter does not validate or upgrade it.

Transitions are supplied explicitly as `{ from, to, label? }`. The adapter never invents edges or orders operations based on CNC model specifications. It rejects missing endpoints, self-links, duplicate directed edges, and more than 40 transitions.

## Safety and limits

- 1–20 steps and at most 40 transitions.
- XML text is escaped.
- Source IDs and verification statuses remain visible.
- The diagram includes a notice that it is not machining instructions.
- No cutting speed, feed, depth of cut, tool selection, toolpath, fixture, safety procedure, or machine-specific operation is generated.
- No catalog records are read or changed.
- No third-party code, external runtime, network request, or media asset is required.

## Example

```js
import { buildProcessWorkflowSvg } from "./adapters/process-workflow-svg.mjs";

const svg = buildProcessWorkflowSvg({
  title: "Illustrative workflow",
  steps: [
    { id: "setup", label: "Setup stage", verificationStatus: "illustrative_only" },
    {
      id: "operation",
      label: "Caller-supplied operation",
      sourceId: "src-example",
      verificationStatus: "source_linked_unverified"
    }
  ],
  transitions: [{ from: "setup", to: "operation", label: "explicitly supplied" }]
});
```

Run the focused tests with:

```sh
node --test tests/process-workflow-svg.test.mjs
```
