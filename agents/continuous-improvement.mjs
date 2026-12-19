/**
 * Roboscopia Continuous Improvement analyzer.
 *
 * Deterministic, read-only analysis of explicitly supplied aggregate metrics.
 * It surfaces trends and threshold breaches; it does not change platform data,
 * approve facts/rights, publish, merge, deploy, or call external services.
 */
const METRICS = Object.freeze({
  processedCandidates: { unit: "count", direction: "observe_only", action: "Review throughput alongside quality and source coverage." },
  autoEnrichmentSuccessRate: { unit: "percent", direction: "higher_is_better", action: "Inspect failed enrichment routes and improve official-source discovery or retry handling." },
  quarantineRate: { unit: "percent", direction: "observe_only", action: "Segment quarantine reasons; a high rate is a signal, not proof of poor quality." },
  autoPublicationPassRate: { unit: "percent", direction: "observe_only", action: "Inspect the independent publication gates; no target pass rate is prescribed." },
  publicationCorrections: { unit: "count", direction: "lower_is_better", action: "Trace corrections to their evidence, extraction, review, or release origin." },
  publicationWithdrawals: { unit: "count", direction: "lower_is_better", action: "Investigate withdrawal causes and strengthen the affected independent gate." },
  staleEvidenceRate: { unit: "percent", direction: "lower_is_better", action: "Prioritize automatic freshness checks and discovery of newer official documents." },
  sourceCoverageRate: { unit: "percent", direction: "higher_is_better", action: "Identify high-value models or claims lacking authoritative source coverage." },
  parserFailureRate: { unit: "percent", direction: "lower_is_better", action: "Inspect parser-specific failures and preserve reproducible fixtures before changing extraction." },
  wikiUnresolvedLinks: { unit: "count", direction: "lower_is_better", action: "Resolve or explicitly retire broken Knowledge Wiki references." },
  wikiUnknownFreshness: { unit: "count", direction: "lower_is_better", action: "Recover verification dates from evidence; never infer them from library-added timestamps." },
  graphIsolatedNodes: { unit: "count", direction: "observe_only", action: "Review whether isolated graph nodes are expected or missing explicit relationships." },
  ciFailureRate: { unit: "percent", direction: "lower_is_better", action: "Group recurring CI failures and fix root causes before adding more features." },
});
const POLICY = Object.freeze({
  readsOnly: true,
  externalNetwork: false,
  filesystemWrite: false,
  credentialAccess: false,
  catalogMutation: false,
  factualApproval: false,
  rightsDecision: false,
  publication: false,
  merge: false,
  deployment: false,
  productionMutation: false,
});
const plain = value => value !== null && typeof value === "object" &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const validDate = value => typeof value === "string" &&
  /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$/.test(value) &&
  !Number.isNaN(Date.parse(value));
const fail = (code, details = {}) => ({
  ok: false, analyzerId: "roboscopia_continuous_improvement",
  status: "BLOCKED", code, details, policy: POLICY,
});

function validateThresholds(thresholds) {
  if (thresholds === undefined) return { ok: true, values: {} };
  if (!plain(thresholds) || Object.keys(thresholds).length > Object.keys(METRICS).length) {
    return { ok: false, code: "INVALID_THRESHOLDS" };
  }
  const values = {};
  for (const [id, pair] of Object.entries(thresholds)) {
    const definition = METRICS[id];
    if (!definition || definition.direction === "observe_only" || !plain(pair) ||
        Object.keys(pair).some(key => !["warning", "critical"].includes(key)) ||
        !Number.isFinite(pair.warning) || !Number.isFinite(pair.critical) ||
        pair.warning < 0 || pair.critical < 0 ||
        (definition.unit === "percent" && (pair.warning > 100 || pair.critical > 100))) {
      return { ok: false, code: "INVALID_METRIC_THRESHOLD", details: { id } };
    }
    const ordered = definition.direction === "lower_is_better"
      ? pair.critical >= pair.warning
      : pair.critical <= pair.warning;
    if (!ordered) return { ok: false, code: "INVALID_THRESHOLD_ORDER", details: { id } };
    values[id] = { warning: pair.warning, critical: pair.critical };
  }
  return { ok: true, values };
}

function evaluateThreshold(definition, value, thresholds) {
  const pair = thresholds[definition.id];
  if (!pair) return "not_configured";
  if (definition.direction === "lower_is_better") {
    if (value >= pair.critical) return "critical";
    if (value >= pair.warning) return "warning";
  } else {
    if (value <= pair.critical) return "critical";
    if (value <= pair.warning) return "warning";
  }
  return "within_threshold";
}

