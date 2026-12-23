import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extractEvidenceCandidates } from "../scripts/technical-evidence-extraction-engine.mjs";
import { compareCandidateToPackageClaim, runParol6EvidencePipeline } from "../scripts/parol6-evidence-pipeline.mjs";
import { buildParol6PdfReproducibilityReport } from "../scripts/parol6-pdf-reproducibility.mjs";

const NOW = "2026-12-04T10:00:00.000Z";
const sha256 = "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";

function pageText(rows) {
  return rows.join("\n") + "\n";
}

function parol6Text() {
  const pages = Array.from({ length: 402 }, () => "");
  pages[7] = pageText(["PAROL6 Robot Manual", "Applies to PAROL6 control board v2.0"]);
  pages[52] = pageText([
    "PAROL6 Robot Manual — PAROL6 release 1",
    "Degrees of freedom      6 revolute joints",
    "Reach      408 mm to flange; 434 mm to standard pneumatic gripper TCP",
    "Payload      1 kg near base; 0.5 kg across full workspace; tool included",
    "Repeatability      0.1 mm",
    "Weight      5.5 kg",
    "Material      3D-printed PETG; steel shafts and bearings",
    "Motors      NEMA 17 stepper motors, one per joint",
    "Gearing      Planetary gearboxes on joints 2, 3 and 6; HTD3 belts on joints 1, 3, 4 and 5",
    "Position reference      Limit switches on joints 2, 3 and 5; inductive sensors on joints 1, 4 and 6; no joint encoders",
    "Brakes      None; arm falls when motors lose power",
    "Power supply      24 V DC, 5 A recommended; 18 V minimum",
    "Power consumption      About 40 W typical",
    "Controller      PAROL6 control board with STM32F446 and six TMC5160 drivers",
    "PC connection      USB; serial at 3 Mbaud; 100 Hz command cycle",
    "Inputs and outputs      2 isolated inputs; 2 isolated outputs; E-stop input",
    "Buses      1 CAN bus for electric grippers; second bus is on the board but not populated",
    "Tool connections      M8 4-pin gripper connector (24 V, CAN); two pneumatic lines with 4 mm tube",
  ]);
  pages[53] = pageText([
    "Operating temperature      Room temperature; printed parts limit motor temperatures",
    "Mounting      6 base holes spaced for 30 × 30 mm aluminium profiles; clamps",
    "Joint ranges      J1 194.8° (±97.4°); J2 113.4°; J3 189.1°; J4 229.2° (±114.6°); J5 240.6° (±120.3°); J6 360° in software, mechanically unlimited",
    "Python API: maximum speed      Commander: maximum speed",
    "Joint 1      Python API 132 °/s      Commander 57 °/s",
    "Joint 2      Python API 70 °/s       Commander 51 °/s",
    "Joint 3      Python API 99 °/s       Commander 62 °/s",
  ]);
  pages[54] = pageText([
    "Joint 4      Python API 141 °/s      Commander 309 °/s",
    "Joint 5      Python API 141 °/s      Commander 309 °/s",
    "Joint 6      Python API 152 °/s      Commander 124 °/s",
    "Tool, linear      API 200 mm/s      Commander 60 mm/s",
    "Tool, angular     API 100 °/s       Commander 25 °/s",
  ]);
  pages[214] = pageText([
    "Payload      1 kg near base; 0.5 kg at full reach; tool included",
  ]);
  pages[401] = "End of document";
  return pages.join("\f");
}

async function fixtures() {
  const evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const canonicalSource = db.sources.find((item) => item.id === "src-0020");
  return { evidencePackage, db, canonicalSource };
}

