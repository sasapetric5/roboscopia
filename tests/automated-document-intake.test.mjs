import test from "node:test";
import assert from "node:assert/strict";
import { buildAutomatedDocumentIntakePlan, runPolicyAwareDocumentDiscovery } from "../scripts/automated-document-intake.mjs";

const url = "https://maker.example/manual.pdf";
function fixtures({ policy = {}, sourceOverrides = {}, docOverrides = {}, candidates } = {}) {
  const source = {
    id: "src-1", url, authorityTier: "manufacturer_primary", reviewStatus: "verified",
    rights: { processingPermitted: true, automatedAccessPermitted: true, reviewedBy: "reviewer",
      reviewedAt: "2026-12-01T00:00:00.000Z", basis: "Explicit scoped permission" },
    ...sourceOverrides
  };
  const doc = {
    id: "doc-1", canonicalSourceId: "src-1", sourcePageUrl: url, downloadUrl: url, officialHost: "maker.example",
    modelIds: ["robot-1"], acquisition: { status: "not_acquired", processingPermission: true },
    rightsEvidence: { documentId: "doc-1", documentUrl: url, url: "https://maker.example/license",
      sha256: "a".repeat(64), locator: "License section 2", evidenceKind: "official_license_text",
      licenseId: "CC-BY-4.0", permissions: { download: true } },
    ...docOverrides
  };
  return {
    sourceRegistry: { sources: [source], records: [{ id: "robot-1" }] },
    documentRegistry: { policy: { networkAutomation: true, scraping: false, automaticPdfDownload: true, ...policy }, sources: [doc] },
    discoveryReport: { candidates: candidates ?? [{ url, host: "maker.example", sourceId: "src-1", documentId: null, robotsAllowed: true }] }
  };
}

test("automatically binds a discovered URL to one exact canonical document and model", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures());
  assert.equal(report.items[0].documentId, "doc-1");
  assert.equal(report.items[0].status, "READY_FOR_EXISTING_DOWNLOAD_GATE");
  assert.equal(report.items[0].downloadEligible, true);
  assert.equal(report.items[0].parol6DispatchEligible, false);
});
test("global policy disabled prevents download eligibility", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ policy: { networkAutomation: false, automaticPdfDownload: false } }));
  assert.equal(report.items[0].status, "BLOCKED_BY_POLICY_OR_SOURCE_RIGHTS");
  assert.equal(report.items[0].downloadEligible, false);
});
test("unreviewed or restricted source is held automatically", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ sourceOverrides: { reviewStatus: "not_reviewed" } }));
  assert.ok(report.items[0].reasonCodes.includes("SOURCE_NOT_VERIFIED"));
});
test("no exact document URL match is quarantined, not guessed", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ docOverrides: { downloadUrl: "https://maker.example/other.pdf" } }));
  assert.equal(report.items[0].status, "QUARANTINED_DOCUMENT_IDENTITY");
});
test("ambiguous model identity is quarantined", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ sourceRegistry: undefined, docOverrides: { modelIds: ["missing"] } }));
  assert.equal(report.items[0].status, "QUARANTINED_MODEL_IDENTITY");
});
test("duplicate candidate URLs are not dispatched twice", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ candidates: [
    { url, host: "maker.example", sourceId: "src-1", robotsAllowed: true },
    { url, host: "maker.example", sourceId: "src-1", robotsAllowed: true }
  ] }));
  assert.equal(report.items[1].status, "DUPLICATE_DISCOVERY_CANDIDATE");
});
test("processed documents are reused without redownload", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ docOverrides: { acquisition: { status: "processed", processingPermission: true } } }));
  assert.equal(report.items[0].status, "ALREADY_PROCESSED_NO_REDOWNLOAD");
});
test("missing explicit DOWNLOAD permission blocks exact candidate", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ docOverrides: { rightsEvidence: {
    documentId: "doc-1", documentUrl: url, url: "https://maker.example/license",
    sha256: "a".repeat(64), locator: "License section 2", evidenceKind: "official_license_text",
    licenseId: "CC-BY-4.0", permissions: { download: false }
  } } }));
  assert.equal(report.items[0].status, "BLOCKED_EXACT_DOWNLOAD_RIGHTS");
});
test("planner never downloads, processes, mutates or dispatches", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures());
  assert.equal(report.policy.downloadsPerformed, false);
  assert.equal(report.policy.processingPerformed, false);
  assert.equal(report.policy.catalogMutation, false);
  assert.equal(report.items[0].parol6DispatchEligible, false);
});

