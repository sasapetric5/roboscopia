import test from "node:test";
import assert from "node:assert/strict";
import { evaluateRightsDecision } from "../scripts/rights-decision-engine.mjs";

const NOW = "2026-12-03T12:00:00.000Z";
const HASH = "a".repeat(64);

function fixture(overrides = {}) {
  const source = {
    id: "src-test-001",
    authorityTier: "manufacturer_primary",
    reviewStatus: "verified",
    rights: {
      processingPermitted: true,
      automatedAccessPermitted: true,
      redistributionPermitted: "permitted",
      reviewedBy: "rights-reviewer",
      reviewedAt: "2026-12-01T10:00:00.000Z",
      basis: "Documented rights review"
    }
  };
  const document = {
    id: "doc-test-001",
    sourceId: "src-test-001",
    assetId: "asset-test-001",
    url: "https://manufacturer.example/manual.pdf",
    sha256: "b".repeat(64),
    rightsEvidence: {
      documentId: "doc-test-001",
      assetId: "asset-test-001",
      documentUrl: "https://manufacturer.example/manual.pdf",
      url: "https://manufacturer.example/legal/license",
      sha256: HASH,
      documentSha256: "b".repeat(64),
      locator: "License notice, section 2",
      evidenceKind: "official_license_text",
      licenseId: "CC-BY-4.0",
      permissions: {
        automatedAccess: true,
        download: true,
        process: true,
        publicDisplay: true,
        redistribute: true,
        derivative: true,
        commercialUse: true
      }
    }
  };
  return {
    source: { ...source, ...overrides.source, rights: { ...source.rights, ...overrides.source?.rights } },
    document: { ...document, ...overrides.document, rightsEvidence: { ...document.rightsEvidence, ...overrides.document?.rightsEvidence, permissions: { ...document.rightsEvidence.permissions, ...overrides.document?.rightsEvidence?.permissions } } },
    operation: overrides.operation ?? "PROCESS",
    context: overrides.context ?? {},
    now: overrides.now ?? NOW
  };
}

function decide(overrides = {}) {
  return evaluateRightsDecision(fixture(overrides));
}

