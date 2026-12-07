import test from "node:test";
import assert from "node:assert/strict";
import { evaluateMediaRightsDecision } from "../scripts/rights-media-validation-engine.mjs";

const NOW = "2026-12-06T12:00:00.000Z";
const HASH = "a".repeat(64);
function fixture(mediaType = "IMAGE", operation = "DISPLAY", overrides = {}) {
  const source = { id: "src-1", reviewStatus: "verified", ...(overrides.source ?? {}) };
  const baseEvidence = {
    assetId: "asset-1", assetSha256: "b".repeat(64), mediaType,
    assetUrl: "https://media.example/asset",
    evidenceUrl: "https://media.example/rights", evidenceSha256: HASH,
    locator: "Official media license, section 3", evidenceKind: "official_license",
    reviewedBy: "reviewer-1", reviewedAt: "2026-12-01T00:00:00.000Z",
    decisionBasis: "Explicit asset-level license grant", decisionVerified: true,
    permissions: { DISPLAY: true }
  };
  const assetOverrides = overrides.asset ?? {};
  const evidenceOverride = assetOverrides.rightsEvidence;
  const asset = {
    id: "asset-1", sourceId: "src-1", mediaType,
    url: "https://media.example/asset", sha256: "b".repeat(64),
    ...assetOverrides,
    rightsEvidence: evidenceOverride === null
      ? null
      : { ...baseEvidence, ...(evidenceOverride ?? {}),
          permissions: { ...baseEvidence.permissions, ...(evidenceOverride?.permissions ?? {}) } }
  };
  return { source, asset, operation, context: overrides.context ?? {}, now: overrides.now ?? NOW };
}
const decide = (type, op, overrides) => evaluateMediaRightsDecision(fixture(type, op, overrides));

test("approves explicitly licensed exact image display", () => assert.equal(decide("IMAGE", "DISPLAY").status, "APPROVED"));
test("supports text, image and video as separate media classes", () => {
  for (const type of ["TEXT", "IMAGE", "VIDEO"]) assert.equal(decide(type, "DISPLAY").status, "APPROVED");
});
test("missing license evidence is quarantined, not prohibited", () => {
  assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: null } }).status, "QUARANTINED");
});
test("unknown operation permission is quarantined", () => {
  assert.equal(decide("IMAGE", "DOWNLOAD").reasonCodes[0], "OPERATION_PERMISSION_UNKNOWN");
});

