import test from "node:test";
import assert from "node:assert/strict";
import { buildAutonomousProductionBatch, normalizeCandidateUrl } from "../scripts/autonomous-production-batch.mjs";

function pilotFixture() {
  return Array.from({ length: 100 }, (_, index) => ({
    id: "candidate-" + String(index + 1).padStart(3, "0"),
    discoveryProvider: index % 2 ? "manufacturer-sitemap" : "crossref",
    canonicalUrl: "https://docs.example.org/manual-" + (index + 1) + ".pdf"
  }));
}

test("builds an exact 100-candidate dry-run manifest with deterministic checksum", () => {
  const candidates = pilotFixture();
  const first = buildAutonomousProductionBatch({ candidates, generatedAt: "2026-12-12T08:00:00.000Z" });
  const second = buildAutonomousProductionBatch({ candidates, generatedAt: "2026-12-12T08:00:00.000Z" });
  assert.equal(first.summary.reconciled, 100);
  assert.equal(first.summary.unique, 100);
  assert.equal(first.summary.duplicates, 0);
  assert.equal(first.summary.quarantined, 0);
  assert.equal(first.manifest.sha256, second.manifest.sha256);
  assert.equal(first.runId, second.runId);
  assert.equal(first.policy.catalogMutationAllowed, false);
  assert.equal(first.policy.publicationAllowed, false);
});

test("deduplicates by normalized URL, DOI, document ID and content hash while retaining every candidate", () => {
  const candidates = pilotFixture();
  candidates[1].canonicalUrl = "https://DOCS.example.org/manual-1.pdf/?utm_source=mail#page=2";
  candidates[2].doi = "https://doi.org/10.1234/ROBO.2026";
  candidates[3].doi = "doi:10.1234/robo.2026";
  candidates[4].documentId = "DOC-42";
  candidates[5].documentId = "doc-42";
  candidates[6].sha256 = "a".repeat(64);
  candidates[7].sha256 = "A".repeat(64);
  const report = buildAutonomousProductionBatch({ candidates });
  assert.equal(report.summary.reconciled, 100);
  assert.equal(report.summary.duplicates, 4);
  assert.equal(report.candidates[1].duplicateOf, "candidate-001");
  assert.equal(report.candidates[3].duplicateOf, "candidate-003");
  assert.equal(report.candidates[5].duplicateOf, "candidate-005");
  assert.equal(report.candidates[7].duplicateOf, "candidate-007");
  assert.equal(report.policy.duplicateRecordsDeleted, false);
});

test("quarantined duplicate cannot become canonical or suppress a valid candidate", () => {
  const candidates = pilotFixture();
  candidates[0].sha256 = "not-a-hash";
  candidates[1].canonicalUrl = candidates[0].canonicalUrl;
  const report = buildAutonomousProductionBatch({ candidates });
  assert.equal(report.candidates[0].status, "quarantined");
  assert.equal(report.candidates[1].status, "unique");
  assert.equal(report.candidates[1].duplicateOf, null);
  assert.equal(report.summary.unique, 99);
  assert.equal(report.summary.quarantined, 1);
});

test("quarantines candidates without a provider or valid deduplication identifier", () => {
  const candidates = pilotFixture();
  candidates[0].canonicalUrl = "http://insecure.example/manual.pdf";
  candidates[0].discoveryProvider = "";
  const report = buildAutonomousProductionBatch({ candidates });
  assert.equal(report.summary.quarantined, 1);
  assert.deepEqual(report.candidates[0].reasonCodes, [
    "DISCOVERY_PROVIDER_REQUIRED",
    "NO_VALID_DEDUPLICATION_IDENTIFIER"
  ]);
});

test("rejects manifest count mismatch and duplicate candidate IDs", () => {
  assert.throws(() => buildAutonomousProductionBatch({ candidates: pilotFixture().slice(0, 99) }), /MANIFEST_COUNT_MISMATCH/);
  const candidates = pilotFixture();
  candidates[1].id = candidates[0].id;
  assert.throws(() => buildAutonomousProductionBatch({ candidates }), /DUPLICATE_CANDIDATE_ID/);
});

test("normalizes only public HTTPS URLs and strips tracking and fragment noise", () => {
  assert.equal(
    normalizeCandidateUrl("https://EXAMPLE.org/path/?utm_source=x&b=2&a=1#section"),
    "https://example.org/path?a=1&b=2"
  );
  assert.equal(normalizeCandidateUrl("http://example.org/manual.pdf"), null);
  assert.equal(normalizeCandidateUrl("https://user:pass@example.org/manual.pdf"), null);
});

test("does not mutate the caller's manifest input", () => {
  const candidates = pilotFixture();
  const before = structuredClone(candidates);
  buildAutonomousProductionBatch({ candidates });
  assert.deepEqual(candidates, before);
});

test("quarantines credential-bearing URLs without retaining secret query values", () => {
  const result = buildAutonomousProductionBatch({
    expectedCount: 1,
    candidates: [{
      id: "secret-url",
      discoveryProvider: "test-provider",
      canonicalUrl: "https://docs.example.org/manual.pdf?token=super-secret&version=2"
    }]
  });
  assert.equal(result.candidates[0].status, "quarantined");
  assert.ok(result.candidates[0].reasonCodes.includes("SENSITIVE_URL_QUERY_PARAMETER"));
  assert.equal(result.candidates[0].normalizedUrl, null);
  assert.equal(JSON.stringify(result).includes("super-secret"), false);
});
