import test from "node:test";
import assert from "node:assert/strict";
import { evaluateAccountVerification, accountClaimFingerprint } from "../adapters/accounts-evidence-gate.mjs";

const record = {
  id: "vf-2ss",
  model: "VF-2SS",
  specifications: [{ name: "X-axis travel", value: 762, unit: "mm", sourceId: "src-1" }],
};
const source = {
  id: "src-1", url: "https://maker.example/vf-2ss", authorityTier: "manufacturer_primary", reviewStatus: "verified",
  rights: { processingPermitted: true, reviewedBy: "rights-reviewer", reviewedAt: "2026-12-01T10:00:00Z", basis: "Explicit document processing permission" },
};
const claimId = accountClaimFingerprint(record, record.specifications[0]);
const evidence = {
  claimId, modelId: "vf-2ss", configurationId: null,
  source: { sourceId: "src-1", url: source.url, authority: source.authorityTier, rights: { processingPermitted: true } },
  document: { sha256: "a".repeat(64), revision: "rev-1", capturedAt: "2026-12-01T10:01:00Z" },
  extraction: { value: 762, unit: "mm", quote: "X-axis travel 762 mm", locator: { type: "pdf", page: 12 }, parser: { name: "poppler", version: "24.02" } },
};
const decision = { claimId, sourceId: "src-1", outcome: "supported", evidenceLocator: "page:12", reviewer: "human-reviewer", reviewedAt: "2026-12-02T10:00:00Z" };
const validInput = () => ({ record, sourceRegistry: { sources: [source] }, evidencePackages: [evidence], decisions: [decision] });

test("accepts an exact canonical claim only with evidence, rights and human decision", () => {
  const result = evaluateAccountVerification(validInput());
  assert.equal(result.eligible, true);
  assert.equal(result.claimsChecked, 1);
  assert.equal(result.catalogMutationAllowed, false);
});

test("blocks unknown Source Registry IDs", () => {
  const input = validInput(); input.sourceRegistry.sources = [];
  assert.ok(evaluateAccountVerification(input).problems.some((p) => p.includes("SOURCE_NOT_IN_CANONICAL_REGISTRY")));
});

test("blocks sources without processing rights", () => {
  const input = validInput(); input.sourceRegistry.sources[0] = { ...source, rights: { ...source.rights, processingPermitted: false } };
  assert.ok(evaluateAccountVerification(input).problems.some((p) => p.includes("PROCESSING_RIGHTS_NOT_CLEARED")));
});

test("blocks evidence attached to a different model", () => {
  const input = validInput(); input.evidencePackages[0] = { ...evidence, modelId: "other-model" };
  assert.ok(evaluateAccountVerification(input).problems.some((p) => p.includes("EXACT_EVIDENCE_PACKAGE_MISSING_OR_INVALID")));
});

test("blocks value or unit mismatch", () => {
  const input = validInput(); input.evidencePackages[0] = { ...evidence, extraction: { ...evidence.extraction, value: 760 } };
  assert.ok(evaluateAccountVerification(input).problems.some((p) => p.includes("EXACT_EVIDENCE_PACKAGE_MISSING_OR_INVALID")));
});

test("blocks absent or locator-mismatched human decisions", () => {
  const input = validInput(); input.decisions[0] = { ...decision, evidenceLocator: "page:13" };
  assert.ok(evaluateAccountVerification(input).problems.some((p) => p.includes("HUMAN_SUPPORTED_DECISION_MISSING_OR_LOCATOR_MISMATCH")));
});

test("supports configuration-specific claims without merging variants", () => {
  const configured = { id: "go2", configurations: [{ id: "edu", specifications: [{ name: "Payload", value: 10, unit: "kg", sourceId: "src-1" }] }] };
  const spec = configured.configurations[0].specifications[0];
  const id = accountClaimFingerprint(configured, spec, "edu");
  const pkg = { ...evidence, claimId: id, modelId: "go2", configurationId: "edu", extraction: { ...evidence.extraction, value: 10, unit: "kg", quote: "Payload 10 kg" } };
  const d = { ...decision, claimId: id };
  const result = evaluateAccountVerification({ record: configured, sourceRegistry: { sources: [source] }, evidencePackages: [pkg], decisions: [d] });
  assert.equal(result.eligible, true, JSON.stringify(result));
});
