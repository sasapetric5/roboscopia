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
    enqueueQuarantine: async item => events.push({ event: "quarantine", ...item }),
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

test("quarantines incomplete evidence without requiring human review", async () => {
  const gates = passingGates();
  gates.facts = { status: "needs_verification", reasonCodes: ["FACT_IDENTITY_UNCLEAR"] };
  let published = false;
  let queued = false;
  const result = await processPublicationCandidate({
    candidateId: "robot-unclear", gates, now: fixedNow,
    recordAudit: async () => {},
    enqueueQuarantine: async item => { queued = item.decision === "QUARANTINED" && item.releaseEligible === true; },
    publish: async () => { published = true; return { success: true }; },
  });
  assert.equal(result.decision, "QUARANTINED");
  assert.equal(result.humanReviewRequired, false);
  assert.equal(result.publicationActionPerformed, false);
  assert.equal(queued, true);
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
    enqueueQuarantine: async () => { queued = true; },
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
    enqueueQuarantine: async () => {},
    publish: async () => { published = true; return { success: true }; },
  }), /audit unavailable/);
  assert.equal(published, false);
});

test("records publisher failure without claiming publication succeeded", async () => {
  const events = [];
  let quarantined = false;
  const result = await processPublicationCandidate({
    candidateId: "robot-publish-failure", gates: passingGates(), now: fixedNow,
    recordAudit: async event => events.push(event),
    enqueueQuarantine: async () => { quarantined = true; },
    publish: async () => ({ success: false, reason: "writer unavailable" }),
  });
  assert.equal(result.decision, "PUBLICATION_FAILED");
  assert.equal(result.publicationAttempted, true);
  assert.equal(result.publicationSucceeded, false);
  assert.equal(result.publicationActionPerformed, false);
  assert.equal(result.publicationError, "writer unavailable");
  assert.equal(quarantined, false);
  assert.equal(events.filter(event => event.event === "decision").length, 1);
  assert.equal(events.some(event => event.event === "published"), false);
  assert.equal(events.at(-1).event, "publication_failed");
  assert.equal(events.at(-1).publicationSucceeded, false);
});

test("offers owner review when rights pass despite a non-rights hard blocker", async () => {
  const gates = passingGates();
  gates.facts = { status: "failed", reasonCodes: ["MODEL_IDENTITY_CONFLICT"] };
  let queued;
  let published = false;
  const result = await processPublicationCandidate({
    candidateId: "robot-facts-conflict", gates, now: fixedNow,
    recordAudit: async () => {},
    enqueueQuarantine: async item => { queued = item; },
    publish: async () => { published = true; return { success: true }; },
  });
  assert.equal(result.decision, "BLOCKED");
  assert.equal(queued.releaseEligible, true);
  assert.equal(queued.quarantineClass, "reviewable");
  assert.equal(queued.ownerReview.available, true);
  assert.equal(queued.ownerReview.publicationApproval, false);
  assert.equal(queued.ownerReview.legalGate, "publication_rights");
  assert.equal(queued.ownerReview.blockerCount, 1);
  assert.equal(published, false);
});

test("never offers owner review when publication rights are not passed", async () => {
  for (const status of ["needs_verification", "failed", "quarantine"]) {
    const gates = passingGates();
    gates.media_rights = { status, reasonCodes: ["RIGHTS_NOT_CLEARED"] };
    let queued;
    await processPublicationCandidate({
      candidateId: "robot-rights-" + status, gates, now: fixedNow,
      recordAudit: async () => {},
      enqueueQuarantine: async item => { queued = item; },
      publish: async () => ({ success: true }),
    });
    assert.equal(queued.releaseEligible, false);
    assert.equal(queued.ownerReview.available, false);
    assert.deepEqual(queued.ownerReview.actions, []);
  }
});

test("media rights alone do not unlock owner review without publication rights", async () => {
  const gates = passingGates();
  gates.publication_rights = { status: "needs_verification", reasonCodes: ["PUBLICATION_SCOPE_UNKNOWN"] };
  gates.facts = { status: "failed", reasonCodes: ["MODEL_IDENTITY_CONFLICT"] };
  let queued;
  await processPublicationCandidate({
    candidateId: "robot-unresolved-publication-rights", gates, now: fixedNow,
    recordAudit: async () => {},
    enqueueQuarantine: async item => { queued = item; },
    publish: async () => ({ success: true }),
  });
  assert.equal(queued.releaseEligible, false);
  assert.equal(queued.ownerReview.available, false);
  assert.equal(queued.quarantineClass, "restricted");
});