export function analyzeContinuousImprovement(snapshot, { thresholds } = {}) {
  if (!plain(snapshot) || Object.keys(snapshot).some(key => !["snapshotId", "asOf", "metrics"].includes(key)) ||
      typeof snapshot.snapshotId !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(snapshot.snapshotId) ||
      !validDate(snapshot.asOf) || !Array.isArray(snapshot.metrics) ||
      snapshot.metrics.length === 0 || snapshot.metrics.length > 100) {
    return fail("INVALID_SNAPSHOT");
  }
  const checkedThresholds = validateThresholds(thresholds);
  if (!checkedThresholds.ok) return fail(checkedThresholds.code, checkedThresholds.details);

  const seen = new Set();
  const observations = [];
  const recommendations = [];
  for (const metric of snapshot.metrics) {
    if (!plain(metric) || Object.keys(metric).some(key => !["id", "value", "previousValue"].includes(key)) ||
        typeof metric.id !== "string" || !METRICS[metric.id] || seen.has(metric.id) ||
        !Number.isFinite(metric.value) || metric.value < 0 ||
        (metric.previousValue !== undefined && (!Number.isFinite(metric.previousValue) || metric.previousValue < 0))) {
      return fail("INVALID_METRIC_RECORD", { id: metric?.id ?? null });
    }
    const definition = METRICS[metric.id];
    if ((definition.unit === "percent" && (metric.value > 100 ||
        (metric.previousValue !== undefined && metric.previousValue > 100)))) {
      return fail("METRIC_OUT_OF_RANGE", { id: metric.id });
    }
    seen.add(metric.id);
    let trend = "baseline_unavailable";
    let delta = null;
    if (metric.previousValue !== undefined) {
      delta = metric.value - metric.previousValue;
      trend = delta === 0 ? "unchanged" :
        definition.direction === "observe_only" ? "changed" :
        ((definition.direction === "higher_is_better" && delta > 0) ||
         (definition.direction === "lower_is_better" && delta < 0)) ? "improved" : "worsened";
    }
    const thresholdStatus = evaluateThreshold(
      { ...definition, id: metric.id }, metric.value, checkedThresholds.values,
    );
    const observation = {
      id: metric.id, value: metric.value, unit: definition.unit,
      direction: definition.direction, trend, delta, thresholdStatus,
    };
    observations.push(observation);
    if (thresholdStatus === "warning" || thresholdStatus === "critical") {
      recommendations.push({
        id: metric.id,
        priority: thresholdStatus,
        reason: thresholdStatus === "critical" ? "CRITICAL_THRESHOLD_BREACHED" : "WARNING_THRESHOLD_BREACHED",
        action: definition.action,
      });
    } else if (trend === "worsened") {
      recommendations.push({
        id: metric.id, priority: "observe",
        reason: "NEGATIVE_TREND_REQUIRES_CONTEXT",
        action: definition.action,
      });
    }
  }

  const priorityOrder = { critical: 0, warning: 1, observe: 2 };
  recommendations.sort((a, b) =>
    priorityOrder[a.priority] - priorityOrder[b.priority] || a.id.localeCompare(b.id));
  observations.sort((a, b) => a.id.localeCompare(b.id));
  return {
    ok: true,
    analyzerId: "roboscopia_continuous_improvement",
    snapshotId: snapshot.snapshotId,
    asOf: snapshot.asOf,
    status: recommendations.some(item => item.priority === "critical") ? "ACTION_REQUIRED" :
      recommendations.some(item => item.priority === "warning" || item.priority === "observe") ? "REVIEW_SIGNALS" :
      "NO_CONFIGURED_ALERTS",
    observations,
    recommendations,
    summary: {
      metricsProvided: observations.length,
      metricsWithBaseline: observations.filter(item => item.delta !== null).length,
      metricsWithoutThreshold: observations.filter(item => item.thresholdStatus === "not_configured").length,
      critical: recommendations.filter(item => item.priority === "critical").length,
      warning: recommendations.filter(item => item.priority === "warning").length,
      observe: recommendations.filter(item => item.priority === "observe").length,
    },
    policy: POLICY,
    limitations: [
      "The analyzer evaluates only explicitly supplied aggregate metrics; missing metrics are not treated as zero.",
      "Thresholds must be deliberately configured by the owner; no arbitrary quality targets are assumed.",
      "Quarantine rate and automatic-publication pass rate are observational only and have no target.",
      "A trend or metric is a signal, not proof of factual accuracy, rights clearance, or publication readiness.",
      "Recommendations are advisory and never mutate catalogs, approve claims, decide rights, publish, merge, or deploy.",
    ],
  };
}

export const CONTINUOUS_IMPROVEMENT_METRICS = Object.freeze(
  Object.fromEntries(Object.entries(METRICS).map(([id, value]) => [id, Object.freeze({ ...value })])),
);
