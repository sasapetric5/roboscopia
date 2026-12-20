import test from "node:test";
import assert from "node:assert/strict";
import { resolveWorkerSourceAuthorization } from "../adapters/source-access-registry.mjs";

const url = "https://docs.example.com/robot/specs";
const evidenceRegistry = {
  sources: [{
    id: "example-robot-specs",
    canonicalSourceId: "src-1234",
    sourcePageUrl: url,
    officialHost: "docs.example.com",
  }],
};
const validGrant = {
  documentRegistryId: "example-robot-specs",
  sourceId: "src-1234",
  sourcePageUrl: url,
  officialHost: "docs.example.com",
  authorityTier: "manufacturer_primary",
  reviewStatus: "verified",
  automatedAccessPermitted: true,
  rights: {
    reviewedBy: "reviewer",
    reviewedAt: "2026-12-20",
    basis: "Documented source-specific permission",
  },
};
const enabledAccessRegistry = {
  policy: { networkAutomation: true, scraping: true },
  grants: [validGrant],
};

test("empty production access registry denies all sources", () => {
  const result = resolveWorkerSourceAuthorization({
    url, evidenceRegistry,
    accessRegistry: { policy: { networkAutomation: false, scraping: false }, grants: [] },
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, "GLOBAL_AUTOMATED_ACCESS_POLICY_DISABLED");
  assert.equal(result.source, null);
});

test("exact reviewed grant resolves a Worker-compatible source record", () => {
  const result = resolveWorkerSourceAuthorization({
    url, evidenceRegistry, accessRegistry: enabledAccessRegistry,
  });
  assert.equal(result.allowed, true);
  assert.equal(result.code, "SOURCE_ACCESS_AUTHORIZED");
  assert.equal(result.source.id, "src-1234");
  assert.equal(result.source.automatedAccessPermitted, true);
  assert.equal(result.source.rights.reviewedBy, "reviewer");
});

test("public URL or robots permission alone never grants automated access", () => {
  const result = resolveWorkerSourceAuthorization({
    url, evidenceRegistry,
    accessRegistry: { policy: { networkAutomation: true, scraping: true }, grants: [] },
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, "SOURCE_ACCESS_GRANT_MISSING");
});

test("grant must bind the exact document record, canonical source, URL and host", () => {
  for (const patch of [
    { documentRegistryId: "another-document" },
    { sourceId: "src-9999" },
    { sourcePageUrl: "https://docs.example.com/other" },
    { officialHost: "other.example.com" },
  ]) {
    const result = resolveWorkerSourceAuthorization({
      url, evidenceRegistry,
      accessRegistry: { ...enabledAccessRegistry, grants: [{ ...validGrant, ...patch }] },
    });
    assert.equal(result.allowed, false);
    assert.equal(result.code, "SOURCE_ACCESS_GRANT_MISSING");
  }
});

test("ambiguous evidence registry matches fail closed", () => {
  const result = resolveWorkerSourceAuthorization({
    url,
    evidenceRegistry: { sources: [...evidenceRegistry.sources, { ...evidenceRegistry.sources[0], id: "duplicate" }] },
    accessRegistry: enabledAccessRegistry,
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, "SOURCE_REGISTRY_MATCH_AMBIGUOUS");
});

test("invalid review metadata or non-primary authority fails closed", () => {
  for (const patch of [
    { reviewStatus: "in_review" },
    { authorityTier: "third_party_secondary" },
    { automatedAccessPermitted: false },
    { rights: { ...validGrant.rights, reviewedAt: "2026-02-30" } },
    { rights: { ...validGrant.rights, basis: " " } },
  ]) {
    const result = resolveWorkerSourceAuthorization({
      url, evidenceRegistry,
      accessRegistry: { ...enabledAccessRegistry, grants: [{ ...validGrant, ...patch }] },
    });
    assert.equal(result.allowed, false);
    assert.equal(result.code, "SOURCE_ACCESS_GRANT_INVALID");
  }
});

test("invalid URLs and missing registries fail closed", () => {
  assert.equal(resolveWorkerSourceAuthorization({
    url: "http://docs.example.com", evidenceRegistry, accessRegistry: enabledAccessRegistry,
  }).code, "SOURCE_URL_INVALID");
  assert.equal(resolveWorkerSourceAuthorization({
    url, evidenceRegistry: null, accessRegistry: enabledAccessRegistry,
  }).code, "SOURCE_REGISTRY_UNAVAILABLE");
});
