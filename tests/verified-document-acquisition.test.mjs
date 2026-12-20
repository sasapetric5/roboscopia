import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { downloadApprovedPdf } from "../scripts/source-discovery-acquisition.mjs";

function fixture() {
  const source = {
    id: "src-test-001", authorityTier: "manufacturer_primary", reviewStatus: "verified",
    rights: {
      processingPermitted: true, automatedAccessPermitted: true, redistributionPermitted: "not_permitted",
      reviewedBy: "rights-reviewer", reviewedAt: "2026-12-01T10:00:00.000Z",
      basis: "Documented permission for this exact document"
    }
  };
  const url = "https://maker.example/a.pdf";
  const documentRecord = {
    id: "doc-test-001", canonicalSourceId: source.id, downloadUrl: url, officialHost: "maker.example",
    rightsEvidence: {
      documentId: "doc-test-001", documentUrl: url, url: "https://maker.example/legal/license",
      sha256: "a".repeat(64), locator: "License notice, section 2", evidenceKind: "official_license_text",
      licenseId: "CC-BY-4.0", permissions: { download: true }
    }
  };
  return {
    sourceRegistry: { sources: [source] },
    documentRegistry: { sources: [documentRecord] },
    candidate: { url, host: "maker.example", sourceId: source.id, documentId: documentRecord.id, robotsAllowed: true }
  };
}
const pdf = Buffer.from("%PDF-1.4\nfixture-pdf-bytes\n%%EOF");

test("downloads exact registered PDF using injected canonical registries", async () => {
  const f = fixture();
  let calls = 0;
  const result = await downloadApprovedPdf(f.candidate, {
    sourceRegistry: f.sourceRegistry, documentRegistry: f.documentRegistry,
    now: () => Date.parse("2026-12-03T12:00:00.000Z"), minIntervalMs: 0,
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url.toString(), f.candidate.url);
      assert.equal(options.redirect, "manual");
      return new Response(pdf, { headers: { "content-type": "application/pdf" } });
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.bytes.toString(), pdf.toString());
  assert.equal(result.metadata.sourceId, "src-test-001");
  assert.equal(result.metadata.documentId, "doc-test-001");
  assert.equal(result.metadata.sha256, createHash("sha256").update(pdf).digest("hex"));
  assert.equal(result.metadata.catalogMutation, false);
});

test("rights denial occurs before any document download request", async () => {
  const f = fixture();
  f.documentRegistry.sources[0].rightsEvidence.permissions.download = false;
  let calls = 0;
  await assert.rejects(() => downloadApprovedPdf(f.candidate, {
    sourceRegistry: f.sourceRegistry, documentRegistry: f.documentRegistry,
    now: () => Date.parse("2026-12-03T12:00:00.000Z"), minIntervalMs: 0,
    fetchImpl: async () => { calls++; return new Response(pdf); }
  }), /RIGHTS_DECISION_DENIED/);
  assert.equal(calls, 0);
});

test("cross-host redirects are rejected and never followed", async () => {
  const f = fixture();
  let calls = 0;
  await assert.rejects(() => downloadApprovedPdf(f.candidate, {
    sourceRegistry: f.sourceRegistry, documentRegistry: f.documentRegistry,
    now: () => Date.parse("2026-12-03T12:00:00.000Z"), minIntervalMs: 0,
    fetchImpl: async () => {
      calls++;
      return new Response(null, { status: 302, headers: { location: "https://attacker.example/collect.pdf" } });
    }
  }), /UNSAFE_URL_OR_CROSS_HOST_REDIRECT/);
  assert.equal(calls, 1);
});

test("non-PDF content is rejected even when the HTTP request succeeds", async () => {
  const f = fixture();
  await assert.rejects(() => downloadApprovedPdf(f.candidate, {
    sourceRegistry: f.sourceRegistry, documentRegistry: f.documentRegistry,
    now: () => Date.parse("2026-12-03T12:00:00.000Z"), minIntervalMs: 0,
    fetchImpl: async () => new Response("not a pdf", { headers: { "content-type": "text/html" } })
  }), /UNSUPPORTED_CONTENT_TYPE_text\/html|PDF_SIGNATURE_MISMATCH/);
});
