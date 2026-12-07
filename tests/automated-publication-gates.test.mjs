import test from "node:test";
import assert from "node:assert/strict";
import { evaluateFactualVerification } from "../scripts/factual-verification-engine.mjs";
import { REQUIRED_PAROL6_EVIDENCE_CHECKS } from "../scripts/evidence-publication-policy-engine.mjs";
import { evaluateRightsPublicationGate } from "../scripts/rights-publication-gate.mjs";
const allChecks = Object.fromEntries(REQUIRED_PAROL6_EVIDENCE_CHECKS.map((key) => [key, true]));
const source = { id: "src-1", reviewStatus: "verified", authorityTier: "manufacturer_primary", rights: { processingPermitted: true, reviewedBy: "reviewer", reviewedAt: "2026-12-01T00:00:00Z", basis: "documented source review" } };
const document = { id: "doc-1", sourceId: "src-1", url: "https://maker.example/manual.pdf", sha256: "a".repeat(64) };
const verified = evaluateFactualVerification({ checks: allChecks });
test("factual verification auto-passes complete facts without human approval", () => { assert.equal(verified.status, "AUTO_VERIFIED"); assert.equal(verified.reviewRequired, false); assert.equal(verified.rightsEvaluationPerformed, false); });
test("missing checks remain in automation before escalation", () => { const result = evaluateFactualVerification({ checks: { ...allChecks, quoteValidation: false } }); assert.equal(result.status, "PENDING_AUTOMATION"); assert.equal(result.reviewRequired, false); });
test("only exhausted automation or real ambiguity requires review", () => { assert.equal(evaluateFactualVerification({ checks: { ...allChecks, quoteValidation: false }, automationExhausted: true }).reviewRequired, true); assert.equal(evaluateFactualVerification({ checks: allChecks, riskSignals: ["SOURCE_CONFLICT"] }).status, "ESCALATED"); });
test("canonical external link is allowed without redistributing the PDF", () => { const result = evaluateRightsPublicationGate({ source, document, factualDecision: verified, assets: [{ assetId: "pdf-link", mode: "external_link", url: document.url }] }); assert.equal(result.status, "APPROVED"); assert.equal(result.assets[0].copied, false); });
test("empty asset list is not interpreted as rights approval", () => { const result = evaluateRightsPublicationGate({ source, document, factualDecision: verified, assets: [] }); assert.equal(result.status, "NO_ASSETS"); assert.equal(result.publishEligible, false); assert.ok(result.reasonCodes.includes("NO_ASSETS_TO_AUTHORIZE")); });
test("external link to a different URL is blocked", () => { const result = evaluateRightsPublicationGate({ source, document, factualDecision: verified, assets: [{ mode: "external_link", url: "https://other.example/file.pdf" }] }); assert.equal(result.publishEligible, false); assert.ok(result.reasonCodes.includes("CANONICAL_EXTERNAL_URL_MISMATCH")); });
test("document reproduction is blocked when no explicit asset rights exist", () => { const result = evaluateRightsPublicationGate({ source, document, factualDecision: verified, assets: [{ assetId: "pdf", mode: "document_copy", rightsEvidence: null }] }); assert.equal(result.status, "BLOCKED"); assert.equal(result.publishEligible, false); });
test("unverified factual claims block publication", () => { const pending = evaluateFactualVerification({ checks: {} }); const result = evaluateRightsPublicationGate({ source, document, factualDecision: pending, assets: [] }); assert.equal(result.reasonCodes[0], "FACTS_NOT_AUTO_VERIFIED"); });
test("unverified source blocks automatic publication", () => { const result = evaluateRightsPublicationGate({ source: { ...source, reviewStatus: "pending" }, document, factualDecision: verified, assets: [] }); assert.equal(result.reasonCodes[0], "SOURCE_NOT_VERIFIED_PRIMARY"); });

test("conditional asset rights are not silently treated as publication approval", () => {
  const rightsEvidence = {
    documentId: "doc-1",
    assetId: "image-1",
    documentSha256: "a".repeat(64),
    documentUrl: document.url,
    url: "https://maker.example/rights",
    sha256: "b".repeat(64),
    locator: "license section",
    evidenceKind: "license",
    licenseId: "CC-BY-4.0",
    permissions: { publicDisplay: true },
  };
  const result = evaluateRightsPublicationGate({
    source,
    document,
    factualDecision: verified,
    assets: [{
      assetId: "image-1",
      mode: "image_display",
      rightsEvidence,
      context: { attributionProvided: true },
    }],
  });
  assert.equal(result.assets[0].status, "RESTRICTED");
  assert.equal(result.publishEligible, false);
  assert.ok(result.reasonCodes.includes("RIGHTS_CONDITIONS_REQUIRE_EXPLICIT_CLEARANCE"));
});
