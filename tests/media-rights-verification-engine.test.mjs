import test from "node:test";
import assert from "node:assert/strict";
import { verifyMediaRightsCandidate } from "../scripts/media-rights-verification-engine.mjs";

const openverseCandidate = {
  id: "openverse:asset-42",
  provider: "openverse",
  title: "Industrial robot",
  creator: "A. Photographer",
  sourceAssetUrl: "https://example.org/photos/robot",
  license: "by",
  licenseVersion: "4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/"
};

function mock(payload, status = 200, capture = () => {}) {
  return async (url, options) => {
    capture(new URL(url), options);
    return { ok: status >= 200 && status < 300, status, json: async () => payload };
  };
}

const openverseDetail = {
  id: "asset-42",
  title: "Industrial robot",
  creator: "A. Photographer",
  foreign_landing_url: "https://example.org/photos/robot",
  url: "https://cdn.example.org/robot.jpg",
  license: "by",
  license_version: "4.0",
  license_url: "https://creativecommons.org/licenses/by/4.0/",
  attribution: "A. Photographer / Openverse"
};

test("re-fetches exact Openverse asset metadata and verifies a canonical CC BY licence", async () => {
  let requested;
  const result = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock(openverseDetail, 200, (url, options) => { requested = { url, options }; }),
    now: "2026-12-07T12:00:00.000Z"
  });
  assert.equal(requested.url.href, "https://api.openverse.org/v1/images/asset-42/");
  assert.equal(requested.options.redirect, "error");
  assert.equal(result.status, "METADATA_VERIFIED");
  assert.equal(result.licenseCategory, 2);
  assert.equal(result.attribution.creator, "A. Photographer");
  assert.equal(result.attribution.licenseId, "CC-BY-4.0");
  assert.equal(result.automatedMetadataVerificationPassed, true);
  assert.equal(result.rightsStatus, "authority_and_third_party_rights_pending");
  assert.equal(result.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
});

test("verifies Commons metadata using the fixed Commons API and exact page identity", async () => {
  let requested;
  const candidate = {
    id: "wikimedia:123",
    provider: "wikimedia_commons",
    title: "Robot.jpg",
    creator: "Artist",
    sourceAssetUrl: "https://commons.wikimedia.org/wiki/File:Robot.jpg"
  };
  const payload = { query: { pages: [{
    pageid: 123,
    title: "File:Robot.jpg",
    canonicalurl: candidate.sourceAssetUrl,
    imageinfo: [{ url: "https://upload.wikimedia.org/robot.jpg", extmetadata: {
      Artist: { value: "Artist" },
      LicenseShortName: { value: "CC BY-SA 4.0" },
      LicenseVersion: { value: "4.0" },
      LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0/" },
      Attribution: { value: "Artist / CC BY-SA 4.0" },
      Copyrighted: { value: "false" },
      Restrictions: { value: "" }
    }}]
  }] }};
  const result = await verifyMediaRightsCandidate({
    candidate,
    fetchImpl: mock(payload, 200, url => { requested = url; }),
    now: "2026-12-07T12:00:00.000Z"
  });
  assert.equal(requested.hostname, "commons.wikimedia.org");
  assert.equal(requested.searchParams.get("prop"), "imageinfo");
  assert.equal(result.status, "METADATA_VERIFIED");
  assert.ok(result.requiredNextChecks.includes("share_alike_downstream_license_compatibility"));
  assert.equal(result.publicationEligible, false);
});

test("rejects changed licence metadata rather than trusting discovery cache", async () => {
  const result = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({ ...openverseDetail, license: "by-nc" })
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "LICENSE_METADATA_NOT_CANONICAL");
});

test("rejects changed creator and exact asset identity", async () => {
  const changedCreator = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({ ...openverseDetail, creator: "Someone else" })
  });
  assert.equal(changedCreator.reasonCodes[0], "CREATOR_METADATA_CHANGED");
  const changedId = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({ ...openverseDetail, id: "another-asset" })
  });
  assert.equal(changedId.reasonCodes[0], "PROVIDER_ASSET_ID_MISMATCH");
});

test("rejects missing attribution and Commons restriction flags", async () => {
  const missingAttribution = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({ ...openverseDetail, attribution: "" })
  });
  assert.equal(missingAttribution.reasonCodes[0], "ATTRIBUTION_METADATA_MISSING");

  const candidate = {
    id: "wikimedia:123", provider: "wikimedia_commons",
    sourceAssetUrl: "https://commons.wikimedia.org/wiki/File:Robot.jpg"
  };
  const restricted = await verifyMediaRightsCandidate({
    candidate,
    fetchImpl: mock({ query: { pages: [{
      pageid: 123, title: "File:Robot.jpg", canonicalurl: candidate.sourceAssetUrl,
      imageinfo: [{ url: "https://upload.wikimedia.org/robot.jpg", extmetadata: {
        Artist: { value: "Artist" }, LicenseShortName: { value: "CC BY 4.0" },
        LicenseVersion: { value: "4.0" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by/4.0/" },
        Attribution: { value: "Artist" }, Copyrighted: { value: "true" }
      }}]
    }] } })
  });
  assert.equal(restricted.reasonCodes[0], "THIRD_PARTY_OR_RESTRICTION_FLAG_PRESENT");
});

