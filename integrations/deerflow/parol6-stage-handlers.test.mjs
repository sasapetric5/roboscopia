import test from "node:test";
import assert from "node:assert/strict";
import evidencePackage from "../../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import robots from "../../data/robots.json" with { type: "json" };
import { createParol6StageHandlers } from "./parol6-stage-handlers.mjs";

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
