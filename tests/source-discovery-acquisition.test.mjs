import test from "node:test";
import assert from "node:assert/strict";
import { discoverManufacturerDocuments, downloadApprovedPdf } from "../scripts/source-discovery-acquisition.mjs";

function response(body, headers = {}, status = 200) {
  const bytes = Buffer.from(body);
  return new Response(bytes, { status, headers: { "content-length": String(bytes.length), ...headers } });
}
function registryFixture() {
  const source = {
    id: "src-test-001",
    authorityTier: "manufacturer_primary",
    reviewStatus: "verified",
    rights: {
      processingPermitted: true,
      redistributionPermitted: "not_permitted",
      reviewedBy: "rights-reviewer",
      reviewedAt: "2026-12-01T10:00:00.000Z",
      basis: "Documented permission for this exact document"
    }
  };
  const url = "https://maker.example/a.pdf";
  const documentRecord = {
    id: "doc-test-001",
    canonicalSourceId: source.id,
    downloadUrl: url,
    rightsEvidence: {
      documentId: "doc-test-001",
      documentUrl: url,
      url: "https://maker.example/legal/license",
      sha256: "a".repeat(64),
      locator: "License notice, section 2",
      evidenceKind: "official_license_text",
      licenseId: "CC-BY-4.0",
      permissions: { download: true }
    }
  };
  return {
    sourceRegistry: { sources: [source] },
    documentRecord,
    candidate: { url, host: "maker.example", sourceId: source.id, robotsAllowed: true }
  };
}

test("discovers only same-host PDFs listed in a permitted sitemap", async () => {
  const fetchImpl = async url => {
    if (url.pathname === "/robots.txt") return response("User-agent: *\nAllow: /\nSitemap: https://maker.example/sitemap.xml");
    if (url.pathname === "/sitemap.xml") return response("<urlset><url><loc>https://maker.example/files/manual.pdf</loc></url><url><loc>https://other.example/x.pdf</loc></url></urlset>");
    throw new Error("unexpected request");
  };
  const report = await discoverManufacturerDocuments({ sourceUrls: [{ id: "src-test-001", url: "https://maker.example/product/model" }], fetchImpl });
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].sourceId, "src-test-001");
  assert.equal(report.candidates[0].processingPermitted, false);
  assert.equal(report.candidates[0].eligibleForDownload, false);
});
test("fails closed when robots.txt cannot be fetched", async () => {
  const report = await discoverManufacturerDocuments({ sourceUrls: ["https://maker.example/product"], fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(report.candidates.length, 0);
  assert.equal(report.rejected[0].reason, "ROBOTS_UNAVAILABLE_FAIL_CLOSED");
});
test("honours disallow rules", async () => {
  const fetchImpl = async url => url.pathname === "/robots.txt"
    ? response("User-agent: *\nDisallow: /private/")
    : response("<urlset><url><loc>https://maker.example/private/manual.pdf</loc></url></urlset>");
  const report = await discoverManufacturerDocuments({ sourceUrls: ["https://maker.example/product"], fetchImpl });
  assert.equal(report.candidates.length, 0);
});
test("blocks downloads without canonical source registry", async () => {
  const { candidate, documentRecord } = registryFixture();
  await assert.rejects(() => downloadApprovedPdf(candidate, { documentRecord }), /CANONICAL_SOURCE_REGISTRY_REQUIRED/);
});
test("blocks downloads without canonical document record", async () => {
  const { candidate, sourceRegistry } = registryFixture();
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry }), /CANONICAL_DOCUMENT_RECORD_REQUIRED/);
});
test("blocks source ID substitution", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  candidate.sourceId = "src-other";
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry, documentRecord }), /CANONICAL_SOURCE_ID_NOT_FOUND/);
});
test("blocks a candidate that is not the registered document download URL", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  candidate.url = "https://maker.example/other.pdf";
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry, documentRecord }), /CANONICAL_DOCUMENT_SCOPE_MISMATCH/);
});
test("blocks an unreviewed canonical source", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  sourceRegistry.sources[0].reviewStatus = "not_reviewed";
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry, documentRecord }), /RIGHTS_DECISION_DENIED_SOURCE_NOT_VERIFIED/);
});
test("blocks an absent document-specific rights decision", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  delete documentRecord.rightsEvidence;
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry, documentRecord }), /RIGHTS_DECISION_DENIED_LICENSE_EVIDENCE_MISSING/);
});
test("blocks download when document license does not grant it", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  documentRecord.rightsEvidence.permissions.download = false;
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry, documentRecord }), /RIGHTS_DECISION_DENIED_OPERATION_NOT_EXPLICITLY_PERMITTED/);
});
test("downloads bounded PDF only after canonical permission and records hash", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  const pdf = Buffer.from("%PDF-1.7\nfixture");
  const result = await downloadApprovedPdf(candidate, {
    sourceRegistry, documentRecord, minIntervalMs: 0,
    now: () => Date.parse("2026-12-03T12:00:00.000Z"),
    fetchImpl: async () => new Response(pdf, { headers: { "content-type": "application/pdf" } })
  });
  assert.equal(result.metadata.byteSize, pdf.length);
  assert.match(result.metadata.sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.metadata.sourceId, "src-test-001");
  assert.equal(result.metadata.rightsDecision.status, "APPROVED");
  assert.equal(result.metadata.redistribution, "not_permitted");
  assert.equal(result.metadata.catalogMutation, false);
});
test("rejects non-PDF response and oversized content", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry, documentRecord, minIntervalMs: 0, fetchImpl: async () => response("<html>", { "content-type": "text/html" }) }), /UNSUPPORTED_CONTENT_TYPE/);
  await assert.rejects(() => downloadApprovedPdf(candidate, { sourceRegistry, documentRecord, maxBytes: 8, minIntervalMs: 0, fetchImpl: async () => new Response(Buffer.from("%PDF-1.7 oversized")) }), /CONTENT_TOO_LARGE/);
});
test("rejects cross-host redirects", async () => {
  const { candidate, sourceRegistry, documentRecord } = registryFixture();
  await assert.rejects(() => downloadApprovedPdf(candidate, {
    sourceRegistry, documentRecord, minIntervalMs: 0,
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://evil.example/a.pdf" } })
  }), /UNSAFE_URL_OR_CROSS_HOST_REDIRECT/);
});
