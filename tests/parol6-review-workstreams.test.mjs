import test from "node:test";
import assert from "node:assert/strict";
import { buildParol6ReviewWorkstreams } from "../scripts/parol6-review-workstreams.mjs";
const queue = { modelId: "parol6", documentId: "source-robotics-parol6-manual-release1-2026-a", counts: { total: 21 },
  items: Array.from({ length: 21 }, (_, i) => ({
    matchId: "match-" + i, field: i < 14 ? (i === 0 ? "mass" : "scalar-" + i) : ["reach","payload","repeatability","power","operating_temperature","joint_ranges","speed_limits"][i-14],
    matchingStatus: i < 14 ? "value_match_unverified" : "non_scalar_review",
    evidenceLocator: "PDF p." + (i < 14 ? 53 : [53,53,53,53,54,54,54][i-14]),
    catalogMutationAllowed: false, automaticApproval: false,
  })) };
test("separates 14 scalar candidates from 7 contextual candidates and keeps all unapproved", () => {
  const r = buildParol6ReviewWorkstreams(queue, { status: "NOT_RUN_SOURCE_NOT_IN_REPOSITORY" });
  assert.equal(r.counts.scalarValueAndUnitReview, 14);
  assert.equal(r.counts.contextualTechnicalReview, 7);
  assert.equal(r.counts.locatorReproducibilityNotRun, 21);
  assert.ok([...r.workstreams.scalarValueAndUnitReview, ...r.workstreams.contextualTechnicalReview]
    .every(x => x.factualVerification === "not_performed" && x.humanClaimApproval === "pending" && x.automaticApproval === false));
  assert.equal(r.policy.catalogMutation, false);
});
test("attaches locator cross-check only on exact field/page identity", () => {
  const report = { status: "REPRODUCIBLE_LOCATORS_PRESENT_REVIEW_PENDING", items: [
    { field: "Weight", expectedPages: [53], locatorStatus: "candidate_at_registered_locator" },
  ] };
  const r = buildParol6ReviewWorkstreams(queue, report);
  assert.equal(r.workstreams.scalarValueAndUnitReview.find(x => x.field === "mass").locatorReproducibility, "candidate_at_registered_locator");
  assert.equal(r.counts.locatorReproducibilityMatched, 1);
});
test("fails closed on unknown matching statuses or changed queue size", () => {
  assert.throws(() => buildParol6ReviewWorkstreams({ ...queue, items: queue.items.slice(1) }), /exact 21-item/);
  const changed = structuredClone(queue); changed.items[0].matchingStatus = "supported";
  assert.throws(() => buildParol6ReviewWorkstreams(changed), /Unexpected PAROL6 matching status/);
});
