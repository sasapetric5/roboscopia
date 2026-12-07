import test from "node:test";
import assert from "node:assert/strict";
import { processPublicationCandidate } from "../scripts/autonomous-publication-controller.mjs";
import { REQUIRED_PUBLICATION_GATES } from "../scripts/publication-readiness-engine.mjs";

const passingGates = () => Object.fromEntries(REQUIRED_PUBLICATION_GATES.map(name => [name, { status: "passed" }]));
const fixedNow = "2026-12-07T18:00:00.000Z";

test("automatically publishes when every required gate passes without human approval", async () => {
  const events = [];
  const result = await processPublicationCandidate({
    candidateId: "robot-spot", gates: passingGates(), now: fixedNow,
    recordAudit: async event => events.push(event),
    enqueueHumanReview: async item => events.push({ event: "review", ...item }),
    publish: async () => ({ success: true, reference: "catalog:robot-spot", publishedAt: fixedNow }),
  });
  assert.equal(result.decision, "AUTO_PUBLISH");
  assert.equal(result.humanReviewRequired, false);
  assert.equal(result.publicationSucceeded, true);
  assert.equal(result.publicationActionPerformed, true);
  assert.equal(events.filter(event => event.event === "decision").length, 1);
  assert.equal(events.filter(event => event.event === "published").length, 1);
  assert.equal(events.some(event => event.event === "review"), false);
});

test("routes incomplete evidence to human review and never calls publisher", async () => {
  const gates = passingGates();
  gates.facts = { status: "needs_verification", reasonCodes: ["FACT_IDENTITY_UNCLEAR"] };
  let published = false;
  let queued;
  const result = await processPublicationCandidate({
    candidateId: "robot-unclear", gates, now: fixedNow,
    recordAudit: async () => {},
    enqueueHumanReview: async item => { queued = item; },
    publish: async () => { published = true; return { success: true }; },
  });
  assert.equal(result.decision, "HUMAN_REVIEW");
  assert.equal(result.humanReviewRequired, true);
  assert.equal(result.publicationActionPerformed, false);
  assert.equal(queued.decision, "HUMAN_REVIEW");
  assert.equal(queued.decisionId, result.decisionId);
  assert.equal(queued.event, "review_enqueued");
  assert.equal(published, false);
});

test("blocks publication when media rights fail even if all other gates pass", async () => {
  const gates = passingGates();
  gates.media_rights = { status: "failed", reasonCodes: ["ASSET_LICENSE_NOT_GRANTED"] };
  let published = false;
  let queued = false;
  const result = await processPublicationCandidate({
    candidateId: "robot-no-media-rights", gates, now: fixedNow,
    recordAudit: async () => {},
    enqueueHumanReview: async () => { queued = true; },
    publish: async () => { published = true; return { success: true }; },
  });
  assert.equal(result.decision, "BLOCKED");
  assert.equal(result.publicationActionPerformed, false);
  assert.equal(queued, true);
  assert.equal(published, false);
});

test("does not publish if mandatory audit persistence fails", async () => {
  let published = false;
  await assert.rejects(processPublicationCandidate({
    candidateId: "robot-audit-failure", gates: passingGates(), now: fixedNow,
    recordAudit: async () => { throw new Error("audit unavailable"); },
    enqueueHumanReview: async () => {},
    publish: async () => { published = true; return { success: true }; },
  }), /audit unavailable/);
  assert.equal(published, false);
});

test("records publisher failure without claiming publication succeeded", async () => {
  const events = [];
  const result = await processPublicationCandidate({
    candidateId: "robot-publish-failure", gates: passingGates(), now: fixedNow,
    recordAudit: async event => events.push(event),
    enqueueHumanReview: async () => {},
    publish: async () => ({ success: false, reason: "writer unavailable" }),
  });
  assert.equal(result.decision, "PUBLICATION_FAILED");
  assert.equal(result.publicationSucceeded, false);
  assert.equal(result.publicationActionPerformed, false);
  assert.equal(events.at(-1).event, "publication_failed");
});