test("approves explicitly permitted processing with exact document evidence", () => {
  assert.equal(decide().status, "APPROVED");
});
test("never mutates catalog", () => {
  assert.equal(decide().catalogMutationAllowed, false);
});
test("rejects unknown operation", () => {
  assert.equal(decide({ operation: "PUBLISH_EVERYTHING" }).reasonCodes[0], "UNSUPPORTED_OPERATION");
});
test("rejects missing source", () => {
  assert.equal(evaluateRightsDecision({ document: {}, operation: "PROCESS" }).reasonCodes[0], "MISSING_SOURCE_OR_DOCUMENT");
});
test("rejects missing document", () => {
  assert.equal(evaluateRightsDecision({ source: {}, operation: "PROCESS" }).reasonCodes[0], "MISSING_SOURCE_OR_DOCUMENT");
});
test("rejects mismatched source and document IDs", () => {
  assert.equal(decide({ document: { sourceId: "other-source" } }).reasonCodes[0], "SOURCE_DOCUMENT_ID_MISMATCH");
});
test("rejects unreviewed sources", () => {
  assert.equal(decide({ source: { reviewStatus: "not_reviewed" } }).reasonCodes[0], "SOURCE_NOT_VERIFIED");
});
test("rejects non-primary authority", () => {
  assert.equal(decide({ source: { authorityTier: "third_party_secondary" } }).reasonCodes[0], "SOURCE_AUTHORITY_NOT_APPROVED");
});
test("rejects absent source processing permission", () => {
  assert.equal(decide({ source: { rights: { processingPermitted: false } } }).reasonCodes[0], "SOURCE_PROCESSING_NOT_PERMITTED");
});
test("requires rights reviewer identity", () => {
  assert.equal(decide({ source: { rights: { reviewedBy: "" } } }).reasonCodes[0], "SOURCE_RIGHTS_REVIEW_INCOMPLETE");
});
test("requires rights review timestamp", () => {
  assert.equal(decide({ source: { rights: { reviewedAt: "invalid" } } }).reasonCodes[0], "SOURCE_RIGHTS_REVIEW_INCOMPLETE");
});
test("rejects future source review timestamp", () => {
  assert.equal(decide({ source: { rights: { reviewedAt: "2027-01-01T00:00:00.000Z" } } }).reasonCodes[0], "SOURCE_RIGHTS_REVIEW_FROM_FUTURE");
});
test("requires documented rights basis", () => {
  assert.equal(decide({ source: { rights: { basis: "" } } }).reasonCodes[0], "SOURCE_RIGHTS_REVIEW_INCOMPLETE");
});
test("requires document-scoped rights evidence", () => {
  const input = fixture();
  input.document.rightsEvidence = null;
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "LICENSE_EVIDENCE_MISSING");
});
test("SPDX identifier alone is not evidence", () => {
  const input = fixture();
  input.document.rightsEvidence = {
    documentId: input.document.id,
    assetId: input.document.assetId,
    licenseId: "CC-BY-4.0",
    documentSha256: input.document.sha256
  };
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE");
});
test("rejects evidence for a different document", () => {
  assert.equal(decide({ document: { rightsEvidence: { documentId: "other-document" } } }).reasonCodes[0], "RIGHTS_EVIDENCE_SCOPE_MISMATCH");
});
test("rejects evidence for a different asset", () => {
  assert.equal(decide({ document: { rightsEvidence: { assetId: "other-asset" } } }).reasonCodes[0], "RIGHTS_EVIDENCE_SCOPE_MISMATCH");
});
test("rejects HTTP evidence URLs", () => {
  assert.equal(decide({ document: { rightsEvidence: { url: "http://manufacturer.example/license" } } }).reasonCodes[0], "RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE");
});
test("rejects malformed evidence hash", () => {
  assert.equal(decide({ document: { rightsEvidence: { sha256: "not-a-hash" } } }).reasonCodes[0], "RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE");
});
test("rejects missing evidence locator", () => {
  assert.equal(decide({ document: { rightsEvidence: { locator: "" } } }).reasonCodes[0], "RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE");
});
test("rejects unsupported license identifiers", () => {
  assert.equal(decide({ document: { rightsEvidence: { licenseId: "CUSTOM-LICENSE" } } }).reasonCodes[0], "LICENSE_NOT_RECOGNIZED");
});
test("requires explicit permission for each operation", () => {
  assert.equal(decide({ operation: "PUBLIC_DISPLAY", document: { rightsEvidence: { permissions: { publicDisplay: false } } }, context: { attributionProvided: true } }).reasonCodes[0], "OPERATION_NOT_EXPLICITLY_PERMITTED");
});
test("does not infer redistribution from processing permission", () => {
  assert.equal(decide({ operation: "REDISTRIBUTE", source: { rights: { redistributionPermitted: "unknown" } }, context: { attributionProvided: true } }).reasonCodes[0], "SOURCE_REDISTRIBUTION_NOT_PERMITTED");
});
test("CC BY public display requires attribution", () => {
  assert.equal(decide({ operation: "PUBLIC_DISPLAY" }).reasonCodes[0], "ATTRIBUTION_REQUIREMENT_UNMET");
});
test("CC BY public display is restricted when attribution is supplied", () => {
  const result = decide({ operation: "PUBLIC_DISPLAY", context: { attributionProvided: true } });
  assert.equal(result.status, "RESTRICTED");
  assert.ok(result.conditions.includes("ATTRIBUTION_REQUIRED"));
});
test("CC BY-SA derivative requires ShareAlike", () => {
  assert.equal(decide({ operation: "DERIVATIVE", document: { rightsEvidence: { licenseId: "CC-BY-SA-4.0" } }, context: { attributionProvided: true } }).reasonCodes[0], "SHAREALIKE_REQUIREMENT_UNMET");
});
test("CC BY-SA derivative is restricted when attribution and ShareAlike are applied", () => {
  const result = decide({ operation: "DERIVATIVE", document: { rightsEvidence: { licenseId: "CC-BY-SA-4.0" } }, context: { attributionProvided: true, shareAlikeApplied: true } });
  assert.equal(result.status, "RESTRICTED");
  assert.ok(result.conditions.includes("SHAREALIKE_REQUIRED"));
});
test("CC BY-NC blocks commercial use", () => {
  assert.equal(decide({ operation: "COMMERCIAL_USE", document: { rightsEvidence: { licenseId: "CC-BY-NC-4.0" } }, context: { commercialUse: true } }).reasonCodes[0], "NONCOMMERCIAL_LICENSE_CONFLICT");
});
test("CC BY-NC blocks COMMERCIAL_USE even when context is omitted", () => {
  assert.equal(decide({ operation: "COMMERCIAL_USE", document: { rightsEvidence: { licenseId: "CC-BY-NC-4.0" } } }).reasonCodes[0], "NONCOMMERCIAL_LICENSE_CONFLICT");
});
test("CC BY-ND blocks derivatives", () => {
  assert.equal(decide({ operation: "DERIVATIVE", document: { rightsEvidence: { licenseId: "CC-BY-ND-4.0" } }, context: { attributionProvided: true } }).reasonCodes[0], "NO_DERIVATIVES_LICENSE_CONFLICT");
});
test("download authorization is bound to the exact canonical document URL", () => {
  const input = fixture({ operation: "DOWNLOAD", context: { downloadAuthorizationConfirmed: true } });
  input.document.url = "https://manufacturer.example/manual.pdf";
  input.document.rightsEvidence.documentUrl = input.document.url;
  const decision = evaluateRightsDecision(input);
  assert.equal(decision.status, "APPROVED", decision.reasonCodes.join(","));
});
test("download authorization rejects a different document URL", () => {
  const input = fixture({ operation: "DOWNLOAD" });
  input.document.url = "https://manufacturer.example/manual.pdf";
  input.document.rightsEvidence.documentUrl = "https://manufacturer.example/other.pdf";
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "RIGHTS_EVIDENCE_DOCUMENT_URL_MISMATCH");
});
test("processing still requires the acquired document hash", () => {
  const input = fixture();
  delete input.document.sha256;
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "DOCUMENT_CONTENT_HASH_MISSING");
});
test("rejects a document without its own SHA-256", () => {
  const input = fixture();
  delete input.document.sha256;
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "DOCUMENT_CONTENT_HASH_MISSING");
});
test("rejects rights evidence bound to a different document hash", () => {
  assert.equal(decide({ document: { rightsEvidence: { documentSha256: "c".repeat(64) } } }).reasonCodes[0], "DOCUMENT_CONTENT_HASH_MISMATCH");
});
test("revoked evidence is rejected", () => {
  assert.equal(decide({ document: { rightsEvidence: { revokedAt: "2026-12-02T00:00:00.000Z" } } }).reasonCodes[0], "RIGHTS_REVOKED");
});
test("invalid revocation date fails closed", () => {
  assert.equal(decide({ document: { rightsEvidence: { revokedAt: "not-a-date" } } }).reasonCodes[0], "RIGHTS_REVOCATION_DATE_INVALID");
});
test("evidence must be bound to the exact asset when the document is asset-scoped", () => {
  const input = fixture();
  delete input.document.rightsEvidence.assetId;
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "RIGHTS_EVIDENCE_SCOPE_MISMATCH");
});
test("future rights evidence is rejected", () => {
  assert.equal(decide({ document: { rightsEvidence: { validFrom: "2027-01-01T00:00:00.000Z" } } }).reasonCodes[0], "RIGHTS_NOT_YET_VALID");
});
test("expired rights evidence is rejected", () => {
  assert.equal(decide({ document: { rightsEvidence: { validUntil: "2026-12-02T00:00:00.000Z" } } }).reasonCodes[0], "RIGHTS_EXPIRED");
});
test("automated access also requires canonical source permission", () => {
  assert.equal(decide({ operation: "AUTOMATED_ACCESS", source: { rights: { automatedAccessPermitted: false } }, context: { robotsAllowed: true } }).reasonCodes[0], "SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED");
});
test("automated access requires robots permission", () => {
  assert.equal(decide({ operation: "AUTOMATED_ACCESS" }).reasonCodes[0], "AUTOMATED_ACCESS_NOT_CLEARED");
});
test("automated access passes only with robots permission and explicit grant", () => {
  assert.equal(decide({ operation: "AUTOMATED_ACCESS", context: { robotsAllowed: true } }).status, "APPROVED");
});
test("download requires separate authorization confirmation", () => {
  assert.equal(decide({ operation: "DOWNLOAD" }).reasonCodes[0], "DOWNLOAD_AUTHORIZATION_NOT_CONFIRMED");
});
test("download passes only with explicit permission and authorization confirmation", () => {
  const input = fixture({ operation: "DOWNLOAD", context: { downloadAuthorizationConfirmed: true } });
  input.document.url = "https://manufacturer.example/manual.pdf";
  input.document.rightsEvidence.documentUrl = input.document.url;
  const decision = evaluateRightsDecision(input);
  assert.equal(decision.status, "APPROVED", decision.reasonCodes.join(","));
});
test("MIT distribution requires retention of copyright notice", () => {
  assert.equal(decide({ operation: "REDISTRIBUTE", document: { rightsEvidence: { licenseId: "MIT" } } }).reasonCodes[0], "MIT_NOTICE_REQUIREMENT_UNMET");
});
test("MIT distribution records notice condition", () => {
  const result = decide({ operation: "REDISTRIBUTE", document: { rightsEvidence: { licenseId: "MIT" } }, context: { noticeRetained: true } });
  assert.equal(result.status, "RESTRICTED");
  assert.ok(result.conditions.includes("RETAIN_COPYRIGHT_AND_PERMISSION_NOTICE"));
});
test("same input produces deterministic decision payload", () => {
  const input = fixture({ operation: "PUBLIC_DISPLAY", context: { attributionProvided: true } });
  assert.deepEqual(evaluateRightsDecision(input), evaluateRightsDecision(input));
});
test("invalid decision timestamp fails closed", () => {
  assert.equal(decide({ now: "not-a-date" }).reasonCodes[0], "INVALID_DECISION_TIMESTAMP");
});
test("source-level redistribution restriction does not block separately permitted processing", () => {
  assert.equal(decide({ source: { rights: { redistributionPermitted: "not_permitted" } } }).status, "APPROVED");
});
test("noncommercial license requires an explicit noncommercial context for processing", () => {
  assert.equal(decide({ document: { rightsEvidence: { licenseId: "CC-BY-NC-4.0" } } }).reasonCodes[0], "NONCOMMERCIAL_LICENSE_CONFLICT");
});
test("noncommercial license can pass processing only when noncommercial context is explicit", () => {
  assert.equal(decide({ document: { rightsEvidence: { licenseId: "CC-BY-NC-4.0" } }, context: { commercialUse: false } }).status, "APPROVED");
});
test("processing permission is independent from public display permission", () => {
  assert.equal(decide({ operation: "PUBLIC_DISPLAY", source: { rights: { processingPermitted: false } }, context: { attributionProvided: true } }).status, "RESTRICTED");
});
test("source registry and document inputs are not mutated", () => {
  const input = fixture({ operation: "PUBLIC_DISPLAY", context: { attributionProvided: true } });
  const before = JSON.stringify(input);
  evaluateRightsDecision(input);
  assert.equal(JSON.stringify(input), before);
});


