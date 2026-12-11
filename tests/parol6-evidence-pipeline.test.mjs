import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { extractEvidenceCandidates } from "../scripts/technical-evidence-extraction-engine.mjs";
import { runParol6EvidencePipeline } from "../scripts/parol6-evidence-pipeline.mjs";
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
    "Joint              Python API: maximum speed          Python API: acceleration       Commander: maximum speed",
    "Joint 1            132 °/s (15000 steps/s)            395 °/s²                       57 °/s (6500 steps/s)",
    "Joint 2            70 °/s (25000 steps/s)             211 °/s²                       51 °/s (18000 steps/s)",
    "Joint 3            99 °/s (32000 steps/s)             298 °/s²                       62 °/s (20000 steps/s)",
  ]);
  pages[54] = pageText([
    "Joint              Python API: maximum speed          Python API: acceleration        Commander: maximum speed",
    "Joint 4            141 °/s (10000 steps/s)            422 °/s²                        309 °/s (22000 steps/s)",
    "Joint 5            141 °/s (10000 steps/s)            422 °/s²                        309 °/s (22000 steps/s)",
    "Joint 6            152 °/s (27000 steps/s)            456 °/s²                        124 °/s (22000 steps/s)",
    "Tool, linear       200 mm/s                           550 mm/s²                       60 mm/s",
    "Tool,              100 °/s                            275 °/s²                        25 °/s",
    "  angular",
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

test("runs PAROL6 package through extraction, scoped rights, matching and read-only review queue", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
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
    evidencePackage, canonicalSource, db, extractionReport, now: NOW,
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
  assert.ok(result.reviewQueue.counts.open > 0);
  assert.equal(result.reviewQueue.policy.automaticApproval, false);
  assert.equal(result.reviewQueue.policy.catalogMutated, false);
  assert.equal(result.policy.catalogMutationAllowed, false);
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
    evidencePackage, canonicalSource: forgedSource, db, extractionReport, now: NOW,
  }), /differs from the canonical Source Registry record/);
});

test("fails closed if the extraction report belongs to a different PDF", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  extractionReport.document.sha256 = "0".repeat(64);
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage, canonicalSource, db, extractionReport, now: NOW,
  }), /document SHA-256/);
});

test("fails closed if a candidate has a different source identity", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
    sourceUrl: evidencePackage.document.sourceUrl,
    sourceId: evidencePackage.document.sourceId,
    modelId: "parol6",
    modelName: "PAROL6",
    documentRevision: evidencePackage.document.revision,
    documentDate: evidencePackage.document.publishedDate,
  });
  extractionReport.candidates[0].sourceId = "src-other";
  assert.throws(() => runParol6EvidencePipeline({
    evidencePackage, canonicalSource, db, extractionReport, now: NOW,
  }), /source\/model identity or locator/);
});

test("fails closed if scoped processing rights are not approved", async () => {
  const { evidencePackage, db, canonicalSource } = await fixtures();
  const extractionReport = extractEvidenceCandidates({
    text: parol6Text(),
    documentContentType: "application/pdf",
    documentSha256: sha256,
    documentName: evidencePackage.document.localFileName,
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
    evidencePackage: changed, canonicalSource, db, extractionReport, now: NOW,
  }), /Rights Decision Engine/);
});
