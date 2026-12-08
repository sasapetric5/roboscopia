import test from "node:test";
import assert from "node:assert/strict";
import { applyOwnerQuarantineDecision, buildOwnerQuarantineReviewControls } from "../scripts/quarantine-owner-review.mjs";

const item = {
  event: "candidate_quarantined", candidateId: "robot-a", decisionId: "decision-a",
  quarantineClass: "reviewable", releaseEligible: true,
  gates: [{ name: "publication_rights", status: "passed" }, { name: "media_rights", status: "passed" }, { name: "facts", status: "failed" }],
};

test("owner controls appear only for rights-cleared quarantine", () => {
  assert.equal(buildOwnerQuarantineReviewControls(item).available, true);
  assert.equal(buildOwnerQuarantineReviewControls({ ...item, releaseEligible: false }).available, false);
});

test("owner requests automated recheck without publication approval", async () => {
  let event;
  let recheck;
  const result = await applyOwnerQuarantineDecision({
    quarantineItem: item, action: "request_automated_recheck", owner: "owner",
    note: "Please reassess the model identity conflict.", now: "2026-12-08T12:00:00.000Z",
    authorizeOwner: async () => true,
    recordAudit: async value => { event = value; return { appended: true }; },
    enqueueAutomatedRecheck: async value => { recheck = value; return { queued: true }; },
  });
  assert.equal(result.accepted, true);
  assert.equal(result.recheckQueued, true);
  assert.equal(result.publicationApproval, false);
  assert.equal(event.event, "owner_quarantine_decision");
  assert.deepEqual(event.gatesToBypass, []);
  assert.equal(recheck.gatesToReevaluate.includes("media_rights"), false);
  assert.equal(recheck.gatesToReevaluate.includes("publication_rights"), false);
});

test("owner cannot override a legal restriction", async () => {
  await assert.rejects(applyOwnerQuarantineDecision({
    quarantineItem: { ...item, releaseEligible: false, quarantineClass: "restricted" },
    action: "keep_quarantined", owner: "owner", note: "hold",
    authorizeOwner: async () => true, recordAudit: async () => ({}),
  }), /OWNER_REVIEW_NOT_AVAILABLE/);
});

test("fails closed without authenticated owner", async () => {
  await assert.rejects(applyOwnerQuarantineDecision({
    quarantineItem: item, action: "keep_quarantined", owner: "owner", note: "hold",
    authorizeOwner: async () => false, recordAudit: async () => ({}),
  }), /OWNER_AUTHORIZATION_REQUIRED/);
});

test("does not accept an approve-publication action", async () => {
  await assert.rejects(applyOwnerQuarantineDecision({
    quarantineItem: item, action: "approve_publish", owner: "owner", note: "publish",
    authorizeOwner: async () => true, recordAudit: async () => ({}),
  }), /not allowed/);
});
