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

test("every catalog specification resolves to one canonical source and matching URL", () => {
  const sourceById = new Map(database.sources.map(source => [source.id, source]));
  assert.equal(sourceById.size, database.sources.length, "Source Registry IDs must be unique");
  assert.equal(new Set(database.sources.map(source => source.url)).size, database.sources.length,
    "Source Registry URLs must be unique in this catalog snapshot");

  let checked = 0;
  for (const record of database.records) {
    for (const spec of record.specifications ?? []) {
      checked++;
      assert.ok(spec.sourceId, `${record.id}/${spec.name}: missing sourceId`);
      assert.ok(sourceById.has(spec.sourceId),
        `${record.id}/${spec.name}: unregistered sourceId ${spec.sourceId}`);
      assert.equal(spec.provenance?.sourceId, spec.sourceId,
        `${record.id}/${spec.name}: provenance sourceId mismatch`);
      assert.equal(spec.source, sourceById.get(spec.sourceId).url,
        `${record.id}/${spec.name}: source URL does not match canonical registry`);
    }
  }
  assert.equal(checked, 60);
});

test("source-reference audit fails closed on conflicting, unknown and mismatched references", () => {
  const conflicting = clone(database);
  conflicting.records[0].specifications[0].provenance.sourceId = "src-0020";
  assert.throws(() => buildSourceRightsReviewQueue(conflicting), /conflicting source IDs/i);

  const unknown = clone(database);
  unknown.records[0].specifications[0].sourceId = "src-9999";
  unknown.records[0].specifications[0].provenance.sourceId = "src-9999";
  assert.throws(() => buildSourceRightsReviewQueue(unknown), /unregistered or missing source ID/i);

  const mismatchedUrl = clone(database);
  mismatchedUrl.records[0].specifications[0].source = "https://example.invalid/wrong-document.pdf";
  assert.throws(() => buildSourceRightsReviewQueue(mismatchedUrl), /source URL does not match canonical registry/i);
});

test("invalid database and source records fail closed", () => {
  assert.throws(() => buildSourceRightsReviewQueue(null), /database must be an object/i);
  const damaged = clone(database);
  damaged.sources[0].id = "";
  assert.throws(() => buildSourceRightsReviewQueue(damaged), /invalid source record/i);
});
