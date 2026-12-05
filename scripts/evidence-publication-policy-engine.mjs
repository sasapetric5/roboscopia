const REQUIRED_EVIDENCE_CHECKS = [
  "sourceIdentity",
  "documentIntegrity",
  "provenance",
  "atomization",
  "locatorCoverage",
  "quoteValidation",
  "valueUnitValidation",
  "qualifierValidation",
];

const isTrue = (value) => value === true;

/**
 * Risk-based policy for large-scale evidence verification and publication.
 * Factual verification and permission to publish are deliberately independent.
 */
export function evaluateEvidencePublicationPolicy(input = {}) {
  const evidence = input.evidence ?? {};
  const rights = input.rightsDecision ?? {};
  const riskSignals = Array.isArray(input.riskSignals) ? input.riskSignals : [];
  const automationExhausted = input.automationExhausted === true;
  const failedChecks = REQUIRED_EVIDENCE_CHECKS.filter((key) => !isTrue(evidence[key]));
  const hasConflict = riskSignals.includes("SOURCE_CONFLICT") ||
    riskSignals.includes("VALUE_CONFLICT") ||
    evidence.conflictDetected === true;
  const hasAmbiguity = riskSignals.includes("AMBIGUOUS_MATCH") ||
    riskSignals.includes("AMBIGUOUS_QUALIFIER") ||
    evidence.ambiguousMatch === true;
  const rightsUnknown = rights.status !== "APPROVED";
  const explicitlyForbidden = rights.status === "DENIED" ||
    (Array.isArray(rights.permittedOperations) && rights.permittedOperations.includes("PROCESS") === false);

  let factualStatus = "PENDING_AUTOMATION";
  let reviewRequired = false;
  let decisionReasons = [];

  if (hasConflict || hasAmbiguity || (rightsUnknown && !explicitlyForbidden)) {
    factualStatus = "ESCALATED";
    reviewRequired = true;
    decisionReasons.push(
      ...(hasConflict ? ["EVIDENCE_CONFLICT"] : []),
      ...(hasAmbiguity ? ["AMBIGUOUS_EVIDENCE_MATCH"] : []),
      ...(rightsUnknown && !explicitlyForbidden ? ["RIGHTS_STATUS_UNRESOLVED"] : []),
    );
  } else if (explicitlyForbidden) {
    factualStatus = "BLOCKED";
    decisionReasons.push("PROCESSING_NOT_PERMITTED");
  } else if (failedChecks.length > 0) {
    factualStatus = automationExhausted ? "ESCALATED" : "PENDING_AUTOMATION";
    reviewRequired = automationExhausted;
    decisionReasons.push("REQUIRED_EVIDENCE_CHECKS_INCOMPLETE", ...failedChecks);
    if (automationExhausted) decisionReasons.push("AUTOMATED_REMEDIATION_EXHAUSTED");
  } else {
    factualStatus = "AUTO_VERIFIED";
    decisionReasons.push("ALL_REQUIRED_EVIDENCE_CHECKS_PASSED");
  }

  const permitted = Array.isArray(rights.permittedOperations)
    ? rights.permittedOperations
    : [];
  const rightsAllowPublication = rights.status === "APPROVED" &&
    (permitted.includes("PUBLISH") || permitted.includes("PUBLIC_DISPLAY"));
  const readiness = input.publicationReadiness ?? {};
  const readinessChecks = [
    "metadataComplete",
    "mediaRightsCleared",
    "localeReady",
    "safetyChecksPassed",
  ];
  const readinessComplete = readinessChecks.every((key) => isTrue(readiness[key]));
  const publicationEligible = factualStatus === "AUTO_VERIFIED" &&
    rightsAllowPublication && readinessComplete;

  let publicationStatus = "BLOCKED";
  if (publicationEligible) {
    publicationStatus = "AUTO_PUBLISH_ELIGIBLE";
  } else if (factualStatus === "AUTO_VERIFIED" && !rightsAllowPublication) {
    publicationStatus = "BLOCKED_RIGHTS_SCOPE";
  } else if (factualStatus === "AUTO_VERIFIED" && !readinessComplete) {
    publicationStatus = "PENDING_PUBLICATION_READINESS";
  }

  return {
    policyVersion: "1.0.0",
    factualStatus,
    publicationStatus,
    reviewRequired,
    automaticFactualVerification: factualStatus === "AUTO_VERIFIED",
    automaticPublicationEligible: publicationEligible,
    catalogMutationAllowed: false, // Catalog writes require a separate downstream authorization gate.
    failedChecks,
    decisionReasons,
    audit: {
      riskSignals,
      automationExhausted,
      requiredEvidenceChecks: REQUIRED_EVIDENCE_CHECKS,
      rightsStatus: rights.status ?? "UNKNOWN",
      permittedOperations: permitted,
    },
  };
}

export const REQUIRED_PAROL6_EVIDENCE_CHECKS = [...REQUIRED_EVIDENCE_CHECKS];