function acquisitionReceipt(evidencePackage, extractionReport) {
  return {
    acquisitionStatus: "locally_processed_after_reviewer_permission",
    source: {
      sourceId: evidencePackage.document.sourceId,
      evidenceDocumentId: evidencePackage.id,
      sourcePageUrl: evidencePackage.document.sourceUrl,
      downloadUrl: evidencePackage.document.sourceUrl,
    },
    localDocument: {
      sha256: evidencePackage.document.sha256,
      sourceCaptureMethod: evidencePackage.document.sourceCaptureMethod,
      sourceCaptureTimestamp: evidencePackage.document.sourceCaptureTimestamp,
      sourceCaptureTimestampStatus: evidencePackage.document.sourceCaptureTimestampStatus,
    },
    rightsReview: { processingPermitted: true },
    verification: { factualVerification: "not_performed", catalogMutation: false },
    extraction: extractionReport,
  };
}

test("resolves exact compound candidate facts against their package claim", async () => {
  const { evidencePackage } = await fixtures();
  const materialClaim = evidencePackage.extraction.claims.find((item) => item.field === "Material");
  const material = {
    field: "material",
    extractedValue: "3D-printed PETG, steel shafts and bearings",
  };
  assert.equal(compareCandidateToPackageClaim(material, materialClaim).status, "supported");

  const rangeClaim = evidencePackage.extraction.claims.find((item) => item.field === "Joint ranges");
  for (const row of rangeClaim.tableRows) {
    const jointRange = {
      field: "joint_ranges",
      fieldLabel: row.label,
      extractedValue: row.value,
      evidenceLocator: { page: row.page, line: 1 },
    };
    const document = { pages: [{ page: 54, text: `${row.label} ${row.value}. The exact limits are on Joint limits and directions.` }] };
    assert.equal(compareCandidateToPackageClaim(jointRange, rangeClaim, document).status, "supported");
  }
  const alteredRange = {
    field: "joint_ranges",
    fieldLabel: "Joint 1",
    extractedValue: "194.9° (±97.4°)",
    evidenceLocator: { page: 54, line: 1 },
  };
  assert.equal(compareCandidateToPackageClaim(alteredRange, rangeClaim, {
    pages: [{ page: 54, text: "Joint 1 194.9° (±97.4°). The exact limits are on Joint limits and directions." }],
  }).reasonCode, "PACKAGE_REGISTERED_TABLE_ROW_VALUE_MISMATCH");
});

test("does not infer joint-speed values absent from the registered package claim", async () => {
  const { evidencePackage } = await fixtures();
  const speedClaim = evidencePackage.extraction.claims.find((item) => item.field === "Speed limits");
  const jointSpeed = {
    field: "joint_speed_limits",
    extractedValue: "132 °/s (15000 steps/s) | 395 °/s² | 57 °/s (6500 steps/s)",
  };
  const result = compareCandidateToPackageClaim(jointSpeed, speedClaim);
  assert.equal(result.status, "not_fully_supported");
  assert.equal(result.reasonCode, "PACKAGE_SPEED_TABLE_ROW_NOT_REGISTERED");
});

test("separates reach measurement from the joint-axis qualifier number", async () => {
  const { evidencePackage } = await fixtures();
  const reachClaim = evidencePackage.extraction.claims.find((item) => item.field === "Reach");
  const candidate = {
    field: "reach",
    extractedValue: "408 mm to the flange, 434 mm to the standard pneumatic gripper's TCP, from the axis of joint 1",
  };
  const document = { pages: [{ page: 53, text: "Reach 408 mm to the flange, 434 mm to the standard pneumatic gripper's TCP, from the axis of joint 1." }] };
  assert.equal(compareCandidateToPackageClaim(candidate, reachClaim, document).status, "supported");
});

