# Evidence Document Acquisition & Verification

## Purpose

Acquire and process rights-cleared source documents for the current 60 specification claims across 8 robot records. This count reflects the Phase 1 audit generated on 2026-12-11; it supersedes the earlier 39-claim baseline. This workflow creates traceable evidence packages; it does not approve evidence or mutate catalog data.

## Registered sources

The controlled source inventory is `data/evidence-document-registry.json`. It currently registers 10 document records: seven primary model-document entries plus three supplementary Spot/PAROL6 entries:
- Boston Dynamics Spot current-production specification page (HTML); the current Product Safety page lists Spot 5.2 Instructions for Use
- Unitree Go2 official specification page (HTML)
- Unitree H1 official specification page (HTML)
- Universal Robots UR5e manual / technical specifications SW5_26 (PDF + HTML locator)
- Universal Robots UR20 manual SW5_26 (PDF)
- ABB GoFa CRB 15000 datasheet (PDF)
- KUKA KR 6 R700 sixx C technical data V4.1 (PDF)

A registered URL is a source lead, not proof that a file is currently reachable, authentic, current, or licensed for redistribution. Spot, Unitree Go2 and Unitree H1 are HTML-first entries and must not be represented as acquired PDFs unless the manufacturer supplies a PDF. The registry now points Spot to the current-production specifications page; the older 5.1 CloudFront PDF link is not treated as acquired or verified.

## Acquisition and rights gate

1. Open the manufacturer source page manually.
2. Confirm the exact model, document revision, publication date and configuration.
3. Confirm whether local downloading and processing are permitted by the source terms or an applicable permission.
4. Save the file locally under a reviewer-controlled directory. Do not commit the original PDF to the public repository unless redistribution rights are explicitly established.
5. Record the reviewer, basis for processing permission, redistribution status and date in the canonical Source Registry. The CLI reads that reviewed registry decision; command-line text cannot grant or override rights.
6. Run the local processor below. It does not download URLs or follow links.

Unknown or unreviewed rights must remain blocked. A permission to process locally does not imply permission to redistribute the PDF.

## Local PDF processing

Requirements: Node.js 22 and Poppler `pdftotext`.

```bash
node scripts/evidence-document-acquisition.mjs --help
```

Example (replace the values with an actual reviewer decision and a lawfully obtained local PDF):

```bash
node scripts/evidence-document-acquisition.mjs \
  --source-id ur20-user-manual-sw5-26 \
  --file "./private-evidence/UR20_User_Manual.pdf" \
  --processing-permitted yes \
  --model-name "UR20" \
  --output "./private-evidence/ur20-evidence-report.json"
```

The processor:
- validates the local PDF signature and file-size limit;
- extracts selectable text with layout preservation;
- computes SHA-256 over the original PDF bytes;
- records page count, source ID, document revision, rights-review metadata and extracted page/line/section locators;
- retains non-scalar qualifiers and leaves factual verification pending;
- refuses scanned-only PDFs instead of silently running OCR;
- writes a new report file and never overwrites an existing report;
- never changes `data/robots.json` and never uploads or commits the source PDF.

## Evidence review requirements

For every claim, the reviewer must confirm:
- exact product/model and generation;
- configuration, payload boundary conditions and operating assumptions;
- the document revision/date and whether it supersedes older versions;
- page, table, row or section locator and surrounding context;
- source value, unit, qualifier and any conversion;
- whether the evidence supports, partially supports or contradicts the catalog claim.

A match from the extractor is a candidate only. Human review remains mandatory.

## HTML sources

The acquisition script supports local HTML inputs as well as PDFs. For HTML, it accepts a reviewer-supplied local capture only; it does not fetch URLs, automate a browser session, bypass access controls, or decide whether capture is lawful. The canonical Source Registry must already have a human-reviewed `verified` source record with explicit `rights.processingPermitted: true`, reviewer, timestamp and basis. CLI flags cannot grant rights. The script hashes the exact HTML bytes, extracts candidate text and records content type and source provenance. It does not approve candidates or mutate catalogue data.

For Unitree Go2 and H1, the reviewer must lawfully create/obtain a local page capture, record capture date/time, canonical URL and relevant page revision if available, and preserve the exact visible table/section. Preserve variant columns and distinguish H1 from H1-2. Do not use an unofficial reseller PDF as a substitute for missing primary evidence. A reproducible capture method and its metadata remain a separate outstanding workflow; local HTML processing alone does not complete that gate.

## Completion criteria

The phase is complete only when all 60 current claims have:
1. a source record and acquisition/rights status;
2. a source file hash or captured official-page revision/access record;
3. a model/configuration identity assessment;
4. exact page/section/table locator and excerpt;
5. matcher result and reviewer decision;
6. unresolved discrepancies documented separately.

## Current limitations

The current registry contains 10 document records. The PAROL6 manual is the one document marked processed under its scoped CC BY-SA 4.0 license; the other 9 records remain not acquired. The PAROL6 pilot produced 21 extraction candidates, but factual verification and claim approval have not been performed. The pilot does not establish verification for the other 7 robot records or authorize catalog mutation. The local acquisition script supports PDF and HTML inputs behind the canonical rights gate; an automated positive-path test also exercises HTML extraction using a synthetic, rights-approved test fixture. That test does not assert real-world permission or provide evidence for any catalog claim. This is not a deployment task.
