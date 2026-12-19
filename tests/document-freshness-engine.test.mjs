import test from "node:test";
import assert from "node:assert/strict";
import { buildDocumentFreshnessReport } from "../scripts/document-freshness-engine.mjs";

const now = "2026-12-19T12:00:00.000Z";
const document = (overrides = {}) => ({
  id: "doc-1",
  canonicalSourceId: "src-1",
  modelIds: ["robot-1"],
  ...overrides
});
const registry = (sources) => ({ sources });

test("unknown last-check time stays unknown even when publication and revision dates exist", () => {
  const report = buildDocumentFreshnessReport({
    documentRegistry: registry([document({ publishedAt: "2026-11-01", revisionDate: "2026-11-15" })]),
    now
  });
  assert.equal(report.items[0].status, "UNKNOWN_NOT_CHECKED");
  assert.equal(report.items[0].retryQueueEligible, true);
  assert.equal(report.items[0].lastCheckedAt, null);
  assert.equal(report.policy.revisionDateUsedAsLastCheckedAt, false);
});

test("explicit old check timestamp is marked stale and queued for policy-gated retry", () => {
  const report = buildDocumentFreshnessReport({
    documentRegistry: registry([document({ lastCheckedAt: "2026-01-01T00:00:00.000Z" })]),
    now,
    maxAgeDays: 180
  });
  assert.equal(report.items[0].status, "STALE_CHECK_DUE");
  assert.equal(report.items[0].retryQueueEligible, true);
  assert.equal(report.retryQueue[0].retryState, "QUEUED_POLICY_GATED");
  assert.equal(report.retryQueue[0].networkCheckPermitted, false);
});

test("recent explicit check is current", () => {
  const report = buildDocumentFreshnessReport({
    documentRegistry: registry([document({ lastCheckedAt: "2026-12-01T00:00:00.000Z" })]),
    now
  });
  assert.equal(report.items[0].status, "CURRENT");
  assert.equal(report.items[0].retryQueueEligible, false);
});

test("invalid check timestamp is quarantined rather than guessed", () => {
  const report = buildDocumentFreshnessReport({
    documentRegistry: registry([document({ lastCheckedAt: "not-a-date" })]),
    now
  });
  assert.equal(report.items[0].status, "INVALID_CHECK_TIMESTAMP");
  assert.equal(report.items[0].retryQueueEligible, false);
  assert.equal(report.status, "metadata_repair_required");
});

test("future check timestamp is quarantined", () => {
  const report = buildDocumentFreshnessReport({
    documentRegistry: registry([document({ lastCheckedAt: "2027-01-01T00:00:00.000Z" })]),
    now
  });
  assert.equal(report.items[0].status, "FUTURE_CHECK_TIMESTAMP");
  assert.equal(report.items[0].retryQueueEligible, false);
});

test("exact max-age boundary remains current", () => {
  const report = buildDocumentFreshnessReport({
    documentRegistry: registry([document({ lastCheckedAt: "2026-06-22T12:00:00.000Z" })]),
    now,
    maxAgeDays: 180
  });
  assert.equal(report.items[0].ageDays, 180);
  assert.equal(report.items[0].status, "CURRENT");
});

test("planner is metadata-only and never grants rights or mutates the catalog", () => {
  const report = buildDocumentFreshnessReport({
    documentRegistry: registry([document()]),
    now
  });
  assert.equal(report.policy.networkRequestsMade, false);
  assert.equal(report.policy.downloadsPerformed, false);
  assert.equal(report.policy.rightsGranted, false);
  assert.equal(report.policy.catalogMutation, false);
  assert.equal(report.policy.publicationAllowed, false);
  assert.equal(report.items[0].humanReviewRequired, false);
});

test("rejects invalid clock and out-of-range freshness windows", () => {
  assert.throws(() => buildDocumentFreshnessReport({ documentRegistry: registry([]), now: "bad" }), /VALID_NOW_TIMESTAMP_REQUIRED/);
  assert.throws(() => buildDocumentFreshnessReport({ documentRegistry: registry([]), now, maxAgeDays: 0 }), /MAX_AGE_DAYS_OUT_OF_RANGE/);
});
