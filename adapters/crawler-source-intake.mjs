// Converts completed Spider records into Source Registry / Evidence Engine proposals.
// It never mutates the canonical catalogue or treats crawled text as verified evidence.
import { createHash } from "node:crypto";
import { evaluateRightsDecision } from "../scripts/rights-decision-engine.mjs";
import { extractEvidenceCandidates } from "../scripts/technical-evidence-extraction-engine.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;

function canonicalHttps(value) {
  try {
    const url = new URL(value);
    let host = url.hostname.toLowerCase();
    if (host.endsWith(".")) host = host.slice(0, -1);
    const labels = host.split(".");
    const ipv4Like = labels.length === 4 && labels.every(label =>
      label.length > 0 && [...label].every(char => char >= "0" && char <= "9"));
    const localSuffixes = ["localhost", "local", "lan", "home", "internal", "test", "invalid", "onion", "arpa"];
    const localHost = localSuffixes.some(suffix => host === suffix || host.endsWith("." + suffix));
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !host.includes(".") || host === "localhost" || host.startsWith("[") || ipv4Like ||
        host.startsWith("127.") || host.startsWith("10.") ||
        host.startsWith("192.168.") || host.startsWith("169.254.") || localHost) return null;
    url.hash = "";
    return url.toString();
  } catch { return null; }
}

function validReviewedRights(source) {
  const rights = source?.rights;
  return source?.reviewStatus === "verified" &&
    ["manufacturer_primary", "independent_primary"].includes(source.authorityTier) &&
    rights?.automatedAccessPermitted === true &&
    typeof rights?.reviewedBy === "string" && rights.reviewedBy.trim() &&
    typeof rights?.reviewedAt === "string" && Number.isFinite(Date.parse(rights.reviewedAt)) &&
    typeof rights?.basis === "string" && rights.basis.trim();
}

/** Resolves source identity by exact canonical URL only; hostnames never establish trust. */
export function resolveCrawlerSourceIdentity({ url, sourceRegistry } = {}) {
  const normalizedUrl = canonicalHttps(url);
  if (!normalizedUrl) {
    return { status: "invalid_url", normalizedUrl: null, source: null, sourceId: null, reviewStatus: null, matchCount: 0 };
  }
  const sources = Array.isArray(sourceRegistry?.sources) ? sourceRegistry.sources : [];
  const matches = sources.filter(source =>
    [source.url, source.canonicalUrl].some(candidate => canonicalHttps(candidate) === normalizedUrl));
  if (matches.length > 1) {
    return { status: "ambiguous", normalizedUrl, source: null, sourceId: null, reviewStatus: null, matchCount: matches.length };
  }
  if (matches.length === 0) {
    return { status: "unregistered", normalizedUrl, source: null, sourceId: null, reviewStatus: null, matchCount: 0 };
  }
  const source = matches[0];
  const reviewStatus = source.reviewStatus ?? "missing";
  const status = reviewStatus === "verified"
    ? "registered_verified"
    : ["reviewed_restrictions_identified", "rejected", "outdated"].includes(reviewStatus)
      ? "registered_restricted"
      : ["not_reviewed", "in_review"].includes(reviewStatus)
        ? "registered_unreviewed"
        : "registered_status_unknown";
  return { status, normalizedUrl, source, sourceId: source.id ?? null, reviewStatus, matchCount: 1 };
}

/** Exact URL match only; robots permission is an independent mandatory input. */
export function authorizeRoboscopiaCrawlSeed({ url, sourceRegistry, robotsAllowed = false } = {}) {
  const normalized = canonicalHttps(url);
  if (!normalized || !Array.isArray(sourceRegistry?.sources) || robotsAllowed !== true) {
    return { allowed: false, code: "CRAWL_SOURCE_OR_ROBOTS_NOT_CLEARED" };
  }
  const resolution = resolveCrawlerSourceIdentity({ url: normalized, sourceRegistry });
  if (resolution.status === "ambiguous") {
    return { allowed: false, code: "CRAWL_SOURCE_AMBIGUOUS" };
  }
  if (resolution.status === "unregistered" || resolution.status === "invalid_url") {
    return { allowed: false, code: "CRAWL_SOURCE_NOT_REGISTERED" };
  }
  const source = resolution.source;
  if (resolution.status !== "registered_verified" || !validReviewedRights(source)) {
    return { allowed: false, code: "CRAWL_SOURCE_RIGHTS_NOT_CLEARED", sourceId: source.id ?? null };
  }
  return { allowed: true, sourceId: source.id, sourceAuthority: source.authorityTier };
}