test("accepts speed table detail only when the exact row, label and page are registered", async () => {
  const { evidencePackage } = await fixtures();
  const speedClaim = evidencePackage.extraction.claims.find((item) => item.field === "Speed limits");
  const row = speedClaim.tableRows.find((item) => item.label === "Joint 1");
  const candidate = {
    field: "joint_speed_limits",
    fieldLabel: "Joint 1",
    extractedValue: row.value,
    evidenceLocator: { page: 54, line: 8 },
  };
  const document = { pages: [{ page: 54, text: "The speed limits are set in the PC software, not in the firmware. Joint 1 132 °/s (15000 steps/s) 395 °/s² 57 °/s (6500 steps/s)" }] };
  assert.equal(compareCandidateToPackageClaim(candidate, speedClaim, document).status, "supported");

  const altered = { ...candidate, extractedValue: row.value.replace("395", "396") };
  assert.equal(compareCandidateToPackageClaim(altered, speedClaim, document).reasonCode, "PACKAGE_REGISTERED_TABLE_ROW_VALUE_MISMATCH");

  const wrongPage = { ...candidate, evidenceLocator: { page: 55, line: 8 } };
  assert.equal(compareCandidateToPackageClaim(wrongPage, speedClaim, document).reasonCode, "PACKAGE_SPEED_TABLE_ROW_NOT_REGISTERED");
});

test("verifies contextual qualifiers on their separately registered PDF pages", async () => {
  const { evidencePackage } = await fixtures();
  const payloadClaim = evidencePackage.extraction.claims.find((item) => item.field === "Payload");
  const payload = { field: "payload", extractedValue: "1 kg near the base, 0.5 kg across the full workspace" };
  const payloadDoc = { pages: [{ page: 215, text: "Payload 1 kg near the base, 0.5 kg at full reach, the tool included." }] };
  assert.equal(compareCandidateToPackageClaim(payload, payloadClaim, payloadDoc).status, "supported");
  const incompletePayload = { ...payload, extractedValue: "1 kg near the base" };
  assert.equal(
    compareCandidateToPackageClaim(incompletePayload, payloadClaim, payloadDoc).reasonCode,
    "CANDIDATE_MISSING_PACKAGE_NUMERIC_FACTS",
  );

  const repeatabilityClaim = evidencePackage.extraction.claims.find((item) => item.field === "Repeatability");
  const repeatability = { field: "repeatability", extractedValue: "0.1 mm" };
  const repeatabilityDoc = { pages: [{ page: 72, text: "The real resolution under load is coarser than the table, which is why repeatability is specified at 0.1 mm." }] };
  assert.equal(compareCandidateToPackageClaim(repeatability, repeatabilityClaim, repeatabilityDoc).status, "supported");

  assert.equal(compareCandidateToPackageClaim(payload, payloadClaim, { pages: [] }).status, "insufficient_evidence");
});

test("runs PAROL6 package through extraction, scoped rights, matching and read-only review queue", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  const toolSpeedCandidates = extractionReport.candidates.filter((candidate) => candidate.field === "tool_speed_limits");
  assert.equal(toolSpeedCandidates.length, 2);
  assert.ok(toolSpeedCandidates.some((candidate) => /Tool, linear/.test(candidate.exactMatch)));
  assert.ok(toolSpeedCandidates.some((candidate) => /Tool, angular/.test(candidate.exactMatch)));
  assert.ok(toolSpeedCandidates.find((candidate) => /Tool, angular/.test(candidate.exactMatch)).exactMatch.includes("100 °/s"));

  const result = runParol6EvidencePipeline({
    evidencePackage, canonicalSource, db, extractionReport, acquisitionReport: acquisitionReceipt(evidencePackage, extractionReport), now: NOW,
  });
  const controllerComparison = result.matchingReport.matches.find((item) => item.catalog?.specification === "Controller");
  assert.equal(controllerComparison?.field, "control");
  assert.match(controllerComparison?.evidence?.exactMatch ?? "", /^Controller \|/);

  assert.equal(result.rightsDecision.status, "APPROVED");
  assert.equal(result.extraction.pages, 402);
  assert.equal(result.coverage.packageClaims, 21);
  assert.equal(result.coverage.coveredPackageClaims, 21);
  assert.equal(result.coverage.uncoveredPackageClaims, 0);
  assert.equal(result.coverage.normalizedMatchingClaims, 22);
  assert.equal(result.matchingReport.counts.noMatchingEvidence, 0);
  assert.equal(result.sourcePageVerification.length, result.matchingReport.matches.length);
  assert.equal(result.sourcePageVerificationSummary.unlinked, 0);
  assert.ok(result.sourcePageVerification.every((item) => item.candidateId && item.claimId && Number.isInteger(item.packageClaimIndex)));
  assert.equal(result.sourcePageVerificationSummary.insufficientEvidence, result.sourcePageVerification.length);
  assert.equal(result.policy.sourcePageVerificationPerformed, false);
  assert.ok(result.reviewQueue.counts.open > 0);
  assert.equal(result.reviewQueue.policy.automaticApproval, false);
  assert.equal(result.reviewQueue.policy.catalogMutated, false);
  assert.equal(result.policy.catalogMutationAllowed, false);
});