test("fails closed on unsafe source references, provider ids, redirects and network errors", async () => {
  const unsafe = await verifyMediaRightsCandidate({
    candidate: { ...openverseCandidate, sourceAssetUrl: "https://evil.example/file" },
    fetchImpl: mock(openverseDetail)
  });
  assert.equal(unsafe.reasonCodes[0], "ORIGINAL_ASSET_PAGE_MISMATCH");

  const redirectFetch = async (_url, options) => {
    assert.equal(options.redirect, "error");
    return { ok: false, status: 302, json: async () => ({}) };
  };
  const redirect = await verifyMediaRightsCandidate({ candidate: openverseCandidate, fetchImpl: redirectFetch });
  assert.equal(redirect.status, "QUARANTINED");

  const network = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: async () => { throw new Error("network detail must not leak"); }
  });
  assert.equal(network.reasonCodes[0], "OPENVERSE_METADATA_REQUEST_FAILED");

  const malformedCommonsUrl = await verifyMediaRightsCandidate({
    candidate: { id: "wikimedia:123", provider: "wikimedia_commons", sourceAssetUrl: "https://commons.wikimedia.org/wiki/File:Robot%ZZ.jpg" },
    fetchImpl: mock({})
  });
  assert.equal(malformedCommonsUrl.reasonCodes[0], "UNSUPPORTED_OR_UNSAFE_PROVIDER_REFERENCE");
});

test("requires a valid verification timestamp and never fetches media binaries", async () => {
  let calls = 0;
  const result = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    now: "invalid",
    fetchImpl: async () => { calls++; return mock(openverseDetail)(); }
  });
  assert.equal(result.reasonCodes[0], "INVALID_VERIFICATION_TIMESTAMP");
  assert.equal(calls, 0);
});


test("verifies the exact Wikimedia Commons CC0 1.0 label without requiring attribution", async () => {
  const candidate = {
    id: "wikimedia:456", provider: "wikimedia_commons",
    sourceAssetUrl: "https://commons.wikimedia.org/wiki/File:Open_Robot.jpg"
  };
  const payload = { query: { pages: [{
    pageid: 456, title: "File:Open Robot.jpg", canonicalurl: candidate.sourceAssetUrl,
    imageinfo: [{ url: "https://upload.wikimedia.org/open-robot.jpg", extmetadata: {
      Artist: { value: "Unknown" },
      LicenseShortName: { value: "CC0 1.0" },
      LicenseVersion: { value: "1.0" },
      LicenseUrl: { value: "https://creativecommons.org/publicdomain/zero/1.0/" },
      Attribution: { value: "" }, Copyrighted: { value: "false" }, Restrictions: { value: "" }
    }}]
  }] }};
  const result = await verifyMediaRightsCandidate({ candidate, fetchImpl: mock(payload) });
  assert.equal(result.status, "METADATA_VERIFIED");
  assert.equal(result.licenseCategory, 1);
  assert.equal(result.attribution.licenseId, "CC0-1.0");
  assert.equal(result.attribution.attributionText, null);
  assert.equal(result.publicationEligible, false);
});


test("includes title, creator, media locator, licence and attribution in metadata evidence", async () => {
  const result = await verifyMediaRightsCandidate({ candidate: openverseCandidate, fetchImpl: mock(openverseDetail) });
  assert.equal(result.status, "METADATA_VERIFIED");
  assert.equal(result.metadataEvidence.title, openverseDetail.title);
  assert.equal(result.metadataEvidence.creator, openverseDetail.creator);
  assert.equal(result.metadataEvidence.mediaUrl, openverseDetail.url);
  assert.equal(result.metadataEvidence.licenseId, "CC-BY-4.0");
  assert.equal(result.metadataEvidence.licenseVersion, "4.0");
  assert.equal(result.metadataEvidence.attributionText, openverseDetail.attribution);
  assert.equal(result.publicationEligible, false);
});


test("treats a provider 404 for a removed asset as unavailable without inferring licence status", async () => {
  const result = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({}, 404)
  });
  assert.equal(result.status, "QUARANTINED");
  assert.equal(result.reasonCodes[0], "openverse_METADATA_HTTP_404");
  assert.equal(result.publicationEligible, false);
  assert.equal(result.catalogMutationAllowed, false);
});


test("rejects a removed original source page and changed canonical licence details", async () => {
  const removedSource = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({ ...openverseDetail, foreign_landing_url: "" })
  });
  assert.equal(removedSource.reasonCodes[0], "ORIGINAL_ASSET_PAGE_MISMATCH");

  const changedUrl = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({ ...openverseDetail, license_url: "https://creativecommons.org/licenses/by/3.0/" })
  });
  assert.equal(changedUrl.reasonCodes[0], "LICENSE_METADATA_NOT_CANONICAL");

  const changedVersion = await verifyMediaRightsCandidate({
    candidate: openverseCandidate,
    fetchImpl: mock({ ...openverseDetail, license_version: "3.0", license_url: "https://creativecommons.org/licenses/by/3.0/" })
  });
  assert.equal(changedVersion.reasonCodes[0], "LICENSE_METADATA_NOT_CANONICAL");
  for (const result of [removedSource, changedUrl, changedVersion]) {
    assert.equal(result.publicationEligible, false);
    assert.equal(result.catalogMutationAllowed, false);
  }
});