test("positive permission without a verified rights decision is quarantined", () => {
  for (const decisionVerified of [false, null, undefined]) {
    const result = decide("IMAGE", "DISPLAY", {
      asset: { rightsEvidence: { decisionVerified } }
    });
    assert.equal(result.status, "QUARANTINED");
    assert.equal(result.reasonCodes[0], "RIGHTS_GRANT_NOT_VERIFIED");
    assert.equal(result.catalogMutationAllowed, false);
  }
});
test("explicit verified prohibition is PROHIBITED", () => {
  const r = decide("IMAGE", "DOWNLOAD", { asset: { rightsEvidence: { permissions: { DOWNLOAD: false } } } });
  assert.equal(r.status, "PROHIBITED");
});
test("unverified negative permission is unknown, not prohibited", () => {
  const r = decide("IMAGE", "DOWNLOAD", { asset: { rightsEvidence: { permissions: { DOWNLOAD: false }, decisionVerified: false } } });
  assert.equal(r.status, "QUARANTINED");
});
test("rejects evidence bound to another asset", () => assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { assetId: "other" } } }).reasonCodes[0], "ASSET_RIGHTS_SCOPE_MISMATCH"));
test("rejects evidence bound to another hash", () => assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { assetSha256: "c".repeat(64) } } }).reasonCodes[0], "ASSET_RIGHTS_SCOPE_MISMATCH"));
test("rejects media type mismatch", () => assert.equal(decide("VIDEO", "DISPLAY", { asset: { rightsEvidence: { mediaType: "IMAGE" } } }).reasonCodes[0], "ASSET_RIGHTS_SCOPE_MISMATCH"));
test("rejects unverified source", () => assert.equal(decide("IMAGE", "DISPLAY", { source: { reviewStatus: "pending" } }).reasonCodes[0], "SOURCE_NOT_VERIFIED"));
test("requires provenance and reviewer", () => assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { reviewedBy: "" } } }).reasonCodes[0], "RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE"));
test("preserves reviewer identity and normalized review timestamp in the decision", () => {
  const result = decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { reviewedBy: "  reviewer-42  ", reviewedAt: "2026-12-01T01:00:00+01:00" } } });
  assert.equal(result.evidence.reviewedBy, "reviewer-42");
  assert.equal(result.evidence.reviewedAt, "2026-12-01T00:00:00.000Z");
});
test("rejects future-dated review", () => assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { reviewedAt: "2027-01-01T00:00:00Z" } } }).reasonCodes[0], "RIGHTS_REVIEW_FROM_FUTURE"));
test("rejects expired evidence", () => assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { validUntil: "2026-12-05T00:00:00Z" } } }).reasonCodes[0], "RIGHTS_EXPIRED"));
test("revoked evidence is quarantined", () => assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { revokedAt: "2026-12-05T00:00:00Z" } } }).reasonCodes[0], "RIGHTS_REVOKED"));
test("video embed requires platform terms review", () => {
  assert.equal(decide("VIDEO", "EMBED", { asset: { rightsEvidence: { permissions: { EMBED: true } } } }).reasonCodes[0], "VIDEO_EMBED_TERMS_NOT_REVIEWED");
});
test("video embed can pass with explicit permission and reviewed terms", () => {
  assert.equal(decide("VIDEO", "EMBED", { asset: { rightsEvidence: { permissions: { EMBED: true } } }, context: { platformEmbedTermsReviewed: true } }).status, "APPROVED");
});
test("video embed permission does not authorize download", () => {
  assert.equal(decide("VIDEO", "DOWNLOAD", { asset: { rightsEvidence: { permissions: { DOWNLOAD: true } } } }).reasonCodes[0], "VIDEO_DOWNLOAD_NOT_CONFIRMED");
});
test("video download requires separate authorization", () => {
  assert.equal(decide("VIDEO", "DOWNLOAD", { asset: { rightsEvidence: { permissions: { DOWNLOAD: true } } }, context: { downloadAuthorizationConfirmed: true } }).status, "APPROVED");
});
test("text full republication requires a separate review", () => {
  assert.equal(decide("TEXT", "REDISTRIBUTE", { asset: { rightsEvidence: { permissions: { REDISTRIBUTE: true } } } }).reasonCodes[0], "TEXT_REPUBLICATION_NOT_REVIEWED");
});
test("image derivative requires explicit derivative grant", () => {
  assert.equal(decide("IMAGE", "DERIVATIVE", { asset: { rightsEvidence: { permissions: { DERIVATIVE: true } } } }).reasonCodes[0], "DERIVATIVE_SCOPE_NOT_CONFIRMED");
});
test("attribution condition blocks display until supplied", () => {
  assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { attributionRequired: true } } }).reasonCodes[0], "ATTRIBUTION_REQUIRED");
});
test("attribution is recorded as a condition", () => {
  const r = decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: { attributionRequired: true } }, context: { attributionProvided: true } });
  assert.equal(r.status, "RESTRICTED");
  assert.ok(r.conditions.includes("PRESERVE_ATTRIBUTION"));
});
test("robots or image recognition cannot create rights permission", () => {
  assert.equal(decide("IMAGE", "DOWNLOAD", { context: { robotsAllowed: true, imageRecognitionSaysFree: true } }).status, "QUARANTINED");
});
test("does not mutate source or asset records", () => {
  const input = fixture("IMAGE", "DISPLAY");
  const before = JSON.stringify(input);
  evaluateMediaRightsDecision(input);
  assert.equal(JSON.stringify(input), before);
});
test("never allows catalog mutation", () => assert.equal(decide("VIDEO", "DISPLAY").catalogMutationAllowed, false));
test("invalid media class is quarantined", () => assert.equal(decide("AUDIO", "DISPLAY").reasonCodes[0], "UNSUPPORTED_MEDIA_TYPE"));

