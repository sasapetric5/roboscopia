import { evaluateRightsDecision } from "./rights-decision-engine.mjs";
import { discoverManufacturerDocuments } from "./source-discovery-acquisition.mjs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function parseHttps(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    return url;
  } catch { return null; }
}

/**
 * Performs network discovery only when the global policy and every source/document
 * gate explicitly authorize automated access and download for the exact URL.
 */
export async function runPolicyAwareDocumentDiscovery({
  sourceRegistry, documentRegistry, fetchImpl = fetch, userAgent
} = {}) {
  if (!Array.isArray(sourceRegistry?.sources) || !Array.isArray(documentRegistry?.sources)) {
    throw new TypeError("CANONICAL_REGISTRIES_REQUIRED");
  }
  const policy = documentRegistry.policy ?? {};
  const policyBlocks = [];
  if (policy.networkAutomation !== true) policyBlocks.push("NETWORK_AUTOMATION_DISABLED_BY_REGISTRY_POLICY");
  if (policy.scraping === true) policyBlocks.push("SCRAPING_DISABLED_BY_REGISTRY_POLICY");
  if (policy.automaticPdfDownload !== true) policyBlocks.push("AUTOMATIC_PDF_DOWNLOAD_DISABLED_BY_REGISTRY_POLICY");
  if (policyBlocks.length) {
    return { schemaVersion: "1.0.0", status: "NOT_RUN_POLICY_BLOCKED", candidates: [], rejected: [],
      policy: { networkRequestsMade: false, reasonCodes: policyBlocks } };
  }

  const authorizedSources = [];
  const rejected = [];
  for (const source of sourceRegistry.sources) {
    const docs = documentRegistry.sources.filter(doc =>
      doc?.canonicalSourceId === source?.id && doc?.sourcePageUrl === (source?.canonicalUrl ?? source?.url) &&
      typeof doc?.downloadUrl === "string" && doc?.officialHost
    );
    for (const doc of docs) {
      const reasons = [];
      if (source.reviewStatus !== "verified") reasons.push("SOURCE_NOT_VERIFIED");
      if (!["manufacturer_primary", "independent_primary"].includes(source.authorityTier)) reasons.push("SOURCE_AUTHORITY_NOT_APPROVED");
      if (source.rights?.processingPermitted !== true) reasons.push("SOURCE_PROCESSING_NOT_PERMITTED");
      if (source.rights?.automatedAccessPermitted !== true) reasons.push("SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED");
      if (doc.acquisition?.processingPermission !== true) reasons.push("DOCUMENT_PROCESSING_PERMISSION_NOT_CONFIRMED");
      if (doc.rightsEvidence?.documentUrl !== doc.downloadUrl) reasons.push("RIGHTS_EVIDENCE_URL_MISMATCH");
      if (doc.rightsEvidence?.permissions?.automatedAccess !== true) reasons.push("DOCUMENT_AUTOMATED_ACCESS_NOT_EXPLICITLY_PERMITTED");
      if (doc.rightsEvidence?.permissions?.download !== true) reasons.push("DOCUMENT_DOWNLOAD_NOT_EXPLICITLY_PERMITTED");
      if (!/^([a-f0-9]{64})$/i.test(doc.rightsEvidence?.sha256 ?? "") || !doc.rightsEvidence?.locator || !doc.rightsEvidence?.evidenceKind || !doc.rightsEvidence?.licenseId || !parseHttps(doc.rightsEvidence?.url)) reasons.push("DOCUMENT_RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE");
      let download;
      try { download = new URL(doc.downloadUrl); } catch { download = null; }
      if (!download || download.protocol !== "https:" || download.hostname !== doc.officialHost) reasons.push("UNSAFE_OR_UNREGISTERED_DOWNLOAD_HOST");
      if (reasons.length === 0) {
        const rightsDocument = {
          id: doc.id, sourceId: source.id, assetId: doc.assetId,
          url: download.toString(), rightsEvidence: doc.rightsEvidence
        };
        for (const operation of ["AUTOMATED_ACCESS", "DOWNLOAD"]) {
          const decision = evaluateRightsDecision({
            source, document: rightsDocument, operation,
            context: { robotsAllowed: true, downloadAuthorizationConfirmed: true },
            now: new Date().toISOString()
          });
          if (!["APPROVED", "RESTRICTED"].includes(decision.status)) {
            reasons.push(operation + "_RIGHTS_ENGINE_" + (decision.reasonCodes?.[0] ?? "NOT_APPROVED"));
          }
        }
      }
      if (reasons.length) {
        rejected.push({ sourceId: source.id, documentId: doc.id, reasonCodes: reasons });
        continue;
      }
      authorizedSources.push({
        id: source.id, url: source.canonicalUrl ?? source.url,
        documentId: doc.id, documentUrl: doc.downloadUrl
      });
    }
  }
  if (!authorizedSources.length) {
    return { schemaVersion: "1.0.0", status: "NO_SOURCE_WITH_EXPLICIT_AUTOMATION_AUTHORIZATION",
      candidates: [], rejected, policy: { networkRequestsMade: false, authorizedSourceCount: 0 } };
  }
  const report = await discoverManufacturerDocuments({ sourceUrls: authorizedSources, fetchImpl, userAgent });
  return { ...report, status: "DISCOVERY_COMPLETED", rejected: [...rejected, ...(report.rejected ?? [])],
    policy: { ...report.policy, networkRequestsMade: true, authorizedSourceCount: authorizedSources.length } };
}

