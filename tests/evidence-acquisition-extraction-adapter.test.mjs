import test from "node:test";
import assert from "node:assert/strict";
import { bindAcquisitionToExtraction } from "../scripts/evidence-acquisition-extraction-adapter.mjs";

const hash = "a".repeat(64);
function fixture() {
  const candidate = {
    candidateId: "candidate-1", sourceId: "src-test", documentId: "doc-test",
    documentSha256: hash, evidenceQuote: "Payload: 8 kg",
    evidenceLocator: { page: 2, line: 14 }, reviewStatus: "extracted_unverified",
    factualVerification: "not_performed"
  };
  const extraction = {
    document: { sourceId: "src-test", documentId: "doc-test", sha256: hash, sourceUrl: "https://manufacturer.example/manual" },
    policy: { pdfDownloaded: false, sourcePageFetched: false, catalogMutated: false, factualVerificationPerformed: false, automaticApproval: false },
    candidates: [candidate]
  };
  const acquisitionReport = {
    acquisitionStatus: "locally_processed_after_reviewer_permission",
    source: { sourceId: "src-test", evidenceDocumentId: "doc-test", sourcePageUrl: "https://manufacturer.example/manual" },
    localDocument: { sha256: hash },
    rightsReview: { processingPermitted: true },
    verification: { factualVerification: "not_performed", catalogMutation: false },
    extraction
  };
  return { acquisitionReport, extractionReport: extraction };
}

test("exact local acquisition receipt binds extraction candidates for review only", () => {
  const result = bindAcquisitionToExtraction(fixture());
  assert.equal(result.status, "bound_for_review");
  assert.deepEqual(result.candidateCounts, { received: 1, boundForReview: 1, quarantined: 0 });
  assert.equal(result.policy.publicationEligible, false);
  assert.equal(result.policy.automaticApproval, false);
});

test("missing receipt, PROCESS permission or extraction fails closed", () => {
  const { acquisitionReport, extractionReport } = fixture();
  for (const input of [
    { extractionReport },
    { acquisitionReport: { ...acquisitionReport, rightsReview: { processingPermitted: false } }, extractionReport },
    { acquisitionReport: { ...acquisitionReport, extraction: undefined }, extractionReport: undefined }
  ]) {
    const result = bindAcquisitionToExtraction(input);
    assert.equal(result.status, "quarantined");
    assert.equal(result.policy.publicationEligible, false);
  }
});

test("wrong source, document ID, or document hash is quarantined", () => {
  for (const field of ["sourceId", "documentId", "documentSha256"]) {
    const { acquisitionReport, extractionReport } = fixture();
    extractionReport.document[field === "documentSha256" ? "sha256" : field] = field === "documentSha256" ? "b".repeat(64) : "other";
    const result = bindAcquisitionToExtraction({ acquisitionReport, extractionReport });
    assert.equal(result.status, "quarantined", field);
  }
});

test("candidate locator and identity mismatches quarantine only the affected candidate", () => {
  const { acquisitionReport, extractionReport } = fixture();
  extractionReport.candidates.push({
    ...extractionReport.candidates[0], candidateId: "candidate-bad",
    documentId: "wrong-doc", evidenceLocator: null
  });
  const result = bindAcquisitionToExtraction({ acquisitionReport, extractionReport });
  assert.equal(result.status, "quarantined");
  assert.deepEqual(result.candidateCounts, { received: 2, boundForReview: 1, quarantined: 1 });
  assert.ok(result.candidates[1].reasonCodes.includes("CANDIDATE_DOCUMENT_ID_MISMATCH"));
  assert.ok(result.candidates[1].reasonCodes.includes("CANDIDATE_LOCATOR_OR_QUOTE_MISSING"));
});

test("changed review state cannot be treated as extracted-unverified evidence", () => {
  const { acquisitionReport, extractionReport } = fixture();
  extractionReport.candidates[0].reviewStatus = "verified";
  const result = bindAcquisitionToExtraction({ acquisitionReport, extractionReport });
  assert.equal(result.candidates[0].status, "quarantined");
  assert.ok(result.candidates[0].reasonCodes.includes("CANDIDATE_REVIEW_STATE_INVALID"));
});


test("user-supplied library provenance distinguishes recorded and explicitly unavailable capture time", () => {
  const valid = fixture();
  valid.acquisitionReport.localDocument.sourceCaptureMethod = "user_supplied_library_copy";
  valid.acquisitionReport.localDocument.sourceCaptureTimestamp = "2026-12-18T10:30:00.000Z";
  assert.equal(bindAcquisitionToExtraction(valid).status, "bound_for_review");

  const missingTimestamp = fixture();
  missingTimestamp.acquisitionReport.localDocument.sourceCaptureMethod = "user_supplied_library_copy";
  const rejected = bindAcquisitionToExtraction(missingTimestamp);
  assert.equal(rejected.status, "quarantined");
  assert.ok(rejected.reasonCodes.includes("ACQUISITION_CAPTURE_PROVENANCE_INVALID"));

  const unavailableButDeclared = fixture();
  unavailableButDeclared.acquisitionReport.localDocument.sourceCaptureMethod = "user_supplied_library_copy";
  unavailableButDeclared.acquisitionReport.localDocument.sourceCaptureTimestamp = null;
  unavailableButDeclared.acquisitionReport.localDocument.sourceCaptureTimestampStatus = "not_recorded";
  assert.equal(bindAcquisitionToExtraction(unavailableButDeclared).status, "bound_for_review");

  const unknownMethod = fixture();
  unknownMethod.acquisitionReport.localDocument.sourceCaptureMethod = "unverified_download";
  unknownMethod.acquisitionReport.localDocument.sourceCaptureTimestamp = "2026-12-18T10:30:00.000Z";
  assert.equal(bindAcquisitionToExtraction(unknownMethod).status, "quarantined");
});

test("production extraction engine output binds to the acquisition receipt contract", async () => {
  const { extractEvidenceCandidates } = await import("../scripts/technical-evidence-extraction-engine.mjs");
  const sourceId = "src-test";
  const documentId = "doc-test";
  const sourceUrl = "https://manufacturer.example/manual";
  const text = [
    "Example industrial robot manual",
    "Payload: 8 kg",
    "Repeatability: ±0.02 mm",
    "Maximum speed: 1.5 m/s"
  ].join("\n");
  const extractionReport = extractEvidenceCandidates({
    text,
    documentContentType: "application/pdf",
    documentSha256: hash,
    documentName: "example-manual.pdf",
    documentId,
    sourceUrl,
    sourceId
  });
  const acquisitionReport = {
    acquisitionStatus: "locally_processed_after_reviewer_permission",
    source: { sourceId, evidenceDocumentId: documentId, sourcePageUrl: sourceUrl },
    localDocument: { sha256: hash },
    rightsReview: { processingPermitted: true },
    verification: { factualVerification: "not_performed", catalogMutation: false },
    extraction: extractionReport
  };

  assert.ok(extractionReport.candidates.length >= 3);
  assert.equal(extractionReport.document.pageCount, 1);
  const result = bindAcquisitionToExtraction({ acquisitionReport });
  assert.equal(result.status, "bound_for_review");
  assert.equal(result.candidateCounts.received, extractionReport.candidates.length);
  assert.equal(result.candidateCounts.boundForReview, extractionReport.candidates.length);
  assert.equal(result.candidateCounts.quarantined, 0);
  assert.equal(result.policy.publicationEligible, false);
  assert.ok(result.candidates.every((candidate) => candidate.status === "bound_for_review"));
});
