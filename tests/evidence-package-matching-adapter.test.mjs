import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildSourceVerificationReport } from "../scripts/source-verification-engine.mjs";
import { buildEvidencePackageMatchingInput } from "../scripts/evidence-package-matching-adapter.mjs";

async function fixtures() {
  const [database, documentRegistry, evidencePackage] = await Promise.all([
    readFile(new URL("../data/robots.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../data/evidence-document-registry.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  const sourceReport = buildSourceVerificationReport(database);
  return { database, documentRegistry, evidencePackage, sourceReport };
}

test("adapts all PAROL6 package claims with exact document and catalog identity", async () => {
  const input = await fixtures();
  const result = buildEvidencePackageMatchingInput(input);
  assert.equal(result.counts.candidates, 21);
  assert.equal(result.counts.linkedClaims, 21);
  assert.equal(result.extractionReport.candidates.length, 21);
  assert.equal(result.policy.catalogMutation, false);
  assert.equal(result.policy.automaticApproval, false);
  const payload = result.extractionReport.candidates.find(item => item.fieldLabel === "Payload");
  assert.equal(payload.modelId, "parol6");
  assert.equal(payload.documentId, input.evidencePackage.id);
  assert.equal(payload.documentSha256, input.evidencePackage.document.sha256);
  assert.equal(payload.documentRevision, input.evidencePackage.document.revision);
  assert.equal(payload.sourceId, input.evidencePackage.document.sourceId);
  assert.equal(payload.reviewStatus, "extracted_unverified");
  assert.equal(payload.factualVerification, "not_performed");
  assert.equal("evidenceQuote" in payload, false);
  assert.equal("exactMatch" in payload, false);
  const speed = result.extractionReport.candidates.find(item => item.fieldLabel === "Speed limits");
  assert.equal(speed.field, "speed_limits");
});

test("enriches only the exact model/source claims with immutable document identity", async () => {
  const input = await fixtures();
  const result = buildEvidencePackageMatchingInput(input);
  const linked = result.sourceReport.claims.filter(claim => claim.documentId === input.evidencePackage.id);
  assert.equal(linked.length, 21);
  assert.ok(linked.every(claim =>
    claim.documentSha256 === input.evidencePackage.document.sha256 &&
    claim.documentRevision === input.evidencePackage.document.revision
  ));
  assert.ok(result.sourceReport.claims.some(claim => claim.modelId !== "parol6" && !claim.documentId));
});

test("rejects a package whose document hash is not the registered hash", async () => {
  const input = await fixtures();
  input.evidencePackage.document.sha256 = "0".repeat(64);
  input.evidencePackage.rights.licenseEvidence.documentSha256 = "0".repeat(64);
  assert.throws(() => buildEvidencePackageMatchingInput(input), /Document SHA-256 does not match/);
});

test("rejects a package without an explicit PROCESS rights scope", async () => {
  const input = await fixtures();
  input.evidencePackage.rights.operationScope = ["PUBLIC_DISPLAY"];
  assert.throws(() => buildEvidencePackageMatchingInput(input), /does not grant the PROCESS operation/);
});

test("rejects catalog links whose value differs from the canonical catalog claim", async () => {
  const input = await fixtures();
  input.documentRegistry.sources.find(item => item.id === input.evidencePackage.id)
    .catalogClaims[0].catalogValue = "fabricated value";
  assert.throws(() => buildEvidencePackageMatchingInput(input), /differs from the canonical catalog claim/);
});
