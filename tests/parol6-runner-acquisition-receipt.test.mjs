import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildParol6AcquisitionReceipt } from "../scripts/run-parol6-evidence-pipeline.mjs";

test("runner creates an exact-hash receipt without inventing historical capture time", async () => {
  const evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const canonicalSource = db.sources.find((source) => source.id === evidencePackage.document.sourceId);
  const processedAt = "2026-12-19T12:00:00.000Z";
  const extractionReport = { document: { sha256: evidencePackage.document.sha256, pageCount: evidencePackage.document.pageCount }, candidates: [], policy: {} };
  const receipt = buildParol6AcquisitionReceipt({
    evidencePackage, canonicalSource, actualSha256: evidencePackage.document.sha256,
    byteSize: evidencePackage.document.byteSize, pageCount: evidencePackage.document.pageCount,
    extractionReport, processedAt,
  });
  assert.equal(receipt.acquisitionStatus, "locally_processed_after_reviewer_permission");
  assert.equal(receipt.source.sourceId, evidencePackage.document.sourceId);
  assert.equal(receipt.source.evidenceDocumentId, evidencePackage.id);
  assert.equal(receipt.localDocument.sha256, evidencePackage.document.sha256);
  assert.equal(receipt.localDocument.sourceCaptureMethod, "user_supplied_library_copy");
  assert.equal(receipt.localDocument.sourceCaptureTimestamp, null);
  assert.equal(receipt.localDocument.sourceCaptureTimestampStatus, "not_recorded");
  assert.equal(receipt.localDocument.processedAt, processedAt);
  assert.equal(receipt.rightsReview.processingPermitted, true);
  assert.equal(receipt.verification.factualVerification, "not_performed");
  assert.equal(receipt.verification.catalogMutation, false);
});

test("runner refuses to issue a receipt for a hash or source identity mismatch", async () => {
  const evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const canonicalSource = db.sources.find((source) => source.id === evidencePackage.document.sourceId);
  const args = { evidencePackage, canonicalSource, actualSha256: evidencePackage.document.sha256, byteSize: evidencePackage.document.byteSize, pageCount: evidencePackage.document.pageCount, extractionReport: { document: {}, candidates: [] } };
  assert.throws(() => buildParol6AcquisitionReceipt({ ...args, actualSha256: "0".repeat(64) }), /identity is incomplete or mismatched/);
  assert.throws(() => buildParol6AcquisitionReceipt({ ...args, canonicalSource: { ...canonicalSource, id: "wrong-source" } }), /identity is incomplete or mismatched/);
});
