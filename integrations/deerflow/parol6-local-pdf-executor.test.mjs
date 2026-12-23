import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import evidencePackage from "../../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import robots from "../../data/robots.json" with { type: "json" };
import { createParol6LocalPdfExecutor } from "./parol6-local-pdf-executor.mjs";

const canonicalSource = robots.sources.find(source => source.id === evidencePackage.document.sourceId);
const bytes = Buffer.from("%PDF-1.7\nsynthetic-local-pdf\n", "utf8");

function dependencies(pkg = evidencePackage, overrides = {}) {
  let reads = 0;
  let extracts = 0;
  let lastExtractOptions = null;
  const { extractPdfText: customExtractPdfText, ...otherOverrides } = overrides;
  const executor = createParol6LocalPdfExecutor({
    evidencePackage: pkg,
    db: robots,
    canonicalSource,
    intakeStore: {
      async readLocalPdf() {
        reads++;
        return { bytes, fileName: pkg.document.localFileName };
      },
    },
    ...otherOverrides,
    extractPdfText: async (...args) => {
      extracts++;
      lastExtractOptions = args[1];
      return customExtractPdfText ? customExtractPdfText(...args) : "synthetic text";
    },
  });
  return { executor, get reads() { return reads; }, get extracts() { return extracts; },
    get lastExtractOptions() { return lastExtractOptions; } };
}

test("local PDF executor rejects a hash mismatch before invoking the text extractor", async () => {
  const calls = dependencies();
  await assert.rejects(
    calls.executor({ jobId: "job-hash-mismatch", sourceId: evidencePackage.document.sourceId }),
    /PAROL6_LOCAL_PDF_SHA256_MISMATCH/,
  );
  assert.equal(calls.reads, 1);
  assert.equal(calls.extracts, 0);
});

test("local PDF executor rejects an unapproved PROCESS scope before reading the local document", async () => {
  const restricted = structuredClone(evidencePackage);
  restricted.rights.operationScope = ["DOWNLOAD"];
  const calls = dependencies(restricted);
  await assert.rejects(
    calls.executor({ jobId: "job-process-denied", sourceId: restricted.document.sourceId }),
    /PAROL6_PROCESS_RIGHTS_NOT_APPROVED/,
  );
  assert.equal(calls.reads, 0);
  assert.equal(calls.extracts, 0);
});

test("local PDF executor refuses a caller-selected source or malformed job identity", async () => {
  const calls = dependencies();
  await assert.rejects(
    calls.executor({ jobId: "../outside", sourceId: evidencePackage.document.sourceId }),
    /PAROL6_LOCAL_PDF_EXECUTOR_JOB_SOURCE_INVALID/,
  );
  await assert.rejects(
    calls.executor({ jobId: "job-wrong-source", sourceId: "src-other" }),
    /PAROL6_LOCAL_PDF_EXECUTOR_JOB_SOURCE_INVALID/,
  );
  assert.equal(calls.reads, 0);
  assert.equal(calls.extracts, 0);
});

test("local PDF executor produces a scoped receipt after exact identity and page-count checks", async () => {
  const actualSha = createHash("sha256").update(bytes).digest("hex");
  const matchingPackage = structuredClone(evidencePackage);
  matchingPackage.document.sha256 = actualSha;
  matchingPackage.rights.licenseEvidence.documentSha256 = actualSha;
  const calls = dependencies(matchingPackage, {
    extractPdfText: async () => Array.from({ length: matchingPackage.document.pageCount }, (_, index) => "PAROL6 manual page " + (index + 1)).join("\f"),
  });
  const result = await calls.executor({
    jobId: "job-valid-local-pdf",
    sourceId: matchingPackage.document.sourceId,
  });
  assert.equal(result.acquisitionReport.acquisitionStatus, "locally_processed_after_reviewer_permission");
  assert.equal(result.acquisitionReport.localDocument.sha256, actualSha);
  assert.equal(result.acquisitionReport.localDocument.pageCount, matchingPackage.document.pageCount);
  assert.equal(result.acquisitionReport.verification.catalogMutation, false);
  assert.equal(result.extractionReport.policy.pdfDownloaded, false);
  assert.equal(calls.reads, 1);
  assert.equal(calls.extracts, 1);
  assert.equal(calls.lastExtractOptions.jobId, "job-valid-local-pdf");
  assert.equal(calls.lastExtractOptions.sourceId, matchingPackage.document.sourceId);
  assert.equal(calls.lastExtractOptions.documentId, matchingPackage.id);
  assert.equal(calls.lastExtractOptions.sha256, actualSha);
  assert.equal(calls.lastExtractOptions.pageCount, matchingPackage.document.pageCount);
});
