import test from "node:test";
import assert from "node:assert/strict";
import { analyzeContinuousImprovement, CONTINUOUS_IMPROVEMENT_METRICS } from "../agents/continuous-improvement.mjs";

const asOf = "2026-12-19T12:00:00Z";
const snapshot = (metrics, overrides = {}) => ({
  snapshotId: "ci:weekly:2026-12-19", asOf, metrics, ...overrides,
});

test("analyzes aggregate metrics deterministically without inventing missing values", () => {
  const input = snapshot([
    { id: "processedCandidates", value: 120 },
    { id: "sourceCoverageRate", value: 72, previousValue: 65 },
    { id: "autoPublicationPassRate", value: 8, previousValue: 6 },
  ]);
  const result = analyzeContinuousImprovement(input);
  assert.equal(result.ok, true);
  assert.equal(result.status, "NO_CONFIGURED_ALERTS");
  assert.equal(result.summary.metricsProvided, 3);
  assert.equal(result.summary.metricsWithBaseline, 2);
  assert.equal(result.observations.find(item => item.id === "processedCandidates").trend, "baseline_unavailable");
  assert.equal(result.observations.find(item => item.id === "sourceCoverageRate").trend, "improved");
  assert.equal(result.observations.find(item => item.id === "autoPublicationPassRate").direction, "observe_only");
  assert.equal(result.policy.catalogMutation, false);
  assert.equal(result.policy.publication, false);
});

test("thresholds produce deterministic warnings and critical recommendations", () => {
  const input = snapshot([
    { id: "staleEvidenceRate", value: 18, previousValue: 10 },
    { id: "parserFailureRate", value: 14 },
    { id: "sourceCoverageRate", value: 40 },
  ]);
  const result = analyzeContinuousImprovement(input, {
    thresholds: {
      staleEvidenceRate: { warning: 10, critical: 20 },
      parserFailureRate: { warning: 5, critical: 12 },
      sourceCoverageRate: { warning: 60, critical: 40 },
    },
  });
  assert.equal(result.status, "ACTION_REQUIRED");
  assert.deepEqual(result.recommendations.map(item => [item.id, item.priority]), [
    ["parserFailureRate", "critical"],
    ["sourceCoverageRate", "critical"],
    ["staleEvidenceRate", "warning"],
  ]);
});

test("higher-is-better thresholds and lower-is-better thresholds use correct ordering", () => {
  const result = analyzeContinuousImprovement(snapshot([
    { id: "autoEnrichmentSuccessRate", value: 35 },
    { id: "ciFailureRate", value: 8 },
  ]), {
    thresholds: {
      autoEnrichmentSuccessRate: { warning: 60, critical: 40 },
      ciFailureRate: { warning: 5, critical: 10 },
    },
  });
  assert.deepEqual(result.recommendations.map(item => [item.id, item.priority]), [
    ["autoEnrichmentSuccessRate", "critical"],
    ["ciFailureRate", "warning"],
  ]);
});

test("quarantine and auto-publication pass rates never receive arbitrary target thresholds", () => {
  const result = analyzeContinuousImprovement(snapshot([
    { id: "quarantineRate", value: 99 },
    { id: "autoPublicationPassRate", value: 1 },
  ]));
  assert.equal(result.recommendations.length, 0);
  assert.equal(analyzeContinuousImprovement(snapshot([
    { id: "autoPublicationPassRate", value: 1 },
  ]), { thresholds: { autoPublicationPassRate: { warning: 10, critical: 5 } } }).ok, false);
});

test("worsening trends create observe-only recommendations when no threshold exists", () => {
  const result = analyzeContinuousImprovement(snapshot([
    { id: "publicationCorrections", value: 3, previousValue: 1 },
    { id: "graphIsolatedNodes", value: 4, previousValue: 2 },
  ]));
  assert.deepEqual(result.recommendations.map(item => [item.id, item.priority]), [
    ["publicationCorrections", "observe"],
  ]);
});

test("rejects malformed snapshots, duplicate metrics, unknown IDs, and non-finite values", () => {
  assert.equal(analyzeContinuousImprovement(snapshot([])).code, "INVALID_SNAPSHOT");
  assert.equal(analyzeContinuousImprovement(snapshot([{ id: "staleEvidenceRate", value: 10 }, { id: "staleEvidenceRate", value: 12 }])).code, "INVALID_METRIC_RECORD");
  assert.equal(analyzeContinuousImprovement(snapshot([{ id: "madeUpMetric", value: 1 }])).code, "INVALID_METRIC_RECORD");
  assert.equal(analyzeContinuousImprovement(snapshot([{ id: "staleEvidenceRate", value: Infinity }])).code, "INVALID_METRIC_RECORD");
  assert.equal(analyzeContinuousImprovement(snapshot([{ id: "sourceCoverageRate", value: 101 }])).code, "METRIC_OUT_OF_RANGE");
  assert.equal(analyzeContinuousImprovement(snapshot([{ id: "staleEvidenceRate", value: 1 }]), { thresholds: { staleEvidenceRate: { warning: 20, critical: 10 } } }).code, "INVALID_THRESHOLD_ORDER");
});

test("rejects policy and raw-detail fields instead of ingesting unbounded data", () => {
  assert.equal(analyzeContinuousImprovement(snapshot([{ id: "staleEvidenceRate", value: 1, rawDocument: "private" }])).code, "INVALID_METRIC_RECORD");
  assert.equal(analyzeContinuousImprovement(snapshot([{ id: "staleEvidenceRate", value: 1 }], { personalData: ["x"] })).code, "INVALID_SNAPSHOT");
});

test("does not mutate supplied snapshots, metrics, or thresholds", () => {
  const input = snapshot([{ id: "staleEvidenceRate", value: 18, previousValue: 10 }]);
  const thresholds = { staleEvidenceRate: { warning: 10, critical: 20 } };
  const originalInput = structuredClone(input);
  const originalThresholds = structuredClone(thresholds);
  analyzeContinuousImprovement(input, { thresholds });
  assert.deepEqual(input, originalInput);
  assert.deepEqual(thresholds, originalThresholds);
});

test("exposes a finite, documented metric vocabulary", () => {
  assert.ok(Object.keys(CONTINUOUS_IMPROVEMENT_METRICS).includes("publicationWithdrawals"));
  assert.equal(CONTINUOUS_IMPROVEMENT_METRICS.quarantineRate.direction, "observe_only");
  assert.equal(CONTINUOUS_IMPROVEMENT_METRICS.autoPublicationPassRate.direction, "observe_only");
});
