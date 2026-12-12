# Universal Acquisition Rights Gate

**Status:** implementation in staging; not a legal opinion and not a blanket approval of any source.

## Mandatory sequence

Roboscopia separates discovery from acquisition. Discovery may identify public URLs and licence metadata, but it never grants a right to fetch, process, store, display or redistribute a resource.

Every automated acquisition must pass `evaluateAcquisitionPreflight` from `scripts/universal-acquisition-rights-gate.mjs` before the resource request:

1. The media type is explicitly one of text, image, video or PDF.
2. The candidate resolves to one canonical Source Registry record and one exact document record; the HTTPS candidate URL equals the registered canonical document URL.
3. The source has a verified primary-authority review and explicit processing and automated-access permissions.
4. The source's access-terms review is verified, traceable to an HTTPS terms page and SHA-256 evidence, and explicitly permits automated download of the relevant source material.
5. The current robots policy is positive. Robots permission is necessary but never a copyright licence.
6. The exact document-scoped rights evidence is valid and explicitly permits DOWNLOAD.
7. Intended use is explicitly declared. Commercial use is evaluated conservatively; a non-commercial-only licence cannot silently pass a commercial workflow.

A missing, expired, future-dated, mismatched, revoked or ambiguous item returns QUARANTINED. A licence identifier, search result, public URL, provider badge or source-domain reputation cannot substitute for evidence.

## Post-download quarantine and storage

After bytes are acquired, `evaluateAcquiredAsset` requires a SHA-256 identity and a matching successful malware/file-type security review.

- Text and PDFs additionally require exact-document PROCESS permission and hash-bound rights evidence.
- Images and videos additionally require asset-scoped storage permission, verified rights-holder authority, third-party-rights clearance, matching security review and all underlying licence conditions.
- Video embedding is a separate operation and requires provider authorization and reviewed platform terms through the media operation scope engine.
- Passing acquisition or storage checks does not grant public-display, derivative, redistribution or commercial-use permission. Those operations require their own scoped decisions.
- No gate mutates the product catalogue or marks factual claims verified.

## Existing integration and limits

The existing PDF acquisition resolver now calls the universal pre-download gate and re-fetches `robots.txt` immediately before the PDF request. It retains same-host redirect limits, byte limits, PDF signature checks and host rate limiting.

The media discovery/rights-verification pipeline currently refreshes Openverse/Wikimedia metadata and builds a review queue; it does **not** download image or video binaries. The new universal gate provides the shared authorization contract and post-download checks, but dedicated image/video acquisition executors still need to be implemented and wired to it before those binary downloads are enabled. HTML/text acquisition also remains limited to the existing authorized local-copy processing path.

The access-terms review field is intentionally a separate source-level record. Existing sources without that review remain blocked from automated downloads until a reviewer records exact, traceable permission. Existing PAROL6 scoped PROCESS permission does not imply automated download permission.

## Required test coverage

- All four supported media types.
- Robots denial and robots unavailability.
- Missing or restricted automated-download terms.
- Canonical URL and source/document identity substitution.
- Missing/invalid operation-scoped licence evidence.
- Commercial/non-commercial licence conflict.
- Exact-byte hash, MIME and malware review.
- Missing rights-holder authority or uncleared third-party content.
- Re-check robots policy at actual PDF download time.
