const REQUIRED_EVIDENCE_CHECKS = [
  "sourceIdentity", "documentIntegrity", "provenance", "atomization", "locatorCoverage", "quoteValidation", "valueUnitValidation", "qualifierValidation",
];
const isTrue = (value) => value === true;

/** Factual verification and rights to publish are independent, conjunctive gates. */
export function evaluateEvidencePublicationPolicy(input = {}) {
  const evidence = input.evidence ?? {};
  const rights = input.rightsDecision ?? {};
  const riskSignals = Array.isArray(input.riskSignals) ? input.riskSignals : [];
  const automationExhausted = input.automationExhausted === true;
  const failedChecks = REQUIRED_EVIDENCE_CHECKS.filter((key) => !isTrue(evidence[key]));
  const hasConflict = riskSignals.includes("SOURCE_CONFLICT") || riskSignals.includes("VALUE_CONFLICT") || evidence.conflictDetected === true;
  const hasAmbiguity = riskSignals.includes("AMBIGUOUS_MATCH") || riskSignals.includes("AMBIGUOUS_QUALIFIER") || evidence.ambiguousMatch === true;
  let factualStatus = "PENDING_AUTOMATION";
  let reviewRequired = false;
  let decisionReasons = [];
  if (hasConflict || hasAmbiguity) {
    factualStatus = "ESCALATED"; reviewRequired = true;
    decisionReasons.push(...(hasConflict ? ["EVIDENCE_CONFLICT"] : []), ...(hasAmbiguity ? ["AMBIGUOUS_EVIDENCE_MATCH"] : []));
  } else if (failedChecks.length) {
    factualStatus = automationExhausted ? "ESCALATED" : "PENDING_AUTOMATION";
    reviewRequired = automationExhausted;
    decisionReasons.push("REQUIRED_EVIDENCE_CHECKS_INCOMPLETE", ...failedChecks);
    if (automationExhausted) decisionReasons.push("AUTOMATED_REMEDIATION_EXHAUSTED");
  } else {
    factualStatus = "AUTO_VERIFIED"; decisionReasons.push("ALL_REQUIRED_EVIDENCE_CHECKS_PASSED");
  }
  const permitted = Array.isArray(rights.permittedOperations) ? rights.permittedOperations : [];
  const rightsAllowPublication = rights.status === "APPROVED" && (permitted.includes("PUBLISH") || permitted.includes("PUBLIC_DISPLAY"));
  const readiness = input.publicationReadiness ?? {};
  const readinessChecks = ["metadataComplete", "mediaRightsCleared", "localeReady", "safetyChecksPassed"];
  const readinessComplete = readinessChecks.every((key) => isTrue(readiness[key]));
  const publicationEligible = factualStatus === "AUTO_VERIFIED" && rightsAllowPublication && readinessComplete;
  let publicationStatus = "BLOCKED";
  if (publicationEligible) publicationStatus = "AUTO_PUBLISH_ELIGIBLE";
  else if (factualStatus !== "AUTO_VERIFIED") publicationStatus = "BLOCKED_FACTS";
  else if (!rightsAllowPublication) publicationStatus = "BLOCKED_RIGHTS_SCOPE";
  else publicationStatus = "PENDING_PUBLICATION_READINESS";
  return {
    policyVersion: "1.1.0", factualStatus, publicationStatus, reviewRequired,
    automaticFactualVerification: factualStatus === "AUTO_VERIFIED", automaticPublicationEligible: publicationEligible,
    catalogMutationAllowed: false, failedChecks, decisionReasons,
    audit: { riskSignals, automationExhausted, requiredEvidenceChecks: REQUIRED_EVIDENCE_CHECKS, rightsStatus: rights.status ?? "UNKNOWN", permittedOperations: permitted },
  };
}
export const REQUIRED_PAROL6_EVIDENCE_CHECKS = [...REQUIRED_EVIDENCE_CHECKS];
