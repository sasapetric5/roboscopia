/**
 * Read-only binding between a local acquisition receipt and its extraction report.
 * This proves provenance consistency only; it does not verify claims or grant publication rights.
 */
const SHA256 = /^[a-f0-9]{64}$/i;

export function bindAcquisitionToExtraction({ acquisitionReport, extractionReport } = {}) {
  const reasons = [];
  const receipt = acquisitionReport;
  const extraction = extractionReport ?? receipt?.extraction;
  const source = receipt?.source ?? {};
  const local = receipt?.localDocument ?? {};
  const rights = receipt?.rightsReview ?? {};
  const verification = receipt?.verification ?? {};
  const document = extraction?.document ?? {};

  if (!receipt || receipt.acquisitionStatus !== "locally_processed_after_reviewer_permission") reasons.push("ACQUISITION_RECEIPT_MISSING_OR_INVALID");
  if (rights.processingPermitted !== true) reasons.push("PROCESSING_PERMISSION_NOT_CONFIRMED");
  if (!source.sourceId || !source.evidenceDocumentId) reasons.push("REGISTERED_SOURCE_OR_DOCUMENT_ID_MISSING");
  if (!SHA256.test(String(local.sha256 ?? ""))) reasons.push("LOCAL_DOCUMENT_HASH_INVALID");
  if (verification.catalogMutation !== false || verification.factualVerification !== "not_performed") reasons.push("ACQUISITION_POLICY_FLAGS_INVALID");
  const captureMethod = local.sourceCaptureMethod;
  const captureTimestamp = local.sourceCaptureTimestamp;
  const allowedCaptureMethods = new Set([
    "manufacturer_provided_download", "written_permission_export",
    "other_authorized_copy", "user_supplied_library_copy"
  ]);
  if ((captureMethod !== null && captureMethod !== undefined) ||
      (captureTimestamp !== null && captureTimestamp !== undefined)) {
    const timestampStatus = local.sourceCaptureTimestampStatus;
    const timestampRecorded = typeof captureTimestamp === "string" && Number.isFinite(Date.parse(captureTimestamp)) && timestampStatus !== "not_recorded";
    const timestampExplicitlyUnavailable = captureTimestamp === null && timestampStatus === "not_recorded";
    if (!allowedCaptureMethods.has(captureMethod) || (!timestampRecorded && !timestampExplicitlyUnavailable)) {
      reasons.push("ACQUISITION_CAPTURE_PROVENANCE_INVALID");
    }
  }
  if (!extraction || !Array.isArray(extraction.candidates)) reasons.push("EXTRACTION_REPORT_MISSING");
  else if (extraction.candidates.length === 0) reasons.push("NO_EXTRACTION_CANDIDATES");
  if (!document.documentId || document.documentId !== source.evidenceDocumentId) reasons.push("DOCUMENT_ID_MISMATCH");
  if (!document.sourceId || document.sourceId !== source.sourceId) reasons.push("SOURCE_ID_MISMATCH");
  if (!SHA256.test(String(document.sha256 ?? "")) || String(document.sha256).toLowerCase() !== String(local.sha256 ?? "").toLowerCase()) reasons.push("DOCUMENT_HASH_MISMATCH");
  const registeredUrls = [source.sourcePageUrl, source.downloadUrl].filter(Boolean);
  if (!document.sourceUrl || !registeredUrls.includes(document.sourceUrl)) reasons.push("DOCUMENT_SOURCE_URL_MISMATCH");
  if (extraction?.policy?.pdfDownloaded !== false || extraction?.policy?.sourcePageFetched !== false ||
      extraction?.policy?.catalogMutated !== false || extraction?.policy?.factualVerificationPerformed !== false ||
      extraction?.policy?.automaticApproval !== false) reasons.push("EXTRACTION_POLICY_FLAGS_INVALID");

  const candidates = (Array.isArray(extraction?.candidates) ? extraction.candidates : []).map((candidate, index) => {
    const candidateReasons = [];
    if (candidate.documentId !== source.evidenceDocumentId) candidateReasons.push("CANDIDATE_DOCUMENT_ID_MISMATCH");
    if (candidate.sourceId !== source.sourceId) candidateReasons.push("CANDIDATE_SOURCE_ID_MISMATCH");
    if (!SHA256.test(String(candidate.documentSha256 ?? "")) ||
        String(candidate.documentSha256).toLowerCase() !== String(local.sha256 ?? "").toLowerCase()) candidateReasons.push("CANDIDATE_DOCUMENT_HASH_MISMATCH");
    if (!Number.isInteger(candidate.evidenceLocator?.page) || candidate.evidenceLocator.page < 1 ||
        !Number.isInteger(candidate.evidenceLocator?.line) || candidate.evidenceLocator.line < 1 ||
        typeof candidate.evidenceQuote !== "string" || !candidate.evidenceQuote.trim()) candidateReasons.push("CANDIDATE_LOCATOR_OR_QUOTE_MISSING");
    if (candidate.reviewStatus !== "extracted_unverified" || candidate.factualVerification !== "not_performed") candidateReasons.push("CANDIDATE_REVIEW_STATE_INVALID");
    return { index, candidateId: candidate.candidateId ?? null, status: candidateReasons.length ? "quarantined" : "bound_for_review", reasonCodes: candidateReasons };
  });

  const quarantinedCandidates = candidates.filter((item) => item.status === "quarantined").length;
  const status = reasons.length || quarantinedCandidates ? "quarantined" : "bound_for_review";
  return {
    adapterVersion: "1.0.0",
    status,
    sourceId: source.sourceId ?? null,
    documentId: source.evidenceDocumentId ?? null,
    documentSha256: SHA256.test(String(local.sha256 ?? "")) ? local.sha256.toLowerCase() : null,
    candidateCounts: { received: candidates.length, boundForReview: candidates.length - quarantinedCandidates, quarantined: quarantinedCandidates },
    reasonCodes: [...new Set(reasons)],
    candidates,
    policy: {
      provenanceBindingOnly: true,
      factualVerificationPerformed: false,
      automaticApproval: false,
      publicationEligible: false,
      catalogMutationAllowed: false,
      catalogMutated: false,
      networkAccess: false,
    },
  };
}
