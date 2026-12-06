import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateEvidencePublicationPolicy,
  REQUIRED_PAROL6_EVIDENCE_CHECKS,
} from "../scripts/evidence-publication-policy-engine.mjs";

const completeEvidence = Object.fromEntries(
  REQUIRED_PAROL6_EVIDENCE_CHECKS.map((key) => [key, true]),
);

test("automatically verifies complete evidence without requiring routine human review", () => {
  const result = evaluateEvidencePublicationPolicy({
    evidence: completeEvidence,
    rightsDecision: { status: "APPROVED", permittedOperations: ["PROCESS"] },
    publicationReadiness: {
      metadataComplete: true,
      mediaRightsCleared: true,
      localeReady: true,
      safetyChecksPassed: true,
    },
  });
  assert.equal(result.factualStatus, "AUTO_VERIFIED");
  assert.equal(result.reviewRequired, false);
  assert.equal(result.automaticFactualVerification, true);
  assert.equal(result.publicationStatus, "BLOCKED_RIGHTS_SCOPE");
  assert.equal(result.automaticPublicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
});

test("escalates conflicting evidence instead of selecting a preferred source silently", () => {
  const result = evaluateEvidencePublicationPolicy({
    evidence: completeEvidence,
    rightsDecision: { status: "APPROVED", permittedOperations: ["PROCESS"] },
    riskSignals: ["SOURCE_CONFLICT"],
  });
  assert.equal(result.factualStatus, "ESCALATED");
  assert.equal(result.reviewRequired, true);
  assert.ok(result.decisionReasons.includes("EVIDENCE_CONFLICT"));
  assert.equal(result.automaticFactualVerification, false);
});

test("keeps incomplete evidence in automated remediation before escalation", () => {
  const result = evaluateEvidencePublicationPolicy({
    evidence: { ...completeEvidence, quoteValidation: false },
    rightsDecision: { status: "APPROVED", permittedOperations: ["PROCESS"] },
  });
  assert.equal(result.factualStatus, "PENDING_AUTOMATION");
  assert.equal(result.reviewRequired, false);
  assert.deepEqual(result.failedChecks, ["quoteValidation"]);
});

test("escalates incomplete evidence only after automated remediation is exhausted", () => {
  const result = evaluateEvidencePublicationPolicy({
    evidence: { ...completeEvidence, locatorCoverage: false },
    rightsDecision: { status: "APPROVED", permittedOperations: ["PROCESS"] },
    automationExhausted: true,
  });
  assert.equal(result.factualStatus, "ESCALATED");
  assert.equal(result.reviewRequired, true);
  assert.ok(result.decisionReasons.includes("AUTOMATED_REMEDIATION_EXHAUSTED"));
});

test("allows publication only with explicit publication rights and readiness", () => {
  const result = evaluateEvidencePublicationPolicy({
    evidence: completeEvidence,
    rightsDecision: { status: "APPROVED", permittedOperations: ["PROCESS", "PUBLISH"] },
    publicationReadiness: {
      metadataComplete: true,
      mediaRightsCleared: true,
      localeReady: true,
      safetyChecksPassed: true,
    },
  });
  assert.equal(result.factualStatus, "AUTO_VERIFIED");
  assert.equal(result.publicationStatus, "AUTO_PUBLISH_ELIGIBLE");
  assert.equal(result.automaticPublicationEligible, true);
  assert.equal(result.catalogMutationAllowed, false);
});

test("never grants catalog mutation from publication eligibility alone", () => {
  const result = evaluateEvidencePublicationPolicy({
    evidence: completeEvidence,
    rightsDecision: { status: "APPROVED", permittedOperations: ["PROCESS", "PUBLISH"] },
    publicationReadiness: {
      metadataComplete: true,
      mediaRightsCleared: true,
      localeReady: true,
      safetyChecksPassed: true,
    },
    allowCatalogMutation: true,
  });
  assert.equal(result.publicationStatus, "AUTO_PUBLISH_ELIGIBLE");
  assert.equal(result.catalogMutationAllowed, false);
});

test("keeps factual verification independent when publication rights explicitly deny it", () => {
  const result = evaluateEvidencePublicationPolicy({
    evidence: completeEvidence,
    rightsDecision: { status: "DENIED", permittedOperations: [] },
  });
  assert.equal(result.factualStatus, "AUTO_VERIFIED");
  assert.equal(result.reviewRequired, false);
  assert.equal(result.publicationStatus, "BLOCKED_RIGHTS_SCOPE");
  assert.equal(result.automaticPublicationEligible, false);
});
