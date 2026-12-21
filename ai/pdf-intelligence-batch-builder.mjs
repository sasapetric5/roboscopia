// Deterministic, bounded page batches for the Roboscopia PDF intelligence handoff.
// Page text is retained only in the private Durable Object ledger; it is never
// copied into public catalog data or treated as verified evidence.
const SHA256 = /^[a-f0-9]{64}$/;
const SOURCE_ID = /^src-\d{4,}$/;
const MAX_PAGES = 10;
const MAX_PAGES_PER_BATCH = 2;
const MAX_PAGE_CHARS = 12_000;
const MAX_BATCH_CHARS = 12_000;

const fail = code => Object.assign(new Error(code), { code });

export function buildPdfIntelligenceBatches({ identity, pages } = {}) {
  if (!identity || typeof identity !== "object" ||
      typeof identity.jobId !== "string" || !identity.jobId ||
      typeof identity.documentId !== "string" || !identity.documentId ||
      !SOURCE_ID.test(identity.sourceId || "") ||
      !SHA256.test(identity.documentSha256 || "")) {
    throw fail("PDF_INTELLIGENCE_BATCH_IDENTITY_INVALID");
  }
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > MAX_PAGES) {
    throw fail("PDF_INTELLIGENCE_PAGE_COUNT_OUT_OF_BOUNDS");
  }
  const normalized = pages.map((page, index) => {
    if (!page || page.pageNumber !== index + 1 || typeof page.text !== "string" ||
        page.text.length > MAX_PAGE_CHARS) {
      throw fail("PDF_INTELLIGENCE_PAGE_INVALID");
    }
    return Object.freeze({ pageNumber: page.pageNumber, text: page.text });
  });
  if (!normalized.some(page => page.text.trim().length > 0)) {
    throw fail("PDF_INTELLIGENCE_TEXT_EMPTY");
  }

  const batches = [];
  for (let offset = 0; offset < normalized.length; offset += MAX_PAGES_PER_BATCH) {
    const selected = normalized.slice(offset, offset + MAX_PAGES_PER_BATCH);
    const charCount = selected.reduce((sum, page) => sum + page.text.length, 0);
    if (charCount > MAX_BATCH_CHARS) throw fail("PDF_INTELLIGENCE_BATCH_SIZE_EXCEEDED");
    batches.push(Object.freeze({
      schemaVersion: 1,
      batchId: identity.documentId + ":p" + selected[0].pageNumber + "-" + selected.at(-1).pageNumber,
      jobId: identity.jobId,
      sourceId: identity.sourceId,
      documentId: identity.documentId,
      sha256: identity.documentSha256,
      pageStart: selected[0].pageNumber,
      pageEnd: selected.at(-1).pageNumber,
      pages: selected,
      charCount,
      factualVerification: false,
      catalogMutation: false,
      publication: false,
    }));
  }
  return Object.freeze(batches);
}
