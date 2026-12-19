import test from "node:test";
import assert from "node:assert/strict";
import { buildDocumentIntakeReadiness } from "../scripts/document-intake-readiness.mjs";

const source = (overrides = {}) => ({
  id: "src-0001",
  url: "https://maker.example/manual.pdf",
  domain: "maker.example",
  reviewStatus: "verified",
  rights: { processingPermitted: true, automatedAccessPermitted: true },
  ...overrides
});
const document = (overrides = {}) => ({
  id: "doc-0001",
  canonicalSourceId: "src-0001",
  modelIds: ["robot-1"],
  sourcePageUrl: "https://maker.example/manual.pdf",
  downloadUrl: "https://maker.example/manual.pdf",
  officialHost: "maker.example",
  acquisition: { status: "not_acquired", processingPermission: true },
  rightsEvidence: { documentUrl: "https://maker.example/manual.pdf" },
  ...overrides
});
const registry = (overrides = {}) => ({
  policy: { networkAutomation: true, scraping: false, automaticPdfDownload: true },
  sources: [document()],
  ...overrides
});

test("blocks network intake when canonical document policy disables automation", () => {
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: { sources: [source()] },
    documentRegistry: registry({ policy: { networkAutomation: false, scraping: false, automaticPdfDownload: false } })
  });
  assert.equal(report.items[0].status, "BLOCKED_BY_ACQUISITION_POLICY");
  assert.equal(report.policy.networkRequestsMade, false);
});

test("quarantines a source page that is not exactly bound to the canonical source URL", () => {
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: { sources: [source()] },
    documentRegistry: registry({ sources: [document({ sourcePageUrl: "https://maker.example/other.pdf" })] })
  });
  assert.equal(report.items[0].status, "QUARANTINED_REGISTRY_BINDING");
  assert.ok(report.items[0].reasonCodes.includes("SOURCE_PAGE_URL_NOT_EXACTLY_REGISTERED"));
});

test("quarantines a document with no canonical source record", () => {
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: { sources: [] },
    documentRegistry: registry()
  });
  assert.equal(report.items[0].status, "QUARANTINED_REGISTRY_BINDING");
  assert.ok(report.items[0].reasonCodes.includes("CANONICAL_SOURCE_NOT_FOUND"));
});

test("does not infer download permission from a verified source without exact rights evidence", () => {
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: { sources: [source()] },
    documentRegistry: registry({ sources: [document({ rightsEvidence: null })] })
  });
  assert.equal(report.items[0].status, "BLOCKED_RIGHTS_CLEARANCE");
});

test("marks an exactly authorized document as ready for the existing authorization gate", () => {
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: { sources: [source()] },
    documentRegistry: registry()
  });
  assert.equal(report.items[0].status, "READY_FOR_AUTHORIZED_ACQUISITION");
  assert.equal(report.policy.downloadsPerformed, false);
  assert.equal(report.policy.rightsGranted, false);
});

test("reuses already processed documents without scheduling a re-download", () => {
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: { sources: [source()] },
    documentRegistry: registry({ sources: [document({ acquisition: { status: "processed" } })] })
  });
  assert.equal(report.items[0].status, "ALREADY_PROCESSED_NO_REDOWNLOAD");
});

test("keeps HTML-only sources metadata-only when no download target exists", () => {
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: { sources: [source()] },
    documentRegistry: registry({ sources: [document({ downloadUrl: null })] })
  });
  assert.equal(report.items[0].status, "METADATA_ONLY_NO_DOWNLOAD_TARGET");
});
