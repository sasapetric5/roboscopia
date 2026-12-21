import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createWorkerAuthorizedPdfIntakeExecutor } from "../worker/authorized-pdf-intake-executor.mjs";

const bytes = new TextEncoder().encode("%PDF-1.7\nfixture");
const digest = value => createHash("sha256").update(value).digest("hex");
const jobId = "123e4567-e89b-12d3-a456-426614174000";
function fixtures(expectedHash = digest(bytes)) {
  const source = {
    id: "src-1234", url: "https://docs.example.test/manual", reviewStatus: "verified", authorityTier: "manufacturer_primary",
    rights: { processingPermitted: true, automatedAccessPermitted: true,
      reviewedBy: "fixture-reviewer", reviewedAt: "2026-12-01T00:00:00.000Z",
      basis: "Synthetic test grant only", redistributionPermitted: "unknown" },
  };
  const document = {
    id: "fixture-pdf", canonicalSourceId: source.id, documentType: "pdf",
    modelIds: ["fixture-model"], title: "Fixture manual", revision: "test",
    sourcePageUrl: "https://docs.example.test/manual", downloadUrl: "https://cdn.example.test/manual.pdf",
    officialHost: "example.test", deliveryHost: "cdn.example.test",
    rightsEvidence: {
      documentId: "fixture-pdf", documentUrl: "https://cdn.example.test/manual.pdf",
      documentSha256: expectedHash, url: "https://docs.example.test/license",
      sha256: "b".repeat(64), locator: "Fixture permission record",
      evidenceKind: "test_fixture", licenseId: "CC-BY-4.0",
      permissions: { download: true, process: true },
    },
  };
  const model = { id: "fixture-model", model: "FixtureBot", manufacturerId: "fixture-maker" };
  return {
    sourceRegistry: { sources: [source], records: [model] },
    documentRegistry: { sources: [document] },
    candidate: { url: document.downloadUrl, sourceId: source.id, robotsAllowed: true },
  };
}
const response = (body, status = 200, headers = {}) => new Response(body, { status, headers });
const parser = async () => ({ pages: [{ pageNumber: 1, text: "FixtureBot\nPayload: 5 kg" }], pageCount: 1 });

test("complete authorized Worker path hashes, rechecks PROCESS, extracts page locators and persists unverified candidates", async () => {
  const fixture = fixtures();
  let persisted;
  const batches = [];
  const execute = createWorkerAuthorizedPdfIntakeExecutor({
    ...fixture, parser, persistIntelligenceBatch: async batch => { batches.push(batch); return true; }, now: () => "2026-12-20T00:00:00.000Z",
    fetchImpl: async () => response(bytes, 200, { "content-type": "application/pdf", "content-length": String(bytes.length) }),
    persistReport: async report => { persisted = report; return true; },
    persistIntelligenceBatch: async () => true,
  });
  const result = await execute(fixture.candidate, { jobId, claimVersion: 3 });
  assert.equal(result.status, "bound_for_review");
  assert.equal(result.persisted, true);
  assert.equal(persisted.documentSha256, digest(bytes));
  assert.equal(result.report.documentSha256, digest(bytes));
  assert.equal(result.report.candidateCount, persisted.candidates.length);
  assert.equal(result.report.binding.candidateCount, persisted.candidates.length);
  assert.equal(result.report.acquisition.sha256, digest(bytes));
  assert.equal(persisted.candidates[0].evidenceLocator.page, 1);
  assert.equal(persisted.candidates[0].reviewStatus, "extracted_unverified");
  assert.equal(persisted.policy.factualVerification, false);
  assert.equal(persisted.policy.catalogMutation, false);
  assert.equal(persisted.policy.publication, false);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].batchId, "fixture-pdf:p1-1");
  assert.equal(batches[0].pages[0].text, "FixtureBot\nPayload: 5 kg");
});