/**
 * A completed crawler page is only a source proposal until the exact document has
 * document-scoped rights evidence. PROCESS is evaluated by the canonical Rights Engine.
 */
export function prepareCrawlerEvidenceIntake({
  jobId, providerId, records = [], sourceRegistry, documentByUrl = {}, now = new Date().toISOString(),
} = {}) {
  if (typeof jobId !== "string" || !jobId || typeof providerId !== "string" || !providerId ||
      !Array.isArray(records) || records.length > 20 || !Number.isFinite(Date.parse(now))) {
    throw new TypeError("INVALID_CRAWLER_EVIDENCE_INTAKE");
  }
  const sources = Array.isArray(sourceRegistry?.sources) ? sourceRegistry.sources : [];
  const seenUrls = new Map();
  const duplicates = [];
  const proposals = records.map((record, index) => {
    const candidateId = jobId + ":" + index;
    const url = canonicalHttps(record?.url);
    if (!url || record?.status && record.status !== "completed" ||
        typeof record.markdown !== "string" || !record.markdown.trim()) return null;
    // Deduplicate only equivalent page captures with the same robots authorization
    // evidence. A denied/expired/missing authorization attempt must not suppress a
    // separate capture attempt for the same URL with different permission evidence.
    const duplicateKey = JSON.stringify([
      url,
      record.robotsAllowed === true,
      record.robotsCheckedAt ?? null,
      record.robotsExpiresAt ?? null,
    ]);
    const duplicateOf = seenUrls.get(duplicateKey);
    if (duplicateOf) {
      duplicates.push({
        candidateId,
        duplicateOfCandidateId: duplicateOf,
        url,
        reason: "EXACT_CANONICAL_URL_AND_ROBOTS_EVIDENCE_DUPLICATE",
      });
      return null;
    }
    seenUrls.set(duplicateKey, candidateId);
    const sourceResolution = resolveCrawlerSourceIdentity({ url, sourceRegistry });
    const source = sourceResolution.source;
    const document = documentByUrl[url] ?? null;
    const text = record.markdown.replace(/\u0000/g, "").slice(0, 20_000);
    // This is the SHA-256 of the exact crawler Markdown capture passed to extraction.
    // Rights clearance must bind to this same capture, never to a caller-supplied unrelated hash.
    const documentSha256 = createHash("sha256").update(text, "utf8").digest("hex");
    const robotsCheckedAt = record.robotsCheckedAt ?? null;
    const robotsExpiresAt = record.robotsExpiresAt ?? null;
    const robotsAllowed = record.robotsAllowed === true &&
      typeof robotsCheckedAt === "string" && Number.isFinite(Date.parse(robotsCheckedAt)) &&
      typeof robotsExpiresAt === "string" && Number.isFinite(Date.parse(robotsExpiresAt)) &&
      Date.parse(robotsCheckedAt) <= Date.parse(now) &&
      Date.parse(now) < Date.parse(robotsExpiresAt);
    const rightsEvidence = document?.rightsEvidence;
    const documentScopeMatches = Boolean(source && document &&
      typeof document.id === "string" && document.id.trim() &&
      document.sourceId === source.id &&
      canonicalHttps(document.url) === url &&
      document.sha256 === documentSha256 &&
      rightsEvidence?.documentId === document.id &&
      canonicalHttps(rightsEvidence.documentUrl) === url &&
      rightsEvidence.documentSha256 === documentSha256);
    let rightsDecision;
    if (!robotsAllowed) {
      rightsDecision = {
        status: "QUARANTINED",
        reasonCodes: ["ROBOTS_NOT_CLEARED"],
        catalogMutationAllowed: false,
      };
    } else if (!source) {
      rightsDecision = {
        status: "QUARANTINED",
        reasonCodes: [sourceResolution.status === "ambiguous" ? "SOURCE_REGISTRY_MATCH_AMBIGUOUS" : "SOURCE_REGISTRY_MATCH_REQUIRED"],
        catalogMutationAllowed: false,
      };
    } else if (!document) {
      rightsDecision = {
        status: "QUARANTINED",
        reasonCodes: ["DOCUMENT_RIGHTS_EVIDENCE_MISSING"],
        catalogMutationAllowed: false,
      };
    } else if (!documentScopeMatches) {
      rightsDecision = {
        status: "QUARANTINED",
        reasonCodes: ["CRAWLER_CAPTURE_OR_RIGHTS_HASH_MISMATCH"],
        catalogMutationAllowed: false,
      };
    } else {
      rightsDecision = {
        ...evaluateRightsDecision({
          source,
          document: {
            ...document,
            sourceId: source.id,
            url,
            sha256: documentSha256,
            rightsEvidence,
          },
          operation: "PROCESS",
          now,
        }),
        documentSha256,
        documentId: document.id,
        documentUrl: url,
      };
    }
    const processingAllowed = rightsDecision.status === "APPROVED" &&
      rightsDecision.operation === "PROCESS" &&
      rightsDecision.documentSha256 === documentSha256;
    const extractionReport = processingAllowed
      ? extractEvidenceCandidates({
          text,
          documentContentType: "text/markdown",
          documentSha256,
          documentName: typeof record.title === "string" ? record.title : "crawler-page",
          documentId: document?.id ?? null,
          sourceUrl: url,
          sourceId: source.id,
          relatedSourceIds: [],
          modelId: document?.modelId ?? null,
          modelName: document?.modelName ?? null,
          manufacturerId: document?.manufacturerId ?? null,
          configurationId: document?.configurationId ?? null,
          documentRevision: document?.revision ?? null,
          documentDate: document?.documentDate ?? null,
        })
      : null;
    return {
      candidateId,
      jobId,
      providerId,
      capturedAt: now,
      robotsAuthorization: { allowed: robotsAllowed, checkedAt: robotsCheckedAt, expiresAt: robotsExpiresAt },
      sourceProposal: {
        sourceId: source?.id ?? null,
        url,
        title: typeof record.title === "string" ? record.title.slice(0, 300) : null,
        status: source ? "registered_source_reference" : sourceResolution.status === "ambiguous" ? "ambiguous_source_match" : "new_source_candidate",
        identityStatus: sourceResolution.status,
        registryReviewStatus: sourceResolution.reviewStatus,
        reviewStatus: "pending",
      },
      document: {
        documentId: document?.id ?? null,
        sha256: documentSha256,
        captureRepresentation: "crawler_markdown",
        textLength: text.length,
        processingStatus: processingAllowed ? "rights_checked_for_processing" : "quarantined",
        textForExtraction: processingAllowed ? text : null,
      },
      extractionReport,
      rightsDecision,
      evidenceEngine: {
        status: !processingAllowed ? "blocked_pending_rights_review" : extractionReport.counts.candidates ? "extracted_unverified" : "no_candidates_found",
        factualVerification: "not_performed",
        automaticApproval: false,
      },
      publication: { status: "blocked", catalogMutationAllowed: false },
    };
  }).filter(Boolean);
  return {
    schemaVersion: "1.0.0",
    jobId,
    providerId,
    generatedAt: now,
    policy: {
      sourceRegistryIsCanonical: true,
      exactUrlMatchingOnly: true,
      robotsPermissionRequiredPerPage: true,
      captureHashBoundToRightsEvidence: true,
      rightsEvaluatedByCanonicalEngine: true,
      unapprovedTextRetained: false,
      factualVerificationPerformed: false,
      automaticApproval: false,
      catalogMutationAllowed: false,
    },
    counts: {
      received: records.length,
      accepted: proposals.length,
      duplicates: duplicates.length,
      rejected: records.length - proposals.length - duplicates.length,
      eligibleForExtraction: proposals.filter(item => item.extractionReport !== null).length,
      extractedCandidates: proposals.reduce((sum, item) => sum + (item.extractionReport?.counts.candidates ?? 0), 0),
      quarantined: proposals.filter(item => item.evidenceEngine.status === "blocked_pending_rights_review").length,
      robotsBlocked: proposals.filter(item => item.robotsAuthorization.allowed !== true).length,
    },
    duplicates,
    candidates: proposals,
  };
}

export const CRAWLER_TEXT_HASH_PATTERN = SHA256;