test("global acquisition policy prevents all network discovery", async () => {
  const fixture = fixtures({ policy: { networkAutomation: false, automaticPdfDownload: false } });
  let calls = 0;
  const report = await runPolicyAwareDocumentDiscovery({ ...fixture, fetchImpl: async () => { calls++; throw new Error("must not fetch"); } });
  assert.equal(report.status, "NOT_RUN_POLICY_BLOCKED");
  assert.equal(report.policy.networkRequestsMade, false);
  assert.equal(calls, 0);
});
test("source-level restrictions prevent discovery even when global policy allows it", async () => {
  const fixture = fixtures({ sourceOverrides: { rights: { processingPermitted: false, automatedAccessPermitted: false } } });
  let calls = 0;
  const report = await runPolicyAwareDocumentDiscovery({ ...fixture, fetchImpl: async () => { calls++; throw new Error("must not fetch"); } });
  assert.equal(report.status, "NO_SOURCE_WITH_EXPLICIT_AUTOMATION_AUTHORIZATION");
  assert.equal(calls, 0);
});
test("permitted source discovery runs only after explicit source and document permissions", async () => {
  const fixture = fixtures();
  fixture.documentRegistry.sources[0].rightsEvidence.permissions.automatedAccess = true;
  const fetchImpl = async requestUrl => {
    const parsed = new URL(requestUrl);
    if (parsed.pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\nSitemap: https://maker.example/sitemap.xml");
    return new Response("<urlset><url><loc>https://maker.example/manual.pdf</loc></url></urlset>");
  };
  const report = await runPolicyAwareDocumentDiscovery({ ...fixture, fetchImpl });
  assert.equal(report.status, "DISCOVERY_COMPLETED");
  assert.equal(report.policy.networkRequestsMade, true);
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].documentId, "doc-1");
});

test("acquired documents are reused without redownload", () => {
  const report = buildAutomatedDocumentIntakePlan(fixtures({ docOverrides: {
    acquisition: { status: "acquired", processingPermission: true, sha256: "b".repeat(64) }
  } }));
  assert.equal(report.items[0].status, "ALREADY_ACQUIRED_NO_REDOWNLOAD");
  assert.equal(report.items[0].downloadEligible, false);
});
test("duplicate acquired content hashes are quarantined", () => {
  const fixture = fixtures({ docOverrides: {
    acquisition: { status: "acquired", processingPermission: true, sha256: "c".repeat(64) }
  } });
  fixture.documentRegistry.sources.push({
    ...fixture.documentRegistry.sources[0], id: "doc-duplicate", downloadUrl: "https://maker.example/other.pdf",
    acquisition: { status: "acquired", processingPermission: true, sha256: "c".repeat(64) }
  });
  const report = buildAutomatedDocumentIntakePlan(fixture);
  assert.equal(report.items[0].status, "DUPLICATE_CONTENT_HASH");
});

test("expired or revoked rights evidence blocks network discovery", async () => {
  const fixture = fixtures();
  fixture.documentRegistry.sources[0].rightsEvidence.permissions.automatedAccess = true;
  fixture.documentRegistry.sources[0].rightsEvidence.revokedAt = "2026-12-01T00:00:00.000Z";
  let calls = 0;
  const report = await runPolicyAwareDocumentDiscovery({
    ...fixture,
    fetchImpl: async () => { calls++; throw new Error("must not fetch revoked material"); }
  });
  assert.equal(report.status, "NO_SOURCE_WITH_EXPLICIT_AUTOMATION_AUTHORIZATION");
  assert.equal(calls, 0);
  assert.ok(report.rejected[0].reasonCodes.some(code => code.includes("RIGHTS_ENGINE_RIGHTS_REVOKED")));
});