test("unapproved source rights are held before any network request", async () => {
  const fixture = fixtures();
  fixture.sourceRegistry.sources[0].rights.processingPermitted = false;
  let fetched = false;
  const execute = createWorkerAuthorizedPdfIntakeExecutor({
    ...fixture, parser, fetchImpl: async () => { fetched = true; return response(bytes); },
    persistReport: async () => true, persistIntelligenceBatch: async () => true,
  });
  const result = await execute(fixture.candidate, { jobId, claimVersion: 1 });
  assert.equal(result.status, "held");
  assert.equal(fetched, false);
});

test("cross-host redirects are rejected and no report is persisted", async () => {
  const fixture = fixtures();
  let persisted = false;
  const execute = createWorkerAuthorizedPdfIntakeExecutor({
    ...fixture, parser, fetchImpl: async () => response(null, 302, { location: "https://evil.example/file.pdf" }),
    persistReport: async () => { persisted = true; return true; }, persistIntelligenceBatch: async () => true,
  });
  await assert.rejects(execute(fixture.candidate, { jobId, claimVersion: 1 }), { code: "PDF_UNSAFE_REDIRECT" });
  assert.equal(persisted, false);
});

test("SHA mismatch prevents parsing and persistence", async () => {
  const fixture = fixtures("c".repeat(64));
  let parsed = false;
  let persisted = false;
  const execute = createWorkerAuthorizedPdfIntakeExecutor({
    ...fixture, parser: async () => { parsed = true; return { pages: [] }; },
    fetchImpl: async () => response(bytes, 200, { "content-type": "application/pdf" }),
    persistReport: async () => { persisted = true; return true; },
    persistIntelligenceBatch: async () => true,
  });
  await assert.rejects(execute(fixture.candidate, { jobId, claimVersion: 1 }), { code: "PDF_SHA256_MISMATCH" });
  assert.equal(parsed, false);
  assert.equal(persisted, false);
});

test("oversized declared response is rejected before body consumption", async () => {
  const fixture = fixtures();
  const execute = createWorkerAuthorizedPdfIntakeExecutor({
    ...fixture, parser,
    fetchImpl: async () => response(bytes, 200, { "content-length": String(4 * 1024 * 1024 + 1) }),
    persistReport: async () => true,
    persistIntelligenceBatch: async () => true,
  });
  await assert.rejects(execute(fixture.candidate, { jobId, claimVersion: 1 }), { code: "PDF_SIZE_OUT_OF_BOUNDS" });
});

test("empty extraction is held instead of completing an empty evidence report", async () => {
  const fixture = fixtures();
  let persisted = false;
  const execute = createWorkerAuthorizedPdfIntakeExecutor({
    ...fixture,
    parser: async () => ({ pages: [{ pageNumber: 1, text: "FixtureBot\nNo technical values here" }], pageCount: 1 }),
    fetchImpl: async () => response(bytes, 200, { "content-type": "application/pdf" }),
    persistReport: async () => { persisted = true; return true; },
    persistIntelligenceBatch: async () => true,
  });
  const result = await execute(fixture.candidate, { jobId, claimVersion: 1 });
  assert.equal(result.status, "held");
  assert.deepEqual(result.handoff.reasonCodes, ["PDF_NO_EVIDENCE_CANDIDATES"]);
  assert.equal(persisted, false);
});

test("candidate count above the report budget is held without silently truncating candidates", async () => {
  const fixture = fixtures();
  let persisted = false;
  const execute = createWorkerAuthorizedPdfIntakeExecutor({
    ...fixture,
    parser: async () => ({ pages: [{ pageNumber: 1, text: "FixtureBot\n" + Array(101).fill("Payload: 5 kg").join("\n") }], pageCount: 1 }),
    fetchImpl: async () => response(bytes, 200, { "content-type": "application/pdf" }),
    persistReport: async () => { persisted = true; return true; },
    persistIntelligenceBatch: async () => true,
  });
  const result = await execute(fixture.candidate, { jobId, claimVersion: 1 });
  assert.equal(result.status, "held");
  assert.deepEqual(result.handoff.reasonCodes, ["PDF_EVIDENCE_CANDIDATE_LIMIT_EXCEEDED"]);
  assert.equal(persisted, false);
});
