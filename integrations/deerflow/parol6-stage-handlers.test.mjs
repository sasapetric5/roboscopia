import test from "node:test";
import assert from "node:assert/strict";
import evidencePackage from "../../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import robots from "../../data/robots.json" with { type: "json" };
import { createParol6StageHandlers, createParol6LinuxStageHandlers } from "./parol6-stage-handlers.mjs";

function memoryStore() {
  const values = new Map();
  return {
    async put({ jobId, step, value }) {
      const artifactRef = {
        key: `parol6/${jobId}/${step}/${"a".repeat(64)}.json`,
        sha256: "a".repeat(64), contentType: "application/json", byteSize: 32,
      };
      values.set(`${jobId}:${step}`, structuredClone(value));
      return { created: true, artifactRef };
    },
    async get({ jobId, step }) {
      const value = values.get(`${jobId}:${step}`);
      if (!value) throw new Error("TEST_ARTIFACT_NOT_FOUND");
      return { value: structuredClone(value) };
    },
  };
}

const canonicalSource = robots.sources.find(source => source.id === evidencePackage.document.sourceId);

test("fixed stage handlers quarantine an unapproved PROCESS scope before extraction", async () => {
  const restricted = structuredClone(evidencePackage);
  restricted.rights.operationScope = ["PROCESS", "DOWNLOAD"];
  let extractionCalls = 0;
  const handlers = createParol6StageHandlers({
    evidencePackage: restricted, db: robots, canonicalSource, artifactStore: memoryStore(),
    extractAndAcquire: async () => { extractionCalls++; throw new Error("MUST_NOT_RUN"); },
  });
  const research = await handlers.research({ jobId: "job-denied" });
  assert.equal(research.status, "quarantine");
  assert.equal(research.reasonCode, "PROCESS_RIGHTS_NOT_APPROVED");
  await assert.rejects(handlers.extraction({
    jobId: "job-denied", priorResults: [], signal: undefined,
  }), /PAROL6_PRIOR_ARTIFACT_REF_REQUIRED:research/);
  assert.equal(extractionCalls, 0);
});

test("extraction handler verifies a persisted approved Research artifact and rechecks rights", async () => {
  const store = memoryStore();
  let extractionCalls = 0;
  const handlers = createParol6StageHandlers({
    evidencePackage, db: robots, canonicalSource, artifactStore: store,
    extractAndAcquire: async ({ researchArtifact }) => {
      extractionCalls++;
      assert.equal(researchArtifact.processAuthorization.status, "APPROVED");
      return { extractionReport: {}, acquisitionReport: {} };
    },
  });
  const research = await handlers.research({ jobId: "job-approved" });
  assert.equal(research.status, "passed");
  await assert.rejects(handlers.extraction({
    jobId: "job-approved",
    priorResults: [{ step: "research", artifactRef: research.artifactRef }],
  }), /PAROL6_EXTRACTION_AND_ACQUISITION_REQUIRED/);
  assert.equal(extractionCalls, 1);
});

test("Linux handler composition binds the local executor and rejects a PDF hash mismatch", async () => {
  const store = memoryStore();
  const bytes = Buffer.from("%PDF-1.7\nsynthetic-local-pdf\n", "utf8");
  let intakeReads = 0;
  let textExtractions = 0;
  const handlers = createParol6LinuxStageHandlers({
    evidencePackage, db: robots, canonicalSource, artifactStore: store,
    intakeStore: {
      async readLocalPdf() {
        intakeReads++;
        return { bytes, fileName: evidencePackage.document.localFileName };
      },
    },
    extractPdfText: async () => {
      textExtractions++;
      return "must not be reached";
    },
  });
  const research = await handlers.research({ jobId: "job-linux-adapter" });
  assert.equal(research.status, "passed");
  await assert.rejects(handlers.extraction({
    jobId: "job-linux-adapter",
    priorResults: [{ step: "research", artifactRef: research.artifactRef }],
  }), /PAROL6_LOCAL_PDF_SHA256_MISMATCH/);
  assert.equal(intakeReads, 1);
  assert.equal(textExtractions, 0);
});

test("extraction handler discards a late result after its AbortSignal is cancelled", async () => {
  const store = memoryStore();
  let releaseExtraction;
  let markExtractionStarted;
  const extractionStarted = new Promise(resolve => { markExtractionStarted = resolve; });
  const handlers = createParol6StageHandlers({
    evidencePackage, db: robots, canonicalSource, artifactStore: store,
    extractAndAcquire: async () => {
      markExtractionStarted();
      return new Promise(resolve => { releaseExtraction = resolve; });
    },
  });
  const research = await handlers.research({ jobId: "job-cancelled" });
  const controller = new AbortController();
  const pending = handlers.extraction({
    jobId: "job-cancelled",
    priorResults: [{ step: "research", artifactRef: research.artifactRef }],
    signal: controller.signal,
  });
  await extractionStarted;
  controller.abort("test cancellation");
  releaseExtraction({ extractionReport: {}, acquisitionReport: {} });
  await assert.rejects(pending, /PAROL6_EXTRACTION_CANCELLED/);
  await assert.rejects(store.get({ jobId: "job-cancelled", step: "extraction",
    artifactRef: { key: "parol6/job-cancelled/extraction/" + "a".repeat(64) + ".json",
      sha256: "a".repeat(64), contentType: "application/json", byteSize: 32 } }), /TEST_ARTIFACT_NOT_FOUND/);
});

test("Linux stage factory fails closed when no DeerFlow sandbox extractor is bound", () => {
  assert.throws(
    () => createParol6LinuxStageHandlers({
      evidencePackage, db: robots, canonicalSource, artifactStore: memoryStore(),
      intakeRoot: "/tmp/not-used",
    }),
    /PAROL6_DEERFLOW_SANDBOX_PDF_EXECUTOR_REQUIRED/,
  );
});
