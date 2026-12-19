/**
 * Deterministic QA and code-review gate.
 *
 * Consumes structured results from trusted CI/review adapters. It does not
 * pretend to scan source code, call an LLM, execute commands, or fetch data.
 * Unknown, incomplete, or malformed evidence fails closed.
 */
const CATEGORIES = new Set([
  "security", "regression", "test_coverage", "evidence_rights",
  "catalog_integrity", "maintainability",
]);
const SEVERITIES = new Set(["blocker", "critical", "warning", "info"]);
const FORBIDDEN_POLICY = new Set([
  "catalogMutation", "factualApproval", "rightsDecision", "publication",
  "merge", "deployment", "productionMutation", "credentialAccess",
]);
const POLICY = Object.freeze({
  sourceExecution: false,
  externalNetwork: false,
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
const fail = (code, details = {}) => ({
  ok: false, gateId: "roboscopia_automated_qa_code_review",
  status: "BLOCKED", code, details, policy: POLICY,
});

export function createAutomatedQaCodeReviewGate() {
  return Object.freeze({
    evaluate({ changeId, requiredChecks, checks, findings, policy = {} } = {}) {
      if (typeof changeId !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(changeId) ||
          !Array.isArray(requiredChecks) || requiredChecks.length === 0 ||
          requiredChecks.length > 100 ||
          requiredChecks.some(x => typeof x !== "string" || !x.trim() || x.length > 160) ||
          new Set(requiredChecks).size !== requiredChecks.length ||
          !Array.isArray(checks) || checks.length > 200 ||
          !Array.isArray(findings) || findings.length > 1000 ||
          !plain(policy)) return fail("INVALID_REVIEW_INPUT");

      if (Object.entries(policy).some(([key, value]) =>
        FORBIDDEN_POLICY.has(key) && value === true)) {
        return fail("POLICY_ESCALATION");
      }

      const byName = new Map();
      for (const check of checks) {
        if (!plain(check) || typeof check.name !== "string" || !check.name.trim() ||
            !["queued", "in_progress", "completed"].includes(check.status) ||
            (check.status === "completed" &&
             !["success", "failure", "cancelled", "timed_out", "neutral", "skipped", "action_required"].includes(check.conclusion))) {
          return fail("INVALID_CHECK_EVIDENCE");
        }
        if (byName.has(check.name)) return fail("DUPLICATE_CHECK_EVIDENCE", { name: check.name });
        byName.set(check.name, check);
      }

      const missing = requiredChecks.filter(name => !byName.has(name));
      if (missing.length) return fail("REQUIRED_CHECKS_MISSING", { missing });
      const pending = requiredChecks.filter(name => byName.get(name).status !== "completed");
      if (pending.length) return fail("REQUIRED_CHECKS_PENDING", { pending });
      const failed = requiredChecks.filter(name => byName.get(name).conclusion !== "success");
      if (failed.length) return fail("REQUIRED_CHECKS_NOT_SUCCESSFUL", {
        failed: failed.map(name => ({ name, conclusion: byName.get(name).conclusion })),
      });

      const counts = { blocker: 0, critical: 0, warning: 0, info: 0 };
      const normalized = [];
      for (const finding of findings) {
        if (!plain(finding) || typeof finding.code !== "string" || !finding.code.trim() ||
            !SEVERITIES.has(finding.severity) || !CATEGORIES.has(finding.category) ||
            typeof finding.message !== "string" || !finding.message.trim() ||
            finding.message.length > 2000 ||
            (finding.path !== undefined && (typeof finding.path !== "string" || finding.path.length > 500))) {
          return fail("INVALID_REVIEW_FINDING");
        }
        counts[finding.severity]++;
        normalized.push({
          code: finding.code.slice(0, 120),
          severity: finding.severity,
          category: finding.category,
          message: finding.message,
          ...(finding.path === undefined ? {} : { path: finding.path }),
        });
      }

      const blockers = counts.blocker + counts.critical;
      return {
        ok: blockers === 0,
        gateId: "roboscopia_automated_qa_code_review",
        changeId,
        status: blockers ? "BLOCKED" : counts.warning ? "PASSED_WITH_WARNINGS" : "PASSED",
        code: blockers ? "REVIEW_BLOCKERS_FOUND" : "REVIEW_GATES_PASSED",
        checks: {
          required: requiredChecks.length,
          successful: requiredChecks.length,
          names: [...requiredChecks],
        },
        findings: { counts, items: normalized },
        nextAction: blockers ? "FIX_BLOCKERS_AND_RERUN" :
          counts.warning ? "OWNER_MAY_REVIEW_WARNINGS" : "CONTINUE_EXISTING_RELEASE_GATES",
        policy: POLICY,
        limitations: [
          "This gate validates supplied structured CI and review evidence; it does not scan source code itself.",
          "A passing engineering review is not factual verification, rights clearance, or publication approval.",
          "The gate cannot merge, deploy, publish, or mutate canonical catalogs.",
        ],
      };
    },
  });
}
