import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const sha256Pattern = /^[a-f0-9]{64}$/i;
const normalize = (value) => String(value ?? "").normalize("NFKC").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");

const FIELD_MAP = new Map([
  ["degrees of freedom", "degrees_of_freedom"],
  ["reach", "reach"],
  ["payload", "payload"],
  ["repeatability", "repeatability"],
  ["weight", "mass"],
  ["mass", "mass"],
  ["material", "material"],
  ["motors", "motors"],
  ["gearing", "gearing"],
  ["position reference", "position_reference"],
  ["brakes", "brakes"],
  ["power supply", "power_supply"],
  ["power consumption", "power"],
  ["controller", "control"],
  ["pc connection", "pc_connection"],
  ["inputs and outputs", "inputs_outputs"],
  ["buses", "buses"],
  ["tool connections", "tool_connections"],
  ["mounting", "mounting"],
  ["operating temperature", "operating_temperature"],
  ["joint ranges", "joint_ranges"],
  ["speed limits", "speed_limits"],
]);

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function stableCandidateId(packageId, index, claim) {
  return createHash("sha256")
    .update([packageId, index, claim.field, claim.value, claim.locator].join("|"))
    .digest("hex").slice(0, 24);
}

/**
 * Converts a rights-scoped, source-linked evidence package into read-only
 * matcher input. It preserves candidate text and never fabricates quotations.
 */
