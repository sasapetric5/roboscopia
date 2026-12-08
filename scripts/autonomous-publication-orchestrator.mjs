import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildAutonomousPublicationGates } from "./autonomous-publication-gate-adapter.mjs";
import { processPublicationCandidate } from "./autonomous-publication-controller.mjs";
import { createAtomicCatalogPublisherAdapter } from "./autonomous-catalog-publication-adapter.mjs";

/**
 * End-to-end orchestration seam: evaluate real upstream reports, then pass the
 * resulting ten gates to the fail-closed publication controller and atomic publisher.
 */
export async function runAutonomousPublication({
  candidate,
  record,
  sourceVerificationReport,
  matchingReport,
  rightsDecisions = [],
  mediaOperationDecisions = [],
  qualityGates = {},
  publish,
  catalogPath,
  lockPath,
  publicRoot,
  validateCatalog,
  expectedCatalogSha256,
  recordAudit,
  enqueueQuarantine,
  now,
} = {}) {
  const readinessCatalogSha256 = expectedCatalogSha256 ??
    (typeof catalogPath === "string" && catalogPath.trim()
      ? createHash("sha256").update(await readFile(catalogPath)).digest("hex")
      : undefined);
  const gateReport = buildAutonomousPublicationGates({
    candidate,
    sourceVerificationReport,
    matchingReport,
    rightsDecisions,
    mediaOperationDecisions,
    qualityGates,
  });
  const effectivePublish = typeof publish === "function"
    ? publish
    : createAtomicCatalogPublisherAdapter({
      catalogPath,
      lockPath,
      publicRoot,
      validateCatalog,
    });
  const publication = await processPublicationCandidate({
    candidateId: candidate.id,
    gates: gateReport.gates,
    record,
    candidate,
    sourceVerificationReport,
    rightsDecisions,
    mediaOperationDecisions,
    expectedCatalogSha256: readinessCatalogSha256,
    publish: effectivePublish,
    recordAudit,
    enqueueQuarantine,
    now,
  });
  return { gateReport, publication };
}
