import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { auditSourceRegistry } from "../scripts/source-registry-audit.mjs";

const database = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
const clone = value => structuredClone(value);

test("canonical Source Registry has no structural or rights-state errors", () => {
  const report = auditSourceRegistry(database);
  assert.equal(report.counts.error, 0, JSON.stringify(report.issues.filter(x => x.severity === "error"), null, 2));
  assert.equal(report.sourceCount, 23);
  assert.equal(report.status, "review_required");
  assert.equal(report.byReviewStatus.not_reviewed, 18);
  assert.equal(report.byReviewStatus.reviewed_restrictions_identified, 4);
  assert.equal(report.byReviewStatus.verified, 1);
  assert.equal(report.counts.warning, 22);
  assert.equal(report.readOnly, true);
  assert.equal(report.networkAccess, false);
  assert.equal(report.catalogMutation, false);
  assert.equal(report.automaticApproval, false);
});

test("PAROL6 source has complete registry metadata and a scoped license decision", () => {
  const source = database.sources.find(x => x.id === "src-0020");
  assert.ok(source);
  assert.equal(source.sourceType, "manufacturer_primary");
  assert.equal(source.firstRecordedAt, "2026-11-22");
  assert.equal(source.lastReviewedAt, "2026-11-22");
  assert.equal(source.rights.processingPermitted, true);
  assert.equal(source.rights.automatedAccessPermitted, false);
  assert.equal(source.rights.redistributionPermitted, "permitted_with_attribution_sharealike_for_text_images");
  assert.equal(auditSourceRegistry(database).counts.error, 0);
});

test("verified source can have processing denied without being downgraded", () => {
  const changed = clone(database);
  const source = changed.sources.find(x => x.id === "src-0020");
  source.rights.processingPermitted = false;
  const report = auditSourceRegistry(changed);
  assert.equal(report.counts.error, 0);
  assert.equal(source.reviewStatus, "verified");
});

test("audit rejects duplicate source IDs", () => {
  const changed = clone(database);
  changed.sources.push(clone(changed.sources[0]));
  const report = auditSourceRegistry(changed);
  assert.ok(report.issues.some(x => x.code === "DUPLICATE_SOURCE_ID"));
  assert.equal(report.status, "failed");
});

test("audit rejects insecure URLs and source-domain mismatch", () => {
  const changed = clone(database);
  changed.sources[0].url = "http://bostondynamics.com/products/spot/";
  changed.sources[1].domain = "example.invalid";
  const report = auditSourceRegistry(changed);
  assert.ok(report.issues.some(x => x.code === "INVALID_SOURCE_URL"));
  assert.ok(report.issues.some(x => x.code === "SOURCE_DOMAIN_MISMATCH"));
});

test("audit rejects missing identity and registration metadata", () => {
  const changed = clone(database);
  delete changed.sources[0].label;
  changed.sources[1].firstRecordedAt = "2026-02-30";
  const report = auditSourceRegistry(changed);
  assert.ok(report.issues.some(x => x.code === "MISSING_SOURCE_METADATA"));
  assert.ok(report.issues.some(x => x.code === "INVALID_FIRST_RECORDED_DATE"));
});

test("audit rejects unknown statuses and invalid permission values", () => {
  const changed = clone(database);
  changed.sources[0].reviewStatus = "approved_by_domain";
  changed.sources[1].rights.redistributionPermitted = true;
  const report = auditSourceRegistry(changed);
  assert.ok(report.issues.some(x => x.code === "INVALID_REVIEW_STATUS"));
  assert.ok(report.issues.some(x => x.code === "INVALID_REDISTRIBUTION_PERMISSION"));
});

test("not-reviewed sources cannot carry an implicit rights decision", () => {
  const changed = clone(database);
  changed.sources[2].rights = {
    status: "assumed_permitted",
    processingPermitted: true,
    automatedAccessPermitted: true,
    redistributionPermitted: "permitted"
  };
  const report = auditSourceRegistry(changed);
  assert.ok(report.issues.some(x => x.code === "UNREVIEWED_SOURCE_HAS_RIGHTS_DECISION"));
});

test("audit never mutates the supplied database", () => {
  const input = clone(database);
  const before = JSON.stringify(input);
  auditSourceRegistry(input);
  assert.equal(JSON.stringify(input), before);
});

test("Haas and Okuma CNC sources remain unreviewed and carry no implicit reuse rights", () => {
  for (const id of ["src-0021", "src-0022", "src-0023"]) {
    const source = database.sources.find(x => x.id === id);
    assert.ok(source);
    assert.equal(source.reviewStatus, "not_reviewed");
    assert.equal(source.rights, undefined);
  }
  assert.equal(auditSourceRegistry(database).counts.error, 0);
});
