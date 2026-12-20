import { evaluateRightsDecision } from "../scripts/rights-decision-engine.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const PRIMARY = new Set(["manufacturer_primary", "independent_primary"]);

function normalizedHttps(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    url.hash = "";
    return url.toString();
  } catch { return null; }
}

function deny(code, details = {}) {
  return {
    schemaVersion: 1,
    status: "held",
    downloadEligible: false,
    processingEligibleAfterHashCheck: false,
    reasonCodes: [code],
    ...details,
    policy: {
      networkRequestPerformed: false,
      originalPdfPersisted: false,
      extractionPerformed: false,
      factualVerification: false,
      catalogMutation: false,
      publication: false,
    },
  };
}

/**
 * Resolve one discovered PDF URL to one exact canonical document and model.
 * This creates a handoff descriptor only; it never downloads or parses bytes.
 */
export function resolvePdfIntakeHandoff({
  candidate,
  documentRegistry,
  sourceRegistry,
} = {}) {
  if (!candidate || typeof candidate !== "object" ||
      typeof candidate.url !== "string" ||
      typeof candidate.sourceId !== "string" ||
      candidate.robotsAllowed !== true) {
    return deny("PDF_CANDIDATE_INVALID_OR_ROBOTS_NOT_CONFIRMED");
  }
  const candidateUrl = normalizedHttps(candidate.url);
  if (!candidateUrl) return deny("PDF_CANDIDATE_URL_INVALID");

  if (!Array.isArray(documentRegistry?.sources) ||
      !Array.isArray(sourceRegistry?.sources) ||
      !Array.isArray(sourceRegistry?.records)) {
    return deny("CANONICAL_REGISTRIES_UNAVAILABLE");
  }

  const matches = documentRegistry.sources.filter(item =>
    item?.documentType === "pdf" &&
    item?.canonicalSourceId === candidate.sourceId &&
    normalizedHttps(item?.downloadUrl) === candidateUrl
  );
  if (matches.length === 0) return deny("PDF_DOCUMENT_NOT_REGISTERED");
  if (matches.length !== 1) return deny("PDF_DOCUMENT_MATCH_AMBIGUOUS");

  const document = matches[0];
  const parsedUrl = new URL(candidateUrl);
  const expectedHost = String(document.deliveryHost || document.officialHost || "").toLowerCase();
  if (!expectedHost || parsedUrl.hostname.toLowerCase() !== expectedHost) {
    return deny("PDF_DELIVERY_HOST_MISMATCH", { documentId: document.id });
  }
  if (typeof document.id !== "string" || !document.id ||
      !Array.isArray(document.modelIds) || document.modelIds.length !== 1 ||
      typeof document.modelIds[0] !== "string" || !document.modelIds[0]) {
    return deny("PDF_MODEL_IDENTITY_NOT_UNIQUE", { documentId: document.id ?? null });
  }

  const modelMatches = sourceRegistry.records.filter(item => item?.id === document.modelIds[0]);
  if (modelMatches.length !== 1 ||
      typeof modelMatches[0]?.model !== "string" ||
      typeof modelMatches[0]?.manufacturerId !== "string") {
    return deny("CANONICAL_MODEL_RECORD_NOT_UNIQUE", { documentId: document.id });
  }

  const sourceMatches = sourceRegistry.sources.filter(item => item?.id === candidate.sourceId);
  if (sourceMatches.length !== 1) {
    return deny(sourceMatches.length ? "CANONICAL_SOURCE_MATCH_AMBIGUOUS" : "CANONICAL_SOURCE_NOT_REGISTERED",
      { documentId: document.id, modelId: document.modelIds[0] });
  }
  const source = sourceMatches[0];
  const registeredSourceUrl = normalizedHttps(source.canonicalUrl || source.url);
  const documentSourceUrl = normalizedHttps(document.sourcePageUrl);
  if (!registeredSourceUrl || registeredSourceUrl !== documentSourceUrl) {
    return deny("PDF_SOURCE_URL_BINDING_MISMATCH", { documentId: document.id, modelId: document.modelIds[0] });
  }
  if (source.reviewStatus !== "verified" ||
      !PRIMARY.has(source.authorityTier) ||
      source.rights?.processingPermitted !== true ||
      source.rights?.automatedAccessPermitted !== true) {
    return deny("SOURCE_DOWNLOAD_RIGHTS_NOT_APPROVED", {
      documentId: document.id, modelId: document.modelIds[0],
    });
  }

  const rightsEvidence = document.rightsEvidence;
  if (!rightsEvidence ||
      rightsEvidence.documentId !== document.id ||
      normalizedHttps(rightsEvidence.documentUrl) !== candidateUrl ||
      rightsEvidence.permissions?.download !== true) {
    return deny("DOCUMENT_DOWNLOAD_RIGHTS_NOT_APPROVED", {
      documentId: document.id, modelId: document.modelIds[0],
    });
  }

  const downloadDecision = evaluateRightsDecision({
    source,
    document: {
      id: document.id,
      sourceId: candidate.sourceId,
      assetId: document.assetId,
      url: candidateUrl,
      rightsEvidence,
    },
    operation: "DOWNLOAD",
    context: { robotsAllowed: true, downloadAuthorizationConfirmed: true },
    now: new Date().toISOString(),
  });
  if (downloadDecision.status !== "APPROVED" && downloadDecision.status !== "RESTRICTED") {
    return deny("DOCUMENT_DOWNLOAD_RIGHTS_DECISION_DENIED", {
      documentId: document.id, modelId: document.modelIds[0],
      rightsDecision: downloadDecision,
    });
  }

  if (rightsEvidence.permissions?.process !== true ||
      !SHA256.test(rightsEvidence.documentSha256 || "") ||
      (SHA256.test(document.acquisition?.sha256 || "") &&
       document.acquisition.sha256.toLowerCase() !== rightsEvidence.documentSha256.toLowerCase())) {
    return deny("DOCUMENT_PROCESS_RIGHTS_NOT_APPROVED_OR_HASH_NOT_BOUND", {
      documentId: document.id, modelId: document.modelIds[0],
      rightsDecision: downloadDecision,
    });
  }

  return {
    schemaVersion: 1,
    status: "ready_for_authorized_node_intake",
    documentId: document.id,
    sourceId: candidate.sourceId,
    modelId: document.modelIds[0],
    modelName: modelMatches[0].model,
    manufacturerId: modelMatches[0].manufacturerId,
    sourceUrl: document.sourcePageUrl,
    downloadUrl: candidateUrl,
    expectedOfficialHost: document.officialHost,
    deliveryHost: expectedHost,
    documentRevision: document.revision ?? null,
    documentDate: document.documentDate ?? null,
    documentSha256: rightsEvidence.documentSha256.toLowerCase(),
    downloadEligible: true,
    processingEligibleAfterHashCheck: true,
    rightsDecision: downloadDecision,
    policy: {
      networkRequestPerformed: false,
      originalPdfPersisted: false,
      extractionPerformed: false,
      factualVerification: false,
      catalogMutation: false,
      publication: false,
      processRightsMustBeRecheckedAgainstAcquiredSha256: true,
      publicDisplayRightsNotImplied: true,
    },
  };
}
