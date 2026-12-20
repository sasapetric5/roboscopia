import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runVerifiedPdfToEvidencePipeline } from "../scripts/verified-pdf-to-evidence-pipeline.mjs";

const bytes = Buffer.from("%PDF-1.4\nfixture-pdf-bytes\n%%EOF");
const digest = createHash("sha256").update(bytes).digest("hex");
const url = "https://maker.example/robot-a-manual.pdf";

function fixture({ process = true, download = true, rightsHash = digest, modelIds = ["robot-a"] } = {}) {
  const source = {
    id: "src-a", url, canonicalUrl: url, authorityTier: "manufacturer_primary", reviewStatus: "verified",
    rights: { processingPermitted: true, automatedAccessPermitted: true, redistributionPermitted: "not_permitted",
      reviewedBy: "rights-reviewer", reviewedAt: "2026-12-01T00:00:00.000Z", basis: "Exact-document permission review" },
  };
  const document = {
    id: "doc-a", canonicalSourceId: source.id, documentType: "pdf", sourcePageUrl: url,
    downloadUrl: url, officialHost: "maker.example", title: "Robot A manual", revision: "Rev A",
    modelIds,
    rightsEvidence: {
      documentId: "doc-a", documentUrl: url, documentSha256: rightsHash,
      url: "https://maker.example/legal/robot-a", sha256: "a".repeat(64),
      locator: "License section 2", evidenceKind: "official_license_text", licenseId: "CC-BY-4.0",
      permissions: { download, process },
    },
  };
  const sourceRegistry = { sources: [source], records: [
    { id: "robot-a", model: "Robot A", manufacturerId: "maker-a" },
  ] };
  const documentRegistry = { policy: {}, sources: [document] };
  const candidate = { url, host: "maker.example", sourceId: source.id, documentId: document.id, robotsAllowed: true };
  const fetchImpl = async () => new Response(bytes, { headers: { "content-type": "application/pdf" } });
  const extractPdfText = async received => {
    assert.equal(received.toString(), bytes.toString());
    return "Robot A specifications\nPayload: 5 kg\nMaximum speed: 1.2 m/s";
  };
  return { candidate, sourceRegistry, documentRegistry, fetchImpl, extractPdfText };
}

test("runs exact registered PDF through DOWNLOAD, PROCESS, parser and provenance binding", async () => {
  const f = fixture();
  const result = await runVerifiedPdfToEvidencePipeline({ ...f, now: () => "2026-12-20T06:00:00.000Z", minIntervalMs: 0 });
  assert.equal(result.status, "BOUND_FOR_REVIEW");
  assert.equal(result.acquisition.sha256, digest);
  assert.equal(result.extraction.candidateCount, 2);
  assert.equal(result.binding.candidateCounts.boundForReview, 2);
  assert.equal(result.policy.publicationEligible, false);
  assert.equal(result.policy.catalogMutationAllowed, false);
});

test("PROCESS denial occurs after download authorization but before parser execution", async () => {
  const f = fixture({ process: false });
  let parserCalls = 0;
  await assert.rejects(() => runVerifiedPdfToEvidencePipeline({
    ...f, extractPdfText: async () => { parserCalls++; return "Payload: 5 kg"; },
    now: () => "2026-12-20T06:00:00.000Z", minIntervalMs: 0,
  }), /PROCESS_RIGHTS_DENIED/);
  assert.equal(parserCalls, 0);
});

test("PROCESS rights bound to another document hash are rejected before parsing", async () => {
  const f = fixture({ rightsHash: "b".repeat(64) });
  let parserCalls = 0;
  await assert.rejects(() => runVerifiedPdfToEvidencePipeline({
    ...f, extractPdfText: async () => { parserCalls++; return "Payload: 5 kg"; },
    now: () => "2026-12-20T06:00:00.000Z", minIntervalMs: 0,
  }), /PROCESS_RIGHTS_DENIED_DOCUMENT_CONTENT_HASH_MISMATCH/);
  assert.equal(parserCalls, 0);
});

test("DOWNLOAD denial prevents the document network request", async () => {
  const f = fixture({ download: false });
  let requests = 0;
  await assert.rejects(() => runVerifiedPdfToEvidencePipeline({
    ...f, fetchImpl: async () => { requests++; return new Response(bytes); },
    now: () => "2026-12-20T06:00:00.000Z", minIntervalMs: 0,
  }), /RIGHTS_DECISION_DENIED/);
  assert.equal(requests, 0);
});

test("ambiguous model identity is quarantined before download", async () => {
  const f = fixture({ modelIds: ["robot-a", "robot-a"] });
  let requests = 0;
  await assert.rejects(() => runVerifiedPdfToEvidencePipeline({
    ...f, fetchImpl: async () => { requests++; return new Response(bytes); },
    now: () => "2026-12-20T06:00:00.000Z", minIntervalMs: 0,
  }), /DOCUMENT_MODEL_IDENTITY_NOT_UNIQUE/);
  assert.equal(requests, 0);
});

test("parser output without candidates remains quarantined", async () => {
  const f = fixture();
  const result = await runVerifiedPdfToEvidencePipeline({
    ...f, extractPdfText: async () => "No labelled technical values here.",
    now: () => "2026-12-20T06:00:00.000Z", minIntervalMs: 0,
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.binding.policy.automaticApproval, false);
  assert.equal(result.policy.publicationEligible, false);
});


test("missing runtime parser fails before any PDF network request", async () => {
  const f = fixture();
  let requests = 0;
  await assert.rejects(() => runVerifiedPdfToEvidencePipeline({
    ...f, extractPdfText: undefined,
    fetchImpl: async () => { requests++; return new Response(bytes); },
    now: () => "2026-12-20T06:00:00.000Z", minIntervalMs: 0,
  }), /PDF_TEXT_EXTRACTOR_REQUIRED/);
  assert.equal(requests, 0);
});
