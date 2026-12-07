import { REQUIRED_PAROL6_EVIDENCE_CHECKS } from "./evidence-publication-policy-engine.mjs";

const CONFLICT_SIGNALS = new Set(["SOURCE_CONFLICT", "VALUE_CONFLICT", "AMBIGUOUS_MATCH", "AMBIGUOUS_QUALIFIER"]);

/** Factual verification is independent from copyright/redistribution permission. Pure and read-only. */
export function evaluateFactualVerification({ checks = {}, riskSignals = [], automationExhausted = false } = {}) {
  const failedChecks = REQUIRED_PAROL6_EVIDENCE_CHECKS.filter((key) => checks[key] !== true);
  const signals = [...new Set(riskSignals.filter((signal) => typeof signal === "string"))];
  const conflicts = signals.filter((signal) => CONFLICT_SIGNALS.has(signal));
  let status;
  let reviewRequired = false;
  let reasonCodes = [];
  if (conflicts.length) {
    status = "ESCALATED"; reviewRequired = true;
    reasonCodes = conflicts.map((signal) => signal === "SOURCE_CONFLICT" || signal === "VALUE_CONFLICT" ? "EVIDENCE_CONFLICT" : "AMBIGUOUS_EVIDENCE");
  } else if (failedChecks.length && automationExhausted) {
    status = "ESCALATED"; reviewRequired = true;
    reasonCodes = ["AUTOMATED_REMEDIATION_EXHAUSTED", ...failedChecks.map((key) => "CHECK_INCOMPLETE_" + key.replace(/[A-Z]/g, (c) => "_" + c).toUpperCase())];
  } else if (failedChecks.length) {
    status = "PENDING_AUTOMATION"; reasonCodes = ["REQUIRED_CHECKS_INCOMPLETE"];
  } else { status = "AUTO_VERIFIED"; reasonCodes = ["ALL_FACTUAL_CHECKS_PASSED"]; }
  return { engineVersion: "1.0.0", status, reviewRequired, automaticVerification: status === "AUTO_VERIFIED", failedChecks, riskSignals: signals, reasonCodes: [...new Set(reasonCodes)], rightsEvaluationPerformed: false, publicationAuthorized: false, catalogMutationAllowed: false };
}