test("CC0-1.0 permits public display without attribution when explicitly scoped", () => {
  const result = decide({
    operation: "PUBLIC_DISPLAY",
    document: { rightsEvidence: { licenseId: "CC0-1.0" } }
  });
  assert.equal(result.status, "APPROVED", result.reasonCodes.join(","));
  assert.deepEqual(result.conditions, []);
  assert.equal(result.evidence.licenseId, "CC0-1.0");
});

test("CC0-1.0 permits commercial use only with explicit operation permission", () => {
  const result = decide({
    operation: "COMMERCIAL_USE",
    document: { rightsEvidence: { licenseId: "CC0-1.0" } }
  });
  assert.equal(result.status, "APPROVED", result.reasonCodes.join(","));
});

test("CC0-1.0 does not bypass explicit operation permissions", () => {
  const result = decide({
    operation: "PUBLIC_DISPLAY",
    document: { rightsEvidence: {
      licenseId: "CC0-1.0",
      permissions: { publicDisplay: false }
    } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "OPERATION_NOT_EXPLICITLY_PERMITTED");
});

test("CC0-1.0 redistribution still requires source-level redistribution permission", () => {
  const result = decide({
    operation: "REDISTRIBUTE",
    source: { rights: { redistributionPermitted: "unknown" } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "SOURCE_REDISTRIBUTION_NOT_PERMITTED");
});

test("automated access is URL-bound and does not require a pre-download content hash", () => {
  const input = fixture({ operation: "AUTOMATED_ACCESS", context: { robotsAllowed: true } });
  delete input.document.sha256;
  delete input.document.rightsEvidence.documentSha256;
  const decision = evaluateRightsDecision(input);
  assert.equal(decision.status, "APPROVED", decision.reasonCodes.join(","));
});
test("automated access rejects a different canonical document URL", () => {
  const input = fixture({ operation: "AUTOMATED_ACCESS", context: { robotsAllowed: true } });
  delete input.document.sha256;
  input.document.rightsEvidence.documentUrl = "https://manufacturer.example/other.pdf";
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "RIGHTS_EVIDENCE_DOCUMENT_URL_MISMATCH");
});
test("automated access still requires its own explicit permission", () => {
  const input = fixture({ operation: "AUTOMATED_ACCESS", context: { robotsAllowed: true } });
  delete input.document.sha256;
  input.document.rightsEvidence.permissions.automatedAccess = false;
  assert.equal(evaluateRightsDecision(input).reasonCodes[0], "OPERATION_NOT_EXPLICITLY_PERMITTED");
});
