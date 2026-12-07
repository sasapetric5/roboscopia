import test from "node:test";
import assert from "node:assert/strict";
import { assessOpenMediaLicense } from "../scripts/media-license-policy.mjs";

const base = {
  license: "by", licenseVersion: "4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  creator: "Photographer", sourceAssetUrl: "https://commons.wikimedia.org/wiki/File:Robot.jpg"
};

test("classifies canonical CC BY 4.0 as category 2 but never publication-approved", () => {
  const result = assessOpenMediaLicense(base);
  assert.equal(result.classification, "open_license_candidate");
  assert.equal(result.category, 2);
  assert.equal(result.automatedVerificationEligible, true);
  assert.equal(result.publicationEligible, false);
  assert.ok(result.requiredChecks.includes("attribution_payload_complete"));
});

test("classifies CC0 as category 1", () => {
  const result = assessOpenMediaLicense({ ...base, license: "CC0", licenseVersion: "1.0", licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/" });
  assert.equal(result.category, 1);
  assert.equal(result.publicationEligible, false);
});

test("classifies CC BY-SA as category 2 and leaves ShareAlike verification explicit", () => {
  const result = assessOpenMediaLicense({ ...base, license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" });
  assert.equal(result.category, 2);
  assert.equal(result.requiredChecks.includes("original_asset_page_and_exact_license_verified"), true);\n  assert.equal(result.requiredChecks.includes("share_alike_downstream_license_compatibility_confirmed"), true);
});

test("excludes non-commercial, no-derivatives and unknown licences from default commercial workflow", () => {
  for (const license of ["by-nc", "by-nd", "copyrighted", ""]) {
    assert.equal(assessOpenMediaLicense({ ...base, license }).automatedVerificationEligible, false);
  }
});

test("requires canonical licence URL and rejects version mismatch", () => {
  assert.equal(assessOpenMediaLicense({ ...base, licenseUrl: "https://example.org/license" }).reasonCode, "CANONICAL_LICENSE_URL_NOT_CONFIRMED");
  assert.equal(assessOpenMediaLicense({ ...base, licenseVersion: "3.0" }).reasonCode, "LICENSE_VERSION_MISMATCH");
});

test("requires original asset page and never infers rights from provider domain", () => {
  assert.equal(assessOpenMediaLicense({ ...base, sourceAssetUrl: "http://commons.wikimedia.org/file" }).reasonCode, "ORIGINAL_ASSET_PAGE_MISSING");
  assert.equal(assessOpenMediaLicense({ ...base, license: "copyrighted" }).reasonCode, "LICENSE_NOT_IN_AUTOMATION_ALLOWLIST");
});

test("requires an explicit licence version", () => {
  assert.equal(assessOpenMediaLicense({ ...base, licenseVersion: "" }).reasonCode, "LICENSE_VERSION_MISMATCH");
});