/**
 * Joins discovered URLs to canonical source/document/model records.
 * This is a read-only planning stage: it never downloads, processes, mutates,
 * or publishes. Only an exact document URL match can become download-eligible.
 */
export function buildAutomatedDocumentIntakePlan({
  sourceRegistry, documentRegistry, discoveryReport, now = new Date().toISOString()
} = {}) {
  if (!Array.isArray(sourceRegistry?.sources) || !Array.isArray(sourceRegistry?.records)) {
    throw new TypeError("CANONICAL_SOURCE_AND_MODEL_REGISTRY_REQUIRED");
  }
  if (!Array.isArray(documentRegistry?.sources)) throw new TypeError("CANONICAL_DOCUMENT_REGISTRY_REQUIRED");
  if (!Array.isArray(discoveryReport?.candidates)) throw new TypeError("DISCOVERY_CANDIDATES_REQUIRED");

  const policy = documentRegistry.policy ?? {};
  const seenUrls = new Set();
  const items = discoveryReport.candidates.map(candidate => {
    const url = parseHttps(candidate?.url);
    if (!url || candidate?.robotsAllowed !== true) {
      return { url: candidate?.url ?? null, status: "QUARANTINED_UNSAFE_DISCOVERY", reasonCodes: ["UNSAFE_URL_OR_ROBOTS_NOT_ALLOWED"], downloadEligible: false, parol6DispatchEligible: false };
    }
    const normalizedUrl = url.toString();
    if (seenUrls.has(normalizedUrl)) {
      return { url: normalizedUrl, status: "DUPLICATE_DISCOVERY_CANDIDATE", reasonCodes: ["DUPLICATE_URL_IN_DISCOVERY_BATCH"], downloadEligible: false, parol6DispatchEligible: false };
    }
    seenUrls.add(normalizedUrl);

    const source = sourceRegistry.sources.find(entry => entry?.id === candidate.sourceId);
    if (!source) return { url: normalizedUrl, sourceId: candidate.sourceId ?? null, status: "QUARANTINED_SOURCE_IDENTITY", reasonCodes: ["CANONICAL_SOURCE_NOT_FOUND"], downloadEligible: false, parol6DispatchEligible: false };

    const exactDocs = documentRegistry.sources.filter(doc =>
      doc?.canonicalSourceId === source.id && doc?.downloadUrl === normalizedUrl &&
      doc?.officialHost === url.hostname
    );
    const document = candidate.documentId
      ? exactDocs.find(doc => doc.id === candidate.documentId)
      : exactDocs.length === 1 ? exactDocs[0] : null;
    if (exactDocs.length !== 1 || !document) {
      return {
        url: normalizedUrl, sourceId: source.id,
        status: "QUARANTINED_DOCUMENT_IDENTITY",
        reasonCodes: [exactDocs.length > 1 ? "MULTIPLE_EXACT_DOCUMENT_MATCHES" : "NO_UNIQUE_EXACT_DOCUMENT_MATCH"],
        downloadEligible: false, parol6DispatchEligible: false
      };
    }

    const modelIds = Array.isArray(document.modelIds) ? document.modelIds : [];
    const modelMatches = modelIds.map(id => sourceRegistry.records.filter(record => record?.id === id));
    if (!modelIds.length || modelMatches.some(matches => matches.length !== 1)) {
      return { url: normalizedUrl, sourceId: source.id, documentId: document.id, modelIds, status: "QUARANTINED_MODEL_IDENTITY", reasonCodes: ["MODEL_ID_NOT_UNIQUELY_REGISTERED"], downloadEligible: false, parol6DispatchEligible: false };
    }

    if (["acquired", "processed"].includes(document.acquisition?.status)) {
      return { url: normalizedUrl, sourceId: source.id, documentId: document.id, modelIds, status: document.acquisition.status === "processed" ? "ALREADY_PROCESSED_NO_REDOWNLOAD" : "ALREADY_ACQUIRED_NO_REDOWNLOAD", reasonCodes: [], downloadEligible: false, parol6DispatchEligible: false };
    }
    if (document.acquisition?.sha256 && sourceRegistry.sources.some(entry =>
      documentRegistry.sources.some(other => other.id !== document.id && other.acquisition?.sha256 === document.acquisition.sha256)
    )) {
      return { url: normalizedUrl, sourceId: source.id, documentId: document.id, modelIds, status: "DUPLICATE_CONTENT_HASH", reasonCodes: ["SHA256_ALREADY_REGISTERED"], downloadEligible: false, parol6DispatchEligible: false };
    }

    const blocked = [];
    if (policy.networkAutomation !== true) blocked.push("NETWORK_AUTOMATION_DISABLED_BY_REGISTRY_POLICY");
    if (policy.scraping === true) blocked.push("SCRAPING_DISABLED_BY_REGISTRY_POLICY");
    if (policy.automaticPdfDownload !== true) blocked.push("AUTOMATIC_PDF_DOWNLOAD_DISABLED_BY_REGISTRY_POLICY");
    if (source.reviewStatus !== "verified") blocked.push("SOURCE_NOT_VERIFIED");
    if (source.authorityTier !== "manufacturer_primary" && source.authorityTier !== "independent_primary") blocked.push("SOURCE_AUTHORITY_NOT_APPROVED");
    if (source.rights?.processingPermitted !== true) blocked.push("SOURCE_PROCESSING_NOT_PERMITTED");
    if (source.rights?.automatedAccessPermitted !== true) blocked.push("SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED");
    if (document.acquisition?.processingPermission !== true) blocked.push("DOCUMENT_PROCESSING_PERMISSION_NOT_CONFIRMED");
    if (blocked.length) {
      return { url: normalizedUrl, sourceId: source.id, documentId: document.id, modelIds, status: "BLOCKED_BY_POLICY_OR_SOURCE_RIGHTS", reasonCodes: blocked, downloadEligible: false, parol6DispatchEligible: false };
    }

    const rightsDecision = evaluateRightsDecision({
      source,
      document: {
        id: document.id, sourceId: source.id, assetId: document.assetId,
        url: normalizedUrl, rightsEvidence: document.rightsEvidence
      },
      operation: "DOWNLOAD",
      context: { robotsAllowed: true, downloadAuthorizationConfirmed: true },
      now
    });
    if (!["APPROVED", "RESTRICTED"].includes(rightsDecision.status)) {
      return { url: normalizedUrl, sourceId: source.id, documentId: document.id, modelIds, status: "BLOCKED_EXACT_DOWNLOAD_RIGHTS", reasonCodes: rightsDecision.reasonCodes, downloadEligible: false, parol6DispatchEligible: false };
    }

    return {
      url: normalizedUrl, sourceId: source.id, documentId: document.id, modelIds,
      status: "READY_FOR_EXISTING_DOWNLOAD_GATE",
      reasonCodes: [], rightsDecision, downloadEligible: true,
      parol6DispatchEligible: false,
      nextGate: "After authorized download, bind actual SHA-256 and independently approve PROCESS rights before PAROL6 dispatch."
    };
  });

  const counts = {};
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  return {
    schemaVersion: "1.0.0",
    mode: "automated_intake_plan_only",
    status: "completed",
    discoveryStatus: discoveryReport.status ?? "candidates_supplied",
    candidateCount: items.length,
    counts,
    items,
    policy: {
      networkRequestsMadeByPlanner: false,
      downloadsPerformed: false,
      processingPerformed: false,
      rightsGranted: false,
      catalogMutation: false,
      publicationAllowed: false,
      parol6DispatchRequiresActualHashAndSeparateProcessRights: true,
      humanReviewOnlyForUnresolvedIdentityOrRightsExceptions: true
    }
  };
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const sourcePath = resolve(args.find((value, index) => args[index - 1] === "--source-registry") || "data/robots.json");
  const documentPath = resolve(args.find((value, index) => args[index - 1] === "--document-registry") || "data/evidence-document-registry.json");
  const [sourceText, documentText] = await Promise.all([
    readFile(sourcePath, "utf8"), readFile(documentPath, "utf8")
  ]);
  const sourceRegistry = JSON.parse(sourceText);
  const documentRegistry = JSON.parse(documentText);
  const discoveryReport = await runPolicyAwareDocumentDiscovery({ sourceRegistry, documentRegistry });
  const report = buildAutomatedDocumentIntakePlan({ sourceRegistry, documentRegistry, discoveryReport });
  process.stdout.write(json ? JSON.stringify(report, null, 2) + "\n" :
    "Automated Document Intake: " + report.status + "\nCandidates: " + report.candidateCount + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write("Automated document intake failed: " + error.message + "\n"); process.exitCode = 2; });
}
