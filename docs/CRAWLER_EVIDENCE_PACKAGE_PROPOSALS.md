# Crawler Evidence Package Proposals

This adapter is a proposal bridge, not a canonical Evidence Package writer.

## Flow

1. Spider Queue returns completed crawler records.
2. Crawler Source Intake matches the exact canonical Source Registry URL and evaluates the document-scoped PROCESS decision.
3. Technical Evidence Extraction produces unverified candidates with page/line locators.
4. Crawler Evidence Package Proposals preserve source, document hash, model/configuration mention state, quote, parser version and text-line locator.
5. A later review/conversion step must validate exact model identity, configuration applicability, locator compatibility, rights scope and factual evidence before any canonical package is created.

## Safety boundaries

- Only an exact canonical source record and an APPROVED PROCESS decision are accepted.
- RESTRICTED rights decisions are not sufficient for automatic extraction; conditions require separate evaluation.
- Text-line locators are explicitly not represented as PDF page locators or HTML CSS selectors.
- Proposals are marked `proposal_only`, `factualVerification: not_performed` and `publicationEligible: false`.
- The adapter does not mutate Source Registry, canonical Evidence Packages or catalog data.
- No crawler provider is activated and no Worker deployment is performed by this adapter.
