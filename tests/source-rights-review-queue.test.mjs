import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildSourceRightsReviewQueue } from "../scripts/source-rights-review-queue.mjs";

const database = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
const clone = value => structuredClone(value);

test("queue inventories every canonical source and prioritizes linked claims", () => {
  const report = buildSourceRightsReviewQueue(database, "2026-12-12T00:00:00.000Z");
  assert.equal(report.counts.sources, 23);
  assert.equal(report.counts.byReviewStatus.not_reviewed, 18);
  assert.equal(report.counts.byReviewStatus.reviewed_restrictions_identified, 4);
  assert.equal(report.counts.byReviewStatus.verified, 1);
  assert.equal(report.counts.linkedClaims, 60);
  assert.ok(report.sources.findIndex(x => x.sourceId === "src-0001") <
    report.sources.findIndex(x => x.sourceId === "src-0021"));
  assert.equal(report.sources[0].priority, "high");
  assert.equal(report.policy.readOnly, true);
  assert.equal(report.policy.networkAccess, false);
});

test("unreviewed sources remain blocked without invented rights decisions", () => {
  const report = buildSourceRightsReviewQueue(database);
  const source = report.sources.find(x => x.sourceId === "src-0003");
  assert.equal(source.state, "human_rights_review_required");
  assert.equal(source.rightsDecision, null);
  assert.equal(source.processingAllowedByRegistry, false);
  assert.equal(source.automatedAccessAllowedByRegistry, false);
});

test("reviewed restrictions preserve the recorded next action and deny restricted operations", () => {
  const source = buildSourceRightsReviewQueue(database).sources.find(x => x.sourceId === "src-0001");
  assert.equal(source.state, "restricted_pending_permission_or_alternative");
  assert.equal(source.processingAllowedByRegistry, false);
  assert.equal(source.automatedAccessAllowedByRegistry, false);
  assert.match(source.nextAction, /written permission/i);
});

test("PAROL6 scoped PROCESS permission does not imply automated acquisition", () => {
  const source = buildSourceRightsReviewQueue(database).sources.find(x => x.sourceId === "src-0020");
  assert.equal(source.state, "scoped_processing_manual_acquisition_only");
  assert.equal(source.processingAllowedByRegistry, true);
  assert.equal(source.automatedAccessAllowedByRegistry, false);
  assert.equal(source.acquisitionAllowedByRegistry, false);
});

test("queue includes claim-level model, field, value and configuration impact", () => {
  const source = buildSourceRightsReviewQueue(database).sources.find(x => x.sourceId === "src-0006");
  assert.ok(source.linkedClaimCount > 0);
  assert.ok(source.linkedClaims.every(x => x.model && x.specification));
});

test("queue does not mutate canonical catalog data", () => {
  const input = clone(database);
  const before = JSON.stringify(input);
  buildSourceRightsReviewQueue(input);
  assert.equal(JSON.stringify(input), before);
});

test("invalid database and source records fail closed", () => {
  assert.throws(() => buildSourceRightsReviewQueue(null), /database must be an object/i);
  const damaged = clone(database);
  damaged.sources[0].id = "";
  assert.throws(() => buildSourceRightsReviewQueue(damaged), /invalid source record/i);
});
