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

function hostWithin(host, domain) {
  const h = String(host || "").toLowerCase();
  const d = String(domain || "").toLowerCase().replace(/^\\.+|\\.+$/g, "");
  return Boolean(d) && (h === d || h.endsWith("." + d));
}

/**
 * Read-only intake planner. It classifies canonical document records without
 * making network requests, downloading files, granting rights, or mutating registries.
 */
export function buildDocumentIntakeReadiness({ sourceRegistry, documentRegistry } = {}) {
  if (!Array.isArray(sourceRegistry?.sources)) throw new TypeError("CANONICAL_SOURCE_REGISTRY_REQUIRED");
  if (!Array.isArray(documentRegistry?.sources)) throw new TypeError("CANONICAL_DOCUMENT_REGISTRY_REQUIRED");

  const policy = documentRegistry.policy ?? {};
  const items = documentRegistry.sources.map(document => {
    const source = sourceRegistry.sources.find(entry => entry?.id === document?.canonicalSourceId);
    const sourcePage = parseHttps(document?.sourcePageUrl);
    const registeredSourceUrl = parseHttps(source?.canonicalUrl ?? source?.url);
    const downloadUrl = document?.downloadUrl == null ? null : parseHttps(document.downloadUrl);
    const reasons = [];

    if (!source) reasons.push("CANONICAL_SOURCE_NOT_FOUND");
    if (!sourcePage) reasons.push("INVALID_SOURCE_PAGE_URL");
    if (source && !registeredSourceUrl) reasons.push("INVALID_CANONICAL_SOURCE_URL");
    if (source && sourcePage && registeredSourceUrl && sourcePage.toString() !== registeredSourceUrl.toString()) {
      reasons.push("SOURCE_PAGE_URL_NOT_EXACTLY_REGISTERED");
    }
    if (document?.downloadUrl != null && !downloadUrl) reasons.push("INVALID_DOWNLOAD_URL");
    if (downloadUrl && !hostWithin(downloadUrl.hostname, document.officialHost)) {
      reasons.push("DOWNLOAD_HOST_OUTSIDE_OFFICIAL_DOMAIN");
    }
    if (reasons.length) {
      return {
        documentId: document?.id ?? null,
        canonicalSourceId: document?.canonicalSourceId ?? null,
        modelIds: Array.isArray(document?.modelIds) ? document.modelIds : [],
        status: "QUARANTINED_REGISTRY_BINDING",
        reasonCodes: reasons,
        humanReviewRequired: false,
        nextAction: "Repair canonical registry identity or URL binding automatically where deterministic; escalate only if identity remains ambiguous."
      };
    }

    if (document.acquisition?.status === "processed") {
      return {
        documentId: document.id,
        canonicalSourceId: source.id,
        modelIds: document.modelIds ?? [],
        status: "ALREADY_PROCESSED_NO_REDOWNLOAD",
        reasonCodes: [],
        humanReviewRequired: false,
        nextAction: "Reuse the existing acquisition receipt and verify its hash and rights scope; do not download again."
      };
    }

    if (policy.networkAutomation !== true || policy.scraping === true || policy.automaticPdfDownload !== true) {
      const codes = [];
      if (policy.networkAutomation !== true) codes.push("NETWORK_AUTOMATION_DISABLED_BY_REGISTRY_POLICY");
      if (policy.scraping === true) codes.push("SCRAPING_DISABLED_BY_REGISTRY_POLICY");
      if (policy.automaticPdfDownload !== true) codes.push("AUTOMATIC_PDF_DOWNLOAD_DISABLED_BY_REGISTRY_POLICY");
      return {
        documentId: document.id,
        canonicalSourceId: source.id,
        modelIds: document.modelIds ?? [],
        status: "BLOCKED_BY_ACQUISITION_POLICY",
        reasonCodes: codes,
        humanReviewRequired: false,
        nextAction: "Keep network intake disabled until the registry policy and source-specific permissions explicitly authorize the exact operation."
      };
    }

    if (!downloadUrl) {
      return {
        documentId: document.id,
        canonicalSourceId: source.id,
        modelIds: document.modelIds ?? [],
        status: "METADATA_ONLY_NO_DOWNLOAD_TARGET",
        reasonCodes: ["NO_CANONICAL_DOWNLOAD_URL"],
        humanReviewRequired: false,
        nextAction: "Retain the official landing-page reference; do not scrape or infer a downloadable file."
      };
    }

    const rights = source.rights;
    const rightsReady = source.reviewStatus === "verified" &&
      rights?.processingPermitted === true &&
      rights?.automatedAccessPermitted === true &&
      document.acquisition?.processingPermission === true &&
      document.rightsEvidence?.documentUrl === downloadUrl.toString();

    if (!rightsReady) {
      return {
        documentId: document.id,
        canonicalSourceId: source.id,
        modelIds: document.modelIds ?? [],
        status: "BLOCKED_RIGHTS_CLEARANCE",
        reasonCodes: ["EXACT_DOWNLOAD_AND_PROCESS_RIGHTS_NOT_ESTABLISHED"],
        humanReviewRequired: false,
        nextAction: "Run automated license/terms evidence checks; request an exception review only when the permission scope cannot be determined automatically."
      };
    }

    return {
      documentId: document.id,
      canonicalSourceId: source.id,
      modelIds: document.modelIds ?? [],
      status: "READY_FOR_AUTHORIZED_ACQUISITION",
      reasonCodes: [],
      humanReviewRequired: false,
      nextAction: "Pass the exact source/document/URL tuple to the existing rights authorization gate before download."
    };
  });

  const counts = {};
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  return {
    schemaVersion: "1.0.0",
    mode: "read_only_intake_planning",
    status: items.some(item => item.status === "QUARANTINED_REGISTRY_BINDING") ? "review_required" : "completed",
    documentCount: items.length,
    counts,
    items,
    policy: {
      networkRequestsMade: false,
      downloadsPerformed: false,
      rightsGranted: false,
      catalogMutation: false,
      publicationAllowed: false,
      humanReviewOnlyForUnresolvedExceptions: true
    }
  };
}

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const sourcePath = resolve(args.find((value, index) => args[index - 1] === "--source-registry") || "data/robots.json");
  const documentPath = resolve(args.find((value, index) => args[index - 1] === "--document-registry") || "data/evidence-document-registry.json");
  const [sourceText, documentText] = await Promise.all([
    readFile(sourcePath, "utf8"),
    readFile(documentPath, "utf8")
  ]);
  const report = buildDocumentIntakeReadiness({
    sourceRegistry: JSON.parse(sourceText),
    documentRegistry: JSON.parse(documentText)
  });
  process.stdout.write(json ? JSON.stringify(report, null, 2) + "\\n" :
    "Document Intake Readiness: " + report.status + "\\n" +
    "Documents: " + report.documentCount + "\\n" +
    Object.entries(report.counts).map(([key, value]) => key + ": " + value).join("\\n") + "\\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write("Document intake readiness failed: " + error.message + "\\n"); process.exitCode = 2; });
}
