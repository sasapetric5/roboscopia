import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { handleAuthorizedPdfIntakeQueue } from "../worker/authorized-pdf-intake-queue.mjs";

const bytes = new TextEncoder().encode("%PDF-1.7\nfixture");
const digest = createHash("sha256").update(bytes).digest("hex");
const jobId = "123e4567-e89b-12d3-a456-426614174000";
const source = {
  id: "src-1234", url: "https://docs.example.test/manual", reviewStatus: "verified",
  authorityTier: "manufacturer_primary",
  rights: { processingPermitted: true, automatedAccessPermitted: true,
    reviewedBy: "fixture-reviewer", reviewedAt: "2026-12-01T00:00:00.000Z",
    basis: "Synthetic test grant only", redistributionPermitted: "unknown" },
};
const document = {
  id: "fixture-pdf", canonicalSourceId: source.id, documentType: "pdf",
  modelIds: ["fixture-model"], title: "Fixture manual", revision: "test",
  sourcePageUrl: "https://docs.example.test/manual",
  downloadUrl: "https://cdn.example.test/manual.pdf",
  officialHost: "example.test", deliveryHost: "cdn.example.test",
  rightsEvidence: {
    documentId: "fixture-pdf", documentUrl: "https://cdn.example.test/manual.pdf",
    documentSha256: digest, url: "https://docs.example.test/license",
    sha256: "b".repeat(64), locator: "Fixture permission record",
    evidenceKind: "test_fixture", licenseId: "CC-BY-4.0",
    permissions: { download: true, process: true },
  },
};
const sourceRegistry = {
  sources: [source],
  records: [{ id: "fixture-model", model: "FixtureBot", manufacturerId: "fixture-maker" }],
};
const documentRegistry = { sources: [document] };
const candidate = { url: document.downloadUrl, sourceId: source.id, robotsAllowed: true };

test("Worker queue commits the durable PDF report before the terminal result and acknowledges", async () => {
  const calls = [];
  let savedReport;
  let savedSummary;
  const stub = {
    async fetch(url, init) {
      const path = new URL(url).pathname;
      const body = JSON.parse(init.body);
      calls.push(path);
      if (path === "/job/pdf-intake-claim") {
        return Response.json({ ok: true, claimed: true, claimVersion: 1,
          state: { sourceId: source.id, documentId: document.id } });
      }
      if (path === "/job/pdf-intake-report") {
        savedReport = body.report;
        return Response.json({ ok: true, duplicate: false });
      }
      if (path === "/job/pdf-intake-result") {
        savedSummary = body.summary;
        return Response.json({ ok: true, duplicate: false });
      }
      return Response.json({ ok: false, code: "UNEXPECTED_LEDGER_ROUTE" }, { status: 404 });
    },
  };
  const env = { ROBO_SPIDER_LEDGER: {
    idFromName: value => value,
    get: value => { assert.equal(value, "job:" + jobId); return stub; },
  } };
  const message = {
    body: { schemaVersion: 1, kind: "authorized_pdf_intake", jobId, candidate },
    attempts: 1, acked: false, retried: false,
    ack() { this.acked = true; },
    retry() { this.retried = true; },
  };
  await handleAuthorizedPdfIntakeQueue({ messages: [message] }, {
    env, sourceRegistry, documentRegistry,
    fetchImpl: async () => new Response(bytes, { status: 200, headers: {
      "content-type": "application/pdf", "content-length": String(bytes.length),
    } }),
    parser: async () => ({ pages: [{ pageNumber: 1, text: "FixtureBot\nPayload: 5 kg" }], pageCount: 1 }),
    now: () => "2026-12-20T00:00:00.000Z",
  });
  assert.deepEqual(calls, ["/job/pdf-intake-claim", "/job/pdf-intake-report", "/job/pdf-intake-result"]);
  assert.equal(savedReport.documentSha256, digest);
  assert.equal(savedReport.candidateCount, 1);
  assert.equal(savedReport.candidates[0].evidenceLocator.page, 1);
  assert.equal(savedReport.candidates[0].reviewStatus, "extracted_unverified");
  assert.equal(savedSummary.status, "completed");
  assert.equal(savedSummary.reportPersisted, true);
  assert.equal(savedSummary.documentSha256, digest);
  assert.equal(savedSummary.candidateCount, 1);
  assert.equal(savedSummary.publication, false);
  assert.equal(savedSummary.catalogMutation, false);
  assert.equal(message.acked, true);
  assert.equal(message.retried, false);
});
