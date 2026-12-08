import test from "node:test";
import assert from "node:assert/strict";
import { runAutonomousPublication } from "../scripts/autonomous-publication-orchestrator.mjs";

const candidate = {
  id: "robot-spot",
  claims: [{ claimId: "claim-1", modelId: "spot", sourceId: "src-1", sourceUrl: "https://maker.example/spec" }],
  mediaAssets: [{ id: "asset-1", documentId: "doc-1", sourceId: "src-1", sha256: "a".repeat(64) }],
};
const sourceVerificationReport = {
  claims: [{ claimId: "claim-1", sourceId: "src-1", outcome: "supported", evidenceLocator: "p. 4, Payload", reviewedBy: "reviewer", reviewedAt: "2026-12-01T10:00:00.000Z" }],
  sources: [{ sourceId: "src-1", sourceReviewStatus: "verified" }],
};
const matchingReport = {
  policy: { catalogMutated: false, automaticApproval: false },
  matches: [{
    claimId: "claim-1", status: "value_match_unverified", valueComparison: "equal",
    identity: { sameModel: true, sameSourceId: true },
    evidence: { exactMatch: true, modelId: "spot", sourceId: "src-1", documentSha256: "b".repeat(64), evidenceQuote: "Payload up to 14 kg", evidenceLocator: "p. 4, Payload" },
  }],
};
const rightsDecisions = [{
  assetId: "asset-1", operation: "PUBLIC_DISPLAY",
  decision: { status: "APPROVED", operation: "PUBLIC_DISPLAY", evidence: { assetId: "asset-1", documentId: "doc-1", evidenceSha256: "a".repeat(64) } },
}];
const qualityGates = Object.fromEntries(["content", "publication_rights", "seo", "internal_links", "external_sources", "security", "duplicates", "freshness"].map(name => [name, { status: "passed" }]));
const callbacks = () => {
  const events = [];
  return {
    events,
    recordAudit: async event => events.push(event),
    enqueueQuarantine: async item => events.push({ event: "quarantine", ...item }),
  };
};

test("runs all eleven gates and automatically publishes when all verified reports pass", async () => {
  const state = callbacks();
  const result = await runAutonomousPublication({
    candidate, sourceVerificationReport, matchingReport, rightsDecisions, qualityGates,
    ...state,
    publish: async () => ({ success: true, reference: "catalog:robot-spot" }),
    now: "2026-12-07T19:00:00.000Z",
  });
  assert.equal(result.gateReport.gates.facts.status, "passed");
  assert.equal(result.gateReport.gates.media_rights.status, "passed");
  assert.equal(result.gateReport.gates.publication_rights.status, "passed");
  assert.equal(result.publication.decision, "AUTO_PUBLISH");
  assert.equal(result.publication.publicationSucceeded, true);
  assert.equal(state.events.some(event => event.event === "candidate_quarantined"), false);
});

test("keeps new claims out of publication until evidence is supported", async () => {
  const state = callbacks();
  const pending = structuredClone(sourceVerificationReport);
  pending.claims[0].outcome = "pending";
  let published = false;
  const result = await runAutonomousPublication({
    candidate, sourceVerificationReport: pending, matchingReport, rightsDecisions, qualityGates,
    ...state,
    publish: async () => { published = true; return { success: true }; },
    now: "2026-12-07T19:00:00.000Z",
  });
  assert.equal(result.publication.decision, "QUARANTINED");
  assert.equal(result.publication.publicationActionPerformed, false);
  assert.equal(published, false);
  assert.equal(state.events.some(event => event.event === "candidate_quarantined"), true);
});

test("keeps a rights failure blocked end to end", async () => {
  const state = callbacks();
  let published = false;
  const result = await runAutonomousPublication({
    candidate, sourceVerificationReport, matchingReport, rightsDecisions: [], qualityGates,
    ...state,
    publish: async () => { published = true; return { success: true }; },
    now: "2026-12-07T19:00:00.000Z",
  });
  assert.equal(result.publication.decision, "BLOCKED");
  assert.equal(published, false);
});

test("passes exact media operation-scope decisions into the publication gate", async () => {
  const state = callbacks();
  let published = false;
  const result = await runAutonomousPublication({
    candidate, sourceVerificationReport, matchingReport, qualityGates,
    mediaOperationDecisions: [{
      operation: "commercial_display", status: "APPROVED",
      asset: { assetId: "asset-1", documentId: "doc-1", sha256: "a".repeat(64) },
    }],
    ...state,
    publish: async () => { published = true; return { success: true }; },
    now: "2026-12-08T05:00:00.000Z",
  });
  assert.equal(result.gateReport.gates.media_rights.status, "passed");
  assert.equal(result.publication.decision, "AUTO_PUBLISH");
  assert.equal(published, true);
});
