# Crawler Evidence Package Proposals

This adapter is a proposal bridge, not a canonical Evidence Package writer.

## End-to-end flow

1. Spider Queue returns completed crawler records.
2. The result orchestrator checks robots permission for every returned page through an injected authorizer. The authorizer must return the exact URL, check timestamp and expiry timestamp; expired, mismatched or failed checks are quarantined. A seed-only robots check is not sufficient for linked pages.
3. Crawler Source Intake requires an exact canonical Source Registry URL and document-scoped PROCESS permission from the canonical Rights Engine.
4. Rights evidence must bind to the SHA-256 of the exact crawler Markdown capture supplied to extraction. A caller-supplied hash that differs from the capture hash is quarantined. The capture is explicitly labelled `crawler_markdown`; it is not misrepresented as the original PDF or HTML byte stream.
5. Technical Evidence Extraction preserves the capture hash, exact quote, model/configuration mention state and page/line locator.
6. Crawler Evidence Package Proposals creates non-canonical proposal records.
7. Crawler Evidence Proposal Review Queue exposes both eligible proposals and blocked intake candidates for human review.

## Safety boundaries

- Exact canonical source identity and per-page robots clearance are required.
- Only an unconditional `APPROVED` `PROCESS` decision is eligible for proposal creation.
- Restricted, ambiguous, unregistered, hash-mismatched or robots-blocked pages remain quarantined.
- Text-line locators are explicitly not represented as PDF page locators or HTML CSS selectors.
- Proposals are marked `proposal_only`, `factualVerification: not_performed` and `publicationEligible: false`.
- Blocked intake candidates remain visible in a separate review queue with reason codes.
- The pipeline does not mutate Source Registry, canonical Evidence Packages or catalog data and does not persist results.
- No crawler provider is activated and no Worker deployment is performed by this pipeline.
