import test from "node:test";
import assert from "node:assert/strict";
import { discoverManufacturerDocuments, downloadApprovedPdf, resolveCanonicalAcquisitionAuthorization } from "../scripts/source-discovery-acquisition.mjs";

function response(body, headers = {}, status = 200) {
  const bytes = Buffer.from(body);
  return new Response(bytes, { status, headers: { "content-length": String(bytes.length), ...headers } });
}
function registryFixture() {
  const source = { id: "src-test-001", authorityTier: "manufacturer_primary", reviewStatus: "verified",
    rights: { processingPermitted: true, automatedAccessPermitted: true, redistributionPermitted: "not_permitted",
      reviewedBy: "rights-reviewer", reviewedAt: "2026-12-01T10:00:00.000Z", basis: "Documented permission for this exact document" } };
  const url = "https://maker.example/a.pdf";
  const documentRecord = { id: "doc-test-001", canonicalSourceId: source.id, downloadUrl: url, officialHost: "maker.example",
    rightsEvidence: { documentId: "doc-test-001", documentUrl: url, url: "https://maker.example/legal/license",
      sha256: "a".repeat(64), locator: "License notice, section 2", evidenceKind: "official_license_text",
      licenseId: "CC-BY-4.0", permissions: { download: true } } };
  return { sourceRegistry: { sources: [source] }, documentRegistry: { sources: [documentRecord] },
    candidate: { url, host: "maker.example", sourceId: source.id, documentId: documentRecord.id, robotsAllowed: true } };
}
test("discovers same-host PDFs while leaving rights unestablished", async () => {
  const fetchImpl = async url => url.pathname === "/robots.txt"
    ? response("User-agent: *\nAllow: /\nSitemap: https://maker.example/sitemap.xml")
    : response("<urlset><url><loc>https://maker.example/files/manual.pdf</loc></url></urlset>");
  const report = await discoverManufacturerDocuments({ sourceUrls: [{ id: "src-test-001", documentId: "doc-test-001", url: "https://maker.example/product" }], fetchImpl });
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].sourceId, "src-test-001");
  assert.equal(report.candidates[0].documentId, null, "a landing-page document ID must not be copied onto a different sitemap PDF");
  assert.equal(report.candidates[0].eligibleForDownload, false);
});
test("binds a discovered PDF only when its URL exactly matches the declared document URL", async () => {
  const fetchImpl = async url => url.pathname === "/robots.txt"
    ? response("User-agent: *\nAllow: /\nSitemap: https://maker.example/sitemap.xml")
    : response("<urlset><url><loc>https://maker.example/files/manual.pdf</loc></url></urlset>");
  const report = await discoverManufacturerDocuments({
    sourceUrls: [{
      id: "src-test-001",
      documentId: "doc-test-001",
      url: "https://maker.example/product",
      documentUrl: "https://maker.example/files/manual.pdf"
    }],
    fetchImpl
  });
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].documentId, "doc-test-001");
  assert.equal(report.candidates[0].eligibleForDownload, false);
});

test("fails closed when robots.txt is unavailable", async () => {
  const report = await discoverManufacturerDocuments({ sourceUrls: ["https://maker.example/product"], fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(report.candidates.length, 0);
  assert.equal(report.rejected[0].reason, "ROBOTS_UNAVAILABLE_FAIL_CLOSED");
});
test("honours robots disallow rules", async () => {
  const fetchImpl = async url => url.pathname === "/robots.txt" ? response("User-agent: *\nDisallow: /private/")
    : response("<urlset><url><loc>https://maker.example/private/manual.pdf</loc></url></urlset>");
  const report = await discoverManufacturerDocuments({ sourceUrls: ["https://maker.example/product"], fetchImpl });
  assert.equal(report.candidates.length, 0);
});
test("authorization requires exact source and document IDs", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  delete candidate.sourceId;
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /CANONICAL_SOURCE_AND_DOCUMENT_IDS_REQUIRED/);
});
test("authorization rejects source ID substitution", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  candidate.sourceId = "src-other";
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /CANONICAL_SOURCE_ID_NOT_FOUND/);
});
test("authorization rejects document/source mismatch", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  documentRegistry.sources[0].canonicalSourceId = "src-other";
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /CANONICAL_DOCUMENT_SCOPE_MISMATCH/);
});
test("authorization rejects URL substitution", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  candidate.url = "https://maker.example/other.pdf";
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /CANONICAL_DOCUMENT_SCOPE_MISMATCH/);
});
test("authorization requires source automated-access permission", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  sourceRegistry.sources[0].rights.automatedAccessPermitted = false;
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /RIGHTS_DECISION_DENIED_SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED/);
});
test("authorization blocks unreviewed source", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  sourceRegistry.sources[0].reviewStatus = "not_reviewed";
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /RIGHTS_DECISION_DENIED_SOURCE_NOT_VERIFIED/);
});
test("authorization blocks missing document-specific license evidence", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  delete documentRegistry.sources[0].rightsEvidence;
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /RIGHTS_DECISION_DENIED_LICENSE_EVIDENCE_MISSING/);
});
test("authorization blocks missing explicit download permission", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  documentRegistry.sources[0].rightsEvidence.permissions.download = false;
  assert.throws(() => resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry }), /RIGHTS_DECISION_DENIED_OPERATION_NOT_EXPLICITLY_PERMITTED/);
});
test("authorization approves fully scoped canonical evidence", () => {
  const { candidate, sourceRegistry, documentRegistry } = registryFixture();
  const result = resolveCanonicalAcquisitionAuthorization(candidate, { sourceRegistry, documentRegistry, now: "2026-12-03T12:00:00.000Z" });
  assert.equal(result.decision.status, "APPROVED");
});
test("real canonical PAROL6 record remains blocked from automated download", async () => {
  const candidate = { sourceId: "src-0020", documentId: "source-robotics-parol6-manual-release1-2026-a",
    url: "https://docs.source-robotics.com/PAROL-docs/1/assets/PAROL6-manual.pdf", host: "docs.source-robotics.com", robotsAllowed: true };
  let fetched = false;
  await assert.rejects(() => downloadApprovedPdf(candidate, { minIntervalMs: 0,
    fetchImpl: async () => { fetched = true; return new Response(Buffer.from("%PDF-1.7")); } }),
  /RIGHTS_DECISION_DENIED_SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED/);
  assert.equal(fetched, false);
});
test("production downloader rejects caller-supplied rights bypasses", async () => {
  const candidate = { sourceId: "src-0020", documentId: "source-robotics-parol6-manual-release1-2026-a",
    url: "https://docs.source-robotics.com/PAROL-docs/1/assets/PAROL6-manual.pdf", host: "docs.source-robotics.com", robotsAllowed: true };
  await assert.rejects(() => downloadApprovedPdf(candidate, { rightsReview: { processingPermitted: true, reviewer: "fake", basis: "fake" },
    minIntervalMs: 0, fetchImpl: async () => new Response(Buffer.from("%PDF-1.7")) }),
  /RIGHTS_DECISION_DENIED_SOURCE_AUTOMATED_ACCESS_NOT_PERMITTED/);
});