test("commercial-context display requires a separate commercial-use grant", () => {
  const result = decide("IMAGE", "DISPLAY", {
    context: { commercialContext: true, attributionProvided: true },
    asset: { rightsEvidence: { permissions: { DISPLAY: true }, commercialUseAllowed: false } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "COMMERCIAL_CONTEXT_NOT_AUTHORIZED");
});

test("commercial-context display remains quarantined when commercial scope is missing", () => {
  const result = decide("IMAGE", "DISPLAY", {
    context: { commercialContext: true },
    asset: { rightsEvidence: { permissions: { DISPLAY: true } } }
  });
  assert.equal(result.reasonCodes[0], "COMMERCIAL_CONTEXT_NOT_AUTHORIZED");
});

test("commercial-context display passes only with explicit operation and commercial grants", () => {
  const result = decide("IMAGE", "DISPLAY", {
    context: { commercialContext: true, attributionProvided: true },
    asset: { rightsEvidence: { permissions: { DISPLAY: true }, commercialUseAllowed: true } }
  });
  assert.equal(result.status, "APPROVED");
});


test("asset URL mismatch quarantines otherwise valid rights evidence", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: { assetUrl: "https://media.example/different-asset" } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "ASSET_RIGHTS_SCOPE_MISMATCH");
});

test("PROCESS permission does not imply DOWNLOAD permission", () => {
  const result = decide("IMAGE", "DOWNLOAD", {
    asset: { rightsEvidence: { permissions: { PROCESS: true } } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "OPERATION_PERMISSION_UNKNOWN");
});

test("DISPLAY permission does not imply PROCESS permission", () => {
  const result = decide("IMAGE", "PROCESS", {
    asset: { rightsEvidence: { permissions: { DISPLAY: true } } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "OPERATION_PERMISSION_UNKNOWN");
});

test("explicit verified prohibition applies only to the named operation", () => {
  const evidence = { permissions: { DISPLAY: true, DOWNLOAD: false }, decisionVerified: true };
  assert.equal(decide("IMAGE", "DOWNLOAD", { asset: { rightsEvidence: evidence } }).status, "PROHIBITED");
  assert.equal(decide("IMAGE", "DISPLAY", { asset: { rightsEvidence: evidence } }).status, "APPROVED");
});

test("malformed revocation timestamp fails closed", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: { revokedAt: "not-a-date" } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "REVOCATION_DATE_INVALID");
});

test("invalid rights evidence hash is quarantined", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: { evidenceSha256: "not-a-sha256" } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "RIGHTS_EVIDENCE_PROVENANCE_INCOMPLETE");
});


test("future revocation does not revoke rights before its effective timestamp", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: { revokedAt: "2026-12-07T00:00:00.000Z" } },
    now: "2026-12-06T23:59:59.999Z"
  });
  assert.equal(result.status, "APPROVED");
});

test("revocation takes effect at the exact timestamp boundary", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: { revokedAt: "2026-12-06T12:00:00.000Z" } },
    now: "2026-12-06T12:00:00.000Z"
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "RIGHTS_REVOKED");
});

test("empty supplied validFrom timestamp is invalid, not silently ignored", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: { validFrom: "" } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "RIGHTS_VALIDITY_DATE_INVALID");
});

test("malformed supplied validUntil timestamp fails closed", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: { validUntil: "not-a-date" } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "RIGHTS_VALIDITY_DATE_INVALID");
});

test("reversed rights validity interval is rejected", () => {
  const result = decide("IMAGE", "DISPLAY", {
    asset: { rightsEvidence: {
      validFrom: "2026-12-10T00:00:00.000Z",
      validUntil: "2026-12-09T00:00:00.000Z"
    } }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "RIGHTS_VALIDITY_INTERVAL_INVALID");
});


test("thumbnail or preview marked as a derivative cannot pass through DISPLAY permission", () => {
  const result = decide("IMAGE", "DISPLAY", {
    context: { isDerivative: true }
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "DERIVATIVE_OPERATION_REQUIRED");
});

test("ShareAlike derivative use requires the compatible licence condition", () => {
  const base = {
    asset: { rightsEvidence: {
      permissions: { DERIVATIVE: true },
      derivativesAllowed: true,
      shareAlikeRequired: true
    } },
    context: { isDerivative: true }
  };
  const blocked = decide("IMAGE", "DERIVATIVE", base);
  assert.equal(blocked.status, "QUARANTINED");
  assert.equal(blocked.reasonCodes[0], "SHARE_ALIKE_CONDITION_NOT_MET");

  const allowed = decide("IMAGE", "DERIVATIVE", {
    ...base,
    context: { isDerivative: true, shareAlikeApplied: true }
  });
  assert.equal(allowed.status, "RESTRICTED");
  assert.ok(allowed.conditions.includes("PRESERVE_SHARE_ALIKE"));
});