export function buildEvidencePackageMatchingInput({
  database, documentRegistry, evidencePackage, sourceReport,
}) {
  requireCondition(database && Array.isArray(database.records) && Array.isArray(database.sources),
    "Canonical database must contain records and sources.");
  requireCondition(documentRegistry && Array.isArray(documentRegistry.sources),
    "Document registry must contain sources.");
  requireCondition(evidencePackage?.schemaVersion === "1.0.0",
    "Evidence package schemaVersion 1.0.0 is required.");
  requireCondition(sourceReport && Array.isArray(sourceReport.claims),
    "Source verification report must contain claims.");

  const doc = evidencePackage.document ?? {};
  const rights = evidencePackage.rights ?? {};
  const extraction = evidencePackage.extraction ?? {};
  const review = evidencePackage.review ?? {};
  const registered = documentRegistry.sources.find((item) => item.id === evidencePackage.id);
  requireCondition(registered, "Evidence package is not registered.");
  requireCondition(Array.isArray(registered.modelIds) && registered.modelIds.length === 1,
    "Pilot must resolve to exactly one catalog model.");
  requireCondition(registered.pilotOnly === false,
    "Pilot model must be explicitly linked to the catalog.");
  requireCondition(registered.acquisition?.status === "processed" &&
    registered.acquisition?.rightsReview === "approved" &&
    registered.acquisition?.processingPermission === true,
  "Document registry does not authorize processing.");
  requireCondition(rights.status === "approved_for_scoped_processing" &&
    Array.isArray(rights.operationScope) && rights.operationScope.includes("PROCESS"),
  "Evidence package does not grant the PROCESS operation.");
  requireCondition(rights.licenseEvidence?.documentSha256 === doc.sha256 &&
    rights.licenseEvidence?.licenseId === "CC-BY-SA-4.0",
  "Scoped license evidence is not bound to this document hash.");
  requireCondition(sha256Pattern.test(doc.sha256 ?? "") &&
    doc.sha256 === registered.acquisition.sha256,
  "Document SHA-256 does not match the registered acquisition.");
  requireCondition(doc.byteSize === registered.acquisition.byteSize &&
    doc.pageCount === registered.acquisition.pageCount,
  "Document size or page count does not match the registered acquisition.");
  requireCondition(doc.sourceId === registered.canonicalSourceId &&
    (doc.sourceUrl === registered.sourcePageUrl || doc.sourceUrl === registered.downloadUrl),
  "Document source identity does not match its canonical registry entry.");
  requireCondition(extraction.status === "extracted_unverified_candidates" &&
    Array.isArray(extraction.claims) && extraction.claims.length > 0,
  "Only non-empty extracted_unverified_candidates may enter matching.");
  requireCondition(review.factualVerification === "not_performed" &&
    review.humanClaimApproval === "pending" && review.catalogMutation === false,
  "Evidence package review state is not safely unverified/read-only.");

  const modelId = registered.modelIds[0];
  const model = database.records.find((record) => record.id === modelId);
  requireCondition(model, "Registered pilot model does not exist in the canonical catalog.");
  const canonicalSource = database.sources.find((source) => source.id === registered.canonicalSourceId);
  requireCondition(canonicalSource && canonicalSource.reviewStatus === "verified" &&
    canonicalSource.authorityTier === "manufacturer_primary" &&
    canonicalSource.rights?.processingPermitted === true,
  "Canonical manufacturer source is not verified for scoped processing.");

  const links = registered.catalogClaims;
  requireCondition(Array.isArray(links) && links.length === extraction.claims.length,
    "Every extracted candidate must have exactly one registered catalog-claim link.");

  const claimsBySpecification = new Map();
  for (const claim of sourceReport.claims) {
    if (claim.modelId !== modelId || claim.sourceId !== doc.sourceId) continue;
    const key = normalize(claim.specification);
    if (!claimsBySpecification.has(key)) claimsBySpecification.set(key, []);
    claimsBySpecification.get(key).push(claim);
  }

  const enrichedClaims = [];
  const seenSpecifications = new Set();
  for (const link of links) {
    requireCondition(link.modelId === modelId && link.catalogSourceId === doc.sourceId,
      "Catalog claim link points to a different model or source.");
    const key = normalize(link.specification);
    requireCondition(!seenSpecifications.has(key), "Duplicate catalog claim link detected.");
    seenSpecifications.add(key);
    const matches = claimsBySpecification.get(key) ?? [];
    requireCondition(matches.length === 1, "Catalog claim must resolve to exactly one source-verification claim: " + link.specification);
    const claim = matches[0];
    requireCondition(String(claim.value) === String(link.catalogValue) &&
      String(claim.unit ?? "") === String(link.unit ?? ""),
    "Registered catalog claim value/unit differs from the canonical catalog claim: " + link.specification);
    enrichedClaims.push({
      ...claim,
      documentId: evidencePackage.id,
      documentRevision: doc.revision,
      documentSha256: doc.sha256,
    });
  }

  const candidates = extraction.claims.map((claim, index) => {
    requireCondition(claim && typeof claim.field === "string" && typeof claim.value === "string" &&
      claim.value.trim() && typeof claim.locator === "string" && claim.locator.trim() &&
      claim.status === "extracted_unverified",
    "Candidate " + index + " is missing required unverified value/locator metadata.");
    const field = FIELD_MAP.get(normalize(claim.field));
    requireCondition(field, "Unsupported PAROL6 candidate field: " + claim.field);
    return {
      candidateId: stableCandidateId(evidencePackage.id, index, claim),
      candidateType: "technical_specification",
      field,
      fieldLabel: claim.field,
      extractedValue: claim.value,
      valueQualifier: Boolean(claim.qualifier),
      unit: "",
      evidenceLocator: claim.locator,
      documentId: evidencePackage.id,
      documentName: doc.title,
      documentSha256: doc.sha256,
      documentRevision: doc.revision,
      documentDate: doc.publishedDate,
      sourceUrl: doc.sourceUrl,
      sourceId: doc.sourceId,
      relatedSourceIds: registered.relatedSourceIds ?? [],
      modelId,
      modelName: model.model,
      manufacturerId: model.manufacturerId,
      modelMentionStatus: "not_checked",
      configurationId: null,
      configurationMentionStatus: "not_checked",
      reviewStatus: "extracted_unverified",
      factualVerification: "not_performed",
      extractionOrigin: "curated_evidence_package",
      // No exactMatch/evidenceQuote is emitted: the package contains locators,
      // not verbatim source excerpts.
    };
  });

  return {
    sourceReport: { ...sourceReport, claims: sourceReport.claims.map((claim) => {
      const enriched = enrichedClaims.find((item) => item.claimId === claim.claimId);
      return enriched ?? claim;
    }) },
    extractionReport: {
      extractionVersion: "evidence-package-adapter/1.0.0",
      document: {
        documentId: evidencePackage.id,
        documentSha256: doc.sha256,
        revision: doc.revision,
        sourceId: doc.sourceId,
      },
      policy: {
        catalogMutated: false,
        factualVerificationPerformed: false,
        automaticApproval: false,
        quotationsFabricated: false,
      },
      counts: { candidates: candidates.length },
      candidates,
    },
    counts: { linkedClaims: enrichedClaims.length, candidates: candidates.length },
    policy: { readOnly: true, catalogMutation: false, automaticApproval: false },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
  };
  const databasePath = resolve(option("--data", "data/robots.json"));
  const registryPath = resolve(option("--registry", "data/evidence-document-registry.json"));
  const packagePath = resolve(option("--package", "data/evidence-packages/source-robotics-parol6-release1-2026-a.json"));
  const sourceReportPath = resolve(option("--source-report", "artifacts/phase1/source-verification-report.json"));
  const sourceReportOutput = resolve(option("--source-report-output", "artifacts/phase1/parol6-source-verification-report.json"));
  const candidatesOutput = resolve(option("--candidates-output", "artifacts/phase1/parol6-evidence-candidates.json"));
  const [database, documentRegistry, evidencePackage, sourceReport] = await Promise.all([
    readFile(databasePath, "utf8").then(JSON.parse),
    readFile(registryPath, "utf8").then(JSON.parse),
    readFile(packagePath, "utf8").then(JSON.parse),
    readFile(sourceReportPath, "utf8").then(JSON.parse),
  ]);
  const result = buildEvidencePackageMatchingInput({ database, documentRegistry, evidencePackage, sourceReport });
  await Promise.all([
    writeFile(sourceReportOutput, JSON.stringify(result.sourceReport, null, 2) + "\n"),
    writeFile(candidatesOutput, JSON.stringify(result.extractionReport, null, 2) + "\n"),
  ]);
  process.stdout.write(JSON.stringify({
    status: "ADAPTER_INPUT_READY_REVIEW_PENDING",
    ...result.counts,
    catalogMutation: false,
    automaticApproval: false,
    sourceReportOutput,
    candidatesOutput,
  }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write("Evidence package matching adapter failed: " + error.message + "\n");
    process.exitCode = 2;
  });
}
