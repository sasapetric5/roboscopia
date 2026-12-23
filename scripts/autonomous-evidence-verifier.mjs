import { createHash } from "node:crypto";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const normalize = (value) => String(value ?? "").normalize("NFKC")
  .replace(/[\u00a0\u2007\u202f]/g, " ")
  .replace(/[–—−]/g, "-")
  .replace(/[×]/g, "x")
  .replace(/[|]/g, " ")
  .replace(/\s+/g, " ").trim().toLowerCase();

function pageTextFor(document, page) {
  if (!Number.isInteger(page) || page < 1) return null;
  if (Array.isArray(document.pages)) {
    const entry = document.pages.find((item) => item.page === page);
    return typeof entry?.text === "string" ? entry.text : null;
  }
  if (typeof document.pageText === "function") return document.pageText(page);
  return null;
}

function findLabelRow(text, label) {
  const lines = String(text ?? "").split(/\r?\n/);
  const wanted = normalize(label);
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!normalize(raw)) continue;
    // Split before whitespace normalization so PDF table columns remain distinguishable.
    const cells = raw.split(/\s{2,}|\s*\|\s*/).map(normalize).filter(Boolean);
    const first = cells[0] ?? "";
    if (first === wanted || first.startsWith(wanted + ":") ||
        normalize(raw).startsWith(wanted + " ")) {
      hits.push({ line: i + 1, raw, cells });
    }
  }
  return hits;
}

/**
 * Deterministic local verification. It validates provenance and source alignment;
 * it does not grant publication rights, approve catalog mutations, or publish.
 */
export function verifyEvidenceCandidate({ candidate, document, claim = null }) {
  const reasons = [];
  if (!candidate || !document) throw new TypeError("candidate and document are required");
  const bytes = document.bytes;
  if (!(bytes instanceof Uint8Array)) {
    return result("insufficient_evidence", ["DOCUMENT_BYTES_UNAVAILABLE"]);
  }
  const actualHash = sha256(bytes);
  if (!/^[a-f0-9]{64}$/i.test(document.sha256 ?? "") || actualHash !== document.sha256.toLowerCase()) {
    return result("contradicted", ["DOCUMENT_SHA256_MISMATCH"], { actualSha256: actualHash });
  }
  if (candidate.documentSha256 !== actualHash) reasons.push("CANDIDATE_DOCUMENT_HASH_MISMATCH");
  if (candidate.documentId && document.documentId && candidate.documentId !== document.documentId) {
    reasons.push("DOCUMENT_ID_MISMATCH");
  }
  if (candidate.sourceId && document.sourceId && candidate.sourceId !== document.sourceId) {
    reasons.push("SOURCE_ID_MISMATCH");
  }

  const page = candidate.evidenceLocator?.page;
  const text = pageTextFor(document, page);
  if (text === null) reasons.push("SOURCE_PAGE_UNAVAILABLE");
  const quote = normalize(candidate.evidenceQuote || candidate.exactMatch);
  const normalizedPage = normalize(text ?? "");
  if (quote && !normalizedPage.includes(quote)) reasons.push("EVIDENCE_QUOTE_NOT_ON_PAGE");
  if (!quote) reasons.push("EVIDENCE_QUOTE_MISSING");

  const label = candidate.fieldLabel ?? candidate.field;
  const rows = findLabelRow(text, label);
  if (rows.length !== 1) reasons.push(rows.length === 0 ? "FIELD_LABEL_NOT_FOUND" : "FIELD_LABEL_AMBIGUOUS");
  const row = rows.length === 1 ? rows[0] : null;
  const candidateValue = normalize(candidate.extractedValue);
  const rowText = normalize(row?.raw);
  if (candidateValue && rowText && !rowText.includes(candidateValue)) {
    // Permit a value wrapped onto the immediately following non-empty line only.
    const lines = String(text).split(/\r?\n/);
    const continuation = normalize(lines[row.line] ?? "");
    if (!continuation || !normalize(rowText + " " + continuation).includes(candidateValue)) {
      reasons.push("EXTRACTED_VALUE_NOT_IN_LABEL_ROW");
    }
  } else if (!candidateValue) {
    reasons.push("EXTRACTED_VALUE_MISSING");
  }

  if (claim) {
    if (claim.modelId && candidate.modelId !== claim.modelId) reasons.push("MODEL_ID_MISMATCH");
    if (claim.configurationId && candidate.configurationId !== claim.configurationId) reasons.push("CONFIGURATION_ID_MISMATCH");
    if (claim.value !== undefined && normalize(claim.value) !== candidateValue) reasons.push("CLAIM_VALUE_MISMATCH");
    if (claim.unit && normalize(claim.unit) !== normalize(candidate.unit)) reasons.push("UNIT_MISMATCH");
  }
  if (reasons.length) {
    const hardConflict = reasons.some((item) => item.endsWith("_MISMATCH") ||
      item.includes("AMBIGUOUS") || item.includes("NOT_ON_PAGE") ||
      item.includes("NOT_IN_LABEL_ROW"));
    return result(hardConflict ? "contradicted" : "insufficient_evidence", reasons,
      { page, rowLine: row?.line ?? null });
  }
  return result("verified", [], { page, rowLine: row?.line ?? null });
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
