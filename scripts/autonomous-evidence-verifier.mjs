import { createHash } from "node:crypto";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const normalize = (value) => String(value ?? "").normalize("NFKC")
  .replace(/[\\u00a0\\u2007\\u202f]/g, " ")
  .replace(/[–—−]/g, "-")
  .replace(/[×]/g, "x")
  .replace(/[|]/g, " ")
  .replace(/\\s+/g, " ").trim().toLowerCase();
const tokens = (value) => normalize(value).match(/[a-z0-9]+(?:[./][a-z0-9]+)*/g) ?? [];

function pageTextFor(document, page) {
  if (!Number.isInteger(page) || page < 1) return null;
  if (Array.isArray(document.pages)) {
    const entry = document.pages.find((item) => item.page === page);
    return typeof entry?.text === "string" ? entry.text : null;
  }
  if (typeof document.pageText === "function") return document.pageText(page);
  return null;
}

function anchoredContext(text, line) {
  if (!Number.isInteger(line) || line < 1) return null;
  const lines = String(text ?? "").split(/\\r?\\n/);
  if (line > lines.length) return null;
  // pdftotext -layout may wrap a table label or value onto the next physical line.
  // The registered line is the anchor; only that line and its immediate continuation
  // are considered, so repeated labels elsewhere on the page cannot create ambiguity.
  const selected = lines.slice(line - 1, Math.min(lines.length, line + 1));
  return { lines: selected, text: selected.join(" "), startLine: line, endLine: line + selected.length - 1 };
}

function allTokensPresent(expected, actual) {
  const available = new Set(tokens(actual));
  return expected.length > 0 && expected.every((token) => available.has(token));
}

function labelOccurrences(lines, label) {
  const expected = tokens(label);
  return lines.filter((line) => allTokensPresent(expected, line)).length;
}

/**
 * Deterministic, read-only verification against the exact local document bytes
 * and the candidate's registered PDF page/line locator. It verifies source-page
 * support only; catalog approval, rights and publication remain separate gates.
 */
export function verifyEvidenceCandidate({ candidate, document, claim = null }) {
  if (!candidate || !document) throw new TypeError("candidate and document are required");
  const bytes = document.bytes;
  if (!(bytes instanceof Uint8Array)) {
    return result("insufficient_evidence", ["DOCUMENT_BYTES_UNAVAILABLE"]);
  }
  const actualHash = sha256(bytes);
  if (!/^[a-f0-9]{64}$/i.test(document.sha256 ?? "") || actualHash !== document.sha256.toLowerCase()) {
    return result("contradicted", ["DOCUMENT_SHA256_MISMATCH"], { actualSha256: actualHash });
  }

  const reasons = [];
  if (candidate.documentSha256?.toLowerCase() !== actualHash) reasons.push("CANDIDATE_DOCUMENT_HASH_MISMATCH");
  if (candidate.documentId && document.documentId && candidate.documentId !== document.documentId) {
    reasons.push("DOCUMENT_ID_MISMATCH");
  }
  if (candidate.sourceId && document.sourceId && candidate.sourceId !== document.sourceId) {
    reasons.push("SOURCE_ID_MISMATCH");
  }

  const page = candidate.evidenceLocator?.page;
  const line = candidate.evidenceLocator?.line;
  const pageText = pageTextFor(document, page);
  if (pageText === null) reasons.push("SOURCE_PAGE_UNAVAILABLE");
  const context = pageText === null ? null : anchoredContext(pageText, line);
  if (!context) reasons.push("SOURCE_LOCATOR_LINE_UNAVAILABLE");

  const label = candidate.fieldLabel ?? candidate.field;
  const labelTokens = tokens(label);
  const valueTokens = tokens(candidate.extractedValue);
  const quoteTokens = tokens(candidate.evidenceQuote || candidate.exactMatch);
  const exactMatchTokens = tokens(candidate.exactMatch);
  if (!labelTokens.length) reasons.push("FIELD_LABEL_MISSING");
  if (!valueTokens.length) reasons.push("EXTRACTED_VALUE_MISSING");
  if (!quoteTokens.length) reasons.push("EVIDENCE_QUOTE_MISSING");

  if (context) {
    const fullContext = context.text;
    const occurrences = labelOccurrences(context.lines, label);
    if (occurrences > 1) reasons.push("FIELD_LABEL_AMBIGUOUS_AT_LOCATOR");
    if (!allTokensPresent(labelTokens, fullContext)) reasons.push("FIELD_LABEL_NOT_AT_LOCATOR");
    if (!allTokensPresent(valueTokens, fullContext)) reasons.push("EXTRACTED_VALUE_NOT_AT_LOCATOR");
    if (!allTokensPresent(quoteTokens, fullContext)) reasons.push("EVIDENCE_QUOTE_NOT_AT_LOCATOR");
    if (exactMatchTokens.length && !allTokensPresent(exactMatchTokens, fullContext)) {
      reasons.push("EXACT_MATCH_NOT_AT_LOCATOR");
    }
  }

  if (claim) {
    if (claim.modelId && candidate.modelId !== claim.modelId) reasons.push("MODEL_ID_MISMATCH");
    if (claim.configurationId && candidate.configurationId !== claim.configurationId) {
      reasons.push("CONFIGURATION_ID_MISMATCH");
    }
    if (claim.compareValue === true && claim.value !== undefined &&
        normalize(claim.value) !== normalize(candidate.extractedValue)) {
      reasons.push("CLAIM_VALUE_MISMATCH");
    }
    if (claim.compareUnit === true && claim.unit && normalize(claim.unit) !== normalize(candidate.unit)) {
      reasons.push("UNIT_MISMATCH");
    }
  }

  if (reasons.length) {
    const hardConflict = reasons.some((item) => item.endsWith("_MISMATCH") ||
      item === "FIELD_LABEL_AMBIGUOUS_AT_LOCATOR" || item === "EXTRACTED_VALUE_NOT_AT_LOCATOR");
    return result(hardConflict ? "contradicted" : "insufficient_evidence", reasons, {
      page, line, contextStartLine: context?.startLine ?? null, contextEndLine: context?.endLine ?? null,
    });
  }
  return result("verified", [], {
    page, line, contextStartLine: context.startLine, contextEndLine: context.endLine,
  });
}

function result(status, reasonCodes, details = {}) {
  return {
    status, reasonCodes, details,
    factualVerificationPerformed: true,
    automaticApproval: false,
    publicationEligible: false,
    catalogMutationAllowed: false,
    catalogMutated: false,
  };
}
