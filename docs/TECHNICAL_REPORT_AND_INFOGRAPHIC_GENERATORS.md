# Technical report and infographic generators

This increment adds two executable output formats to the existing Visual Intelligence Engine:

- `technical-specification-pdf` — a multi-page, searchable text/vector PDF dossier.
- `technical-infographic-svg` — an accessible, scalable SVG summary.

Both formats are registered under the existing `technical-specification` presentation type. The engine accepts an explicit `formatId`, so the caller can select PDF or SVG without changing the 18 canonical presentation-type count.

## Rights gate

Generation fails closed unless the exact record carries:

```js
publicationRights: {
  decisionRef: "rights-decision-reference",
  permissions: { PUBLIC_DISPLAY: true }
}
```

A `PROCESS`, `DOWNLOAD`, or `AUTOMATED_ACCESS` permission does not substitute for `PUBLIC_DISPLAY`. The generator does not fetch, download, process third-party source files, or infer a license. The record-level decision reference is copied into both artifact manifests.

Every included claim must have:
- a non-empty claim name and scalar value;
- an exact source ID;
- a supplied verification status;
- a unit, or the explicit label `unit_not_specified`;
- a locator, or the explicit label `locator_not_registered`.

Missing source or verification metadata blocks generation. Values, units, source IDs, locators and verification statuses are not silently normalized or upgraded.

## Artifact integrity

Each generator returns the content, MIME type, SHA-256 digest, and a JSON manifest. Given the same input and the same explicit `generatedAt` timestamp, the output bytes and hashes are reproducible. The input data snapshot hash is stable independently of the generation timestamp. The manifest includes:
- object and configuration identity;
- sorted source references;
- per-claim source, locator and verification status;
- units;
- a deterministic SHA-256 of the input data snapshot;
- the PUBLIC_DISPLAY decision reference;
- an explicit statement that factual verification and catalog mutation were not performed.

The PDF is built from text and vector drawing commands without a third-party runtime dependency. It uses the standard PDF Helvetica/WinAnsi font; Serbian Latin diacritics are transliterated (č/ć→c, š→s, ž→z, đ→d) so PDF text remains searchable. SVG preserves Unicode text and escapes XML-special characters. Neither format embeds manufacturer photos, logos, CAD, or other third-party media.

## Example

```js
import { createVisualIntelligenceEngine } from "./adapters/visual-intelligence-engine.mjs";
import { createRoboscopiaVisualRenderers } from "./adapters/roboscopia-visual-renderers.mjs";
import { readFile } from "node:fs/promises";

const presentationTypes = JSON.parse(
  await readFile("data/visual-presentation-types.json", "utf8")
).presentationTypes;

const engine = createVisualIntelligenceEngine({
  presentationTypes,
  renderers: createRoboscopiaVisualRenderers(),
});

const selection = engine.select({ objectType: "cnc-machine", data });
const pdf = await engine.render({
  selection,
  presentationTypeId: "technical-specification",
  formatId: "technical-specification-pdf",
  data,
});

// pdf.artifact.content is a Buffer; persist it only in an authorized workflow.
// pdf.artifact.sha256 and pdf.artifact.manifest bind the generated output to its inputs.
```

## Limitations

- The current PDF renderer is a technical specification dossier, not a full PDF editing, OCR or source-document conversion engine.
- SVG infographic is a sourced claim summary, not a manufacturer drawing or a validated machine geometry.
- No unsupported facts, inferred values, automatic evidence verification, or automatic publication are introduced.
- Rights clearance for each source record remains separate from the factual verification state of each claim.
- The artifact generator is a rendering component. A separate authorized storage/publication workflow must decide whether and where an output is retained or displayed.
