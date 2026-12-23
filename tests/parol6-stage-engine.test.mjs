import test from "node:test";
import assert from "node:assert/strict";
import evidencePackage from "../data/evidence-packages/source-robotics-parol6-release1-2026-a.json" with { type: "json" };
import robots from "../data/robots.json" with { type: "json" };
import {
  runParol6ResearchStage,
  runParol6ExtractionStage,
} from "../scripts/parol6-stage-engine.mjs";

const db = robots;
const canonicalSource = db.sources.find(source => source.id === evidencePackage.document.sourceId);
const now = "2026-12-23T12:00:00.000Z";

test("Research stage authorizes PROCESS before Extraction can accept an artifact", () => {
  const research = runParol6ResearchStage({ evidencePackage, db, canonicalSource, now });
  assert.equal(research.status, "passed");
  assert.equal(research.artifact.processAuthorization.operation, "PROCESS");
  assert.equal(research.artifact.processAuthorization.status, "APPROVED");

  assert.throws(() => runParol6ExtractionStage({
    evidencePackage, extractionReport: {}, acquisitionReport: {},
  }), /PROCESS_AUTHORIZATION_REQUIRED_BEFORE_EXTRACTION/);
});

test("Research stage quarantines a package whose PROCESS scope is not approved", () => {
  const restricted = structuredClone(evidencePackage);
  restricted.rights.operationScope = ["PROCESS", "DOWNLOAD"];
  const research = runParol6ResearchStage({
    evidencePackage: restricted, db, canonicalSource, now,
  });
  assert.equal(research.status, "quarantine");
  assert.equal(research.reasonCode, "PROCESS_RIGHTS_NOT_APPROVED");
  assert.equal(research.artifact.processDecision.status === "APPROVED", false);
});
