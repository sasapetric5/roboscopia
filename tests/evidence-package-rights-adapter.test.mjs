import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  evaluateEvidencePackageRights,
  evaluateEvidencePackageRightsMatrix,
} from "../scripts/evidence-package-rights-adapter.mjs";

const NOW = "2026-12-04T08:00:00.000Z";
async function fixtures() {
  const evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const canonicalSource = db.sources.find((item) => item.id === "src-0020");
  return { evidencePackage, canonicalSource };
}

test("adapts exact PAROL6 license evidence for scoped processing only", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const result = evaluateEvidencePackageRights({ evidencePackage, canonicalSource, operation: "PROCESS", now: NOW });
  assert.equal(result.status, "APPROVED", result.reasonCodes.join(","));
  assert.equal(result.evidence.documentId, evidencePackage.id);
  assert.equal(result.evidence.assetId, "technical-data-text");
  assert.equal(result.catalogMutationAllowed, false);
});

test("does not infer publication, redistribution, download or commercial rights from CC BY-SA label", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  for (const operation of ["AUTOMATED_ACCESS", "DOWNLOAD", "PUBLIC_DISPLAY", "REDISTRIBUTE", "DERIVATIVE", "COMMERCIAL_USE"]) {
    const result = evaluateEvidencePackageRights({
      evidencePackage, canonicalSource, operation,
      context: { attributionProvided: true, shareAlikeApplied: true, robotsAllowed: true, downloadAuthorizationConfirmed: true, commercialUse: false },
      now: NOW,
    });
    assert.equal(result.status, "QUARANTINED", operation);
    assert.ok(result.reasonCodes.length > 0, operation);
    assert.notEqual(result.status, "APPROVED", operation);
    if (operation === "AUTOMATED_ACCESS" || operation === "DOWNLOAD") {
      // Download necessarily requires automated access; the source-level denial
      // is the correct fail-closed reason and takes precedence over operation scope.
      assert.equal(result.reasonCodes[0], "SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED", operation);
    } else {
      assert.equal(result.reasonCodes[0], "OPERATION_NOT_EXPLICITLY_PERMITTED", operation);
    }
  }
});

test("rights matrix exposes the exact operation boundary", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const report = evaluateEvidencePackageRightsMatrix({ evidencePackage, canonicalSource, now: NOW });
  assert.equal(report.counts.approved, 1);
  assert.equal(report.counts.restricted, 0);
  assert.equal(report.counts.quarantined, 6);
  assert.equal(report.catalogMutationAllowed, false);
  assert.equal(report.automaticPublicationAllowed, false);
});

test("fails closed when the license notice hash is altered", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const changed = structuredClone(evidencePackage);
  changed.rights.licenseEvidence.notice += " altered";
  const result = evaluateEvidencePackageRights({ evidencePackage: changed, canonicalSource, operation: "PROCESS", now: NOW });
  assert.equal(result.reasonCodes[0], "PACKAGE_LICENSE_EVIDENCE_HASH_MISMATCH");
});

test("fails closed when the document hash does not match the license evidence", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const changed = structuredClone(evidencePackage);
  changed.document.sha256 = "0".repeat(64);
  const result = evaluateEvidencePackageRights({ evidencePackage: changed, canonicalSource, operation: "PROCESS", now: NOW });
  assert.equal(result.reasonCodes[0], "PACKAGE_DOCUMENT_HASH_MISMATCH");
});

test("fails closed when package and canonical source identities differ", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const changed = structuredClone(evidencePackage);
  changed.document.sourceId = "src-other";
  const result = evaluateEvidencePackageRights({ evidencePackage: changed, canonicalSource, operation: "PROCESS", now: NOW });
  assert.equal(result.reasonCodes[0], "PACKAGE_SOURCE_ID_MISMATCH");
});

test("does not broaden processing-only approval to code or robot-description assets", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const changed = structuredClone(evidencePackage);
  changed.rights.licenseEvidence.assetScope = "code_and_robot_models";
  const result = evaluateEvidencePackageRights({ evidencePackage: changed, canonicalSource, operation: "PROCESS", now: NOW });
  assert.equal(result.reasonCodes[0], "PACKAGE_RIGHTS_SCOPE_NOT_APPROVED");
});

test("does not mutate package or canonical source inputs", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const before = JSON.stringify({ evidencePackage, canonicalSource });
  evaluateEvidencePackageRightsMatrix({ evidencePackage, canonicalSource, now: NOW });
  assert.equal(JSON.stringify({ evidencePackage, canonicalSource }), before);
});
