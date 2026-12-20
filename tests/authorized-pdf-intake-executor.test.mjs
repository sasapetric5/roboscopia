import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createAuthorizedPdfIntakeExecutor } from "../scripts/authorized-pdf-intake-executor.mjs";

const pdfBytes = Buffer.from("%PDF-1.4\n% synthetic fixture PDF bytes\n", "ascii");
const pdfSha = createHash("sha256").update(pdfBytes).digest("hex");
const candidate = {
  url: "https://cdn.example.com/manual.pdf",
  sourceId: "src-1234",
  robotsAllowed: true,
};
const makeRegistries = ({ sourceAllowed = true } = {}) => {
  const source = {
    id: "src-1234",
    url: "https://docs.example.com/specs",
    reviewStatus: "verified",
    authorityTier: "manufacturer_primary",
    rights: {
      processingPermitted: sourceAllowed,
      automatedAccessPermitted: sourceAllowed,
      reviewedBy: "synthetic test reviewer",
      reviewedAt: "2026-12-19T00:00:00.000Z",
      basis: "Synthetic permission fixture; not a real grant",
      redistributionPermitted: "unknown",
    },
  };
  const document = {
    id: "doc-example-01",
    canonicalSourceId: "src-1234",
    sourcePageUrl: "https://docs.example.com/specs",
    downloadUrl: candidate.url,
    officialHost: "example.com",
    deliveryHost: "cdn.example.com",
    documentType: "pdf",
    title: "Example Robot Manual",
    revision: "A",
    modelIds: ["model-1"],
    rightsEvidence: {
      documentId: "doc-example-01",
      documentUrl: candidate.url,
      documentSha256: pdfSha,
      url: "https://rights.example.com/permission.pdf",
      sha256: "b".repeat(64),
      locator: "Written permission, section 2",
      evidenceKind: "written_permission",
      licenseId: "MIT",
      permissions: {
        download: true,
        process: true,
        publicDisplay: false,
      },
    },
  };
  const model = {
    id: "model-1",
    model: "Example Robot",
    manufacturerId: "example-maker",
  };
  return {
    sourceRegistry: { sources: [source], records: [model] },
    documentRegistry: { sources: [document] },
  };
};

test("denied source authorization stops before network and persistence", async () => {
  const { sourceRegistry, documentRegistry } = makeRegistries({ sourceAllowed: false });
  let fetchCalls = 0;
  let persistCalls = 0;
  const execute = createAuthorizedPdfIntakeExecutor({
    sourceRegistry,
    documentRegistry,
    fetchImpl: async () => { fetchCalls++; throw new Error("NETWORK_MUST_NOT_RUN"); },
    extractPdfText: async () => "must not parse",
    persistReport: async () => { persistCalls++; return true; },
  });
  const result = await execute(candidate);
  assert.equal(result.status, "held");
  assert.equal(result.networkRequestPerformed, false);
  assert.equal(fetchCalls, 0);
  assert.equal(persistCalls, 0);
});

test("authorized synthetic PDF is downloaded, hash-checked, extracted and bound for review", async () => {
  const { sourceRegistry, documentRegistry } = makeRegistries();
  let fetchCalls = 0;
  let persistCalls = 0;
  let persistedReport;
  const execute = createAuthorizedPdfIntakeExecutor({
    sourceRegistry,
    documentRegistry,
    fetchImpl: async (url) => {
      fetchCalls++;
      assert.equal(String(url), candidate.url);
      return new Response(pdfBytes, {
        status: 200,
        headers: { "content-type": "application/pdf", "content-length": String(pdfBytes.length) },
      });
    },
    extractPdfText: async bytes => {
      assert.equal(createHash("sha256").update(bytes).digest("hex"), pdfSha);
      return "Example Robot Technical Specifications\nMaximum payload: 5 kg\nReach: 850 mm\n";
    },
    persistReport: async report => {
      persistCalls++;
      persistedReport = report;
      return true;
    },
    minIntervalMs: 0,
  });
  const result = await execute(candidate);
  assert.equal(result.status, "bound_for_review");
  assert.equal(result.report.status, "BOUND_FOR_REVIEW");
  assert.equal(result.report.acquisition.sha256, pdfSha);
  assert.equal(fetchCalls, 1);
  assert.equal(persistCalls, 1);
  assert.equal(result.persisted, true);
  assert.equal(persistedReport.status, "BOUND_FOR_REVIEW");
  assert.equal(result.publication, false);
  assert.equal(result.catalogMutation, false);
  assert.equal(result.factualVerification, false);
  assert.equal(result.originalPdfPersisted, false);
});

test("missing PDF parser fails before any network request", () => {
  const { sourceRegistry, documentRegistry } = makeRegistries();
  assert.throws(() => createAuthorizedPdfIntakeExecutor({
    sourceRegistry,
    documentRegistry,
    persistReport: async () => true,
  }), /PDF_TEXT_EXTRACTOR_REQUIRED/);
});
