# CNC Process Workflow Explorer

## Purpose

`cnc-process-workflows.html` presents explicitly supplied CNC process workflow records using the existing `adapters/process-workflow-svg.mjs` renderer. It is a static-site presentation page, not a CAM system, process planner, postprocessor, machining instruction generator, or safety procedure.

## Data contract

The page loads `data/cnc-process-workflows.json`. Each workflow contains:
- a stable `id`, title, language, status and clear disclaimer;
- 1–20 explicit steps, each with a unique ID, label and verification status;
- 0–40 explicitly supplied transitions whose endpoints must exist;
- a `sources` array for registered source/document identifiers, optional HTTPS URL, exact locator and verification status;
- a provenance note explaining the evidence boundary.

The SVG adapter requires a source ID for every non-illustrative step and preserves the supplied status. The page only creates external links for HTTPS URLs and uses `noopener noreferrer` for new-window links.

## Current example

The bundled record is explicitly `illustrative_only`, contains no source-backed production route, and has no machine-specific parameters. It demonstrates a planning lifecycle only; it must not be described as an actual machining sequence or used as an operational instruction.

## Verification

Run the focused tests:

```sh
node --test tests/cnc-process-workflow-page.test.mjs tests/process-workflow-svg.test.mjs
```

The repository CI also runs the full suite with `node --test tests/*.test.mjs`.

## Safety and publication

- Do not infer or auto-generate operations, order, tooling, feeds, speeds, depth of cut, fixtures, toolpaths or safety steps.
- Do not upgrade evidence status based on a URL or source ID alone.
- Source-linked entries require registered source/document IDs and exact page/section/line locators.
- Rights to process, download and publicly display source material remain separate; a source reference does not grant media rights.
- Keep the page `noindex,nofollow` until the owner approves public SEO exposure and the release checks are complete.
- No catalog mutation, acquisition, new dependency, paid service, secret, Cloudflare setting or production deployment is part of this feature.