test("requires acquisition receipt and binds its capture provenance to the package", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage, canonicalSource, db, extractionReport, now: NOW,
  }), /acquisition receipt/);

  const receipt = acquisitionReceipt(evidencePackage, extractionReport);
  receipt.localDocument.sourceCaptureTimestamp = "2026-11-22T08:00:00.000Z";
  receipt.localDocument.sourceCaptureTimestampStatus = "recorded";
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage, canonicalSource, db, extractionReport, acquisitionReport: receipt, now: NOW,
  }), /capture provenance differs/);
});

test("reproduces all 21 registered PDF locators with exact PAROL6 configuration context", async () => {
  const { evidencePackage } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    manufacturerId: "source-robotics",
    configurationId: "control board v2.0",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  const report = buildParol6PdfReproducibilityReport({ evidencePackage, extractionReport });
  assert.equal(report.status, "REPRODUCIBLE_LOCATORS_PRESENT_REVIEW_PENDING");
  assert.equal(report.counts.expectedCandidates, 21);
  assert.equal(report.counts.candidatesAtRegisteredLocators, 21);
  assert.equal(report.counts.missingAtRegisteredLocators, 0);
  assert.equal(report.context.configurationMentionStatus, "mention_found");
  assert.equal(report.policy.catalogMutation, false);
  assert.equal(report.policy.automaticApproval, false);
  assert.equal(report.policy.factualVerificationPerformed, false);
});

test("rejects caller-supplied rights that differ from the canonical Source Registry", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  const forgedSource = structuredClone(canonicalSource);
  forgedSource.rights.automatedAccessPermitted = true;
  forgedSource.rights.processingPermitted = false;
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage, canonicalSource: forgedSource, db, extractionReport,
    acquisitionReport: acquisitionReceipt(evidencePackage, extractionReport), now: NOW,
  }), /differs from the canonical Source Registry record/);
});

test("fails closed if the extraction report belongs to a different PDF", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  extractionReport.document.sha256 = "0".repeat(64);
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage, canonicalSource, db, extractionReport,
    acquisitionReport: acquisitionReceipt(evidencePackage, extractionReport), now: NOW,
  }), /acquisition-to-extraction binding failed/);
});

test("fails closed if a candidate has a different source identity", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  extractionReport.candidates[0].sourceId = "src-other";
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage, canonicalSource, db, extractionReport,
    acquisitionReport: acquisitionReceipt(evidencePackage, extractionReport), now: NOW,
  }), /source\/model identity or locator/);
});

test("fails closed if scoped processing rights are not approved", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    documentId: evidencePackage.id,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  const changed = structuredClone(evidencePackage);
  changed.rights.operationScope = ["PROCESS", "DOWNLOAD"];
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage: changed, canonicalSource, db, extractionReport,
    acquisitionReport: acquisitionReceipt(evidencePackage, extractionReport), now: NOW,
  }), /Rights Decision Engine/);
});
