import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { authorizeRoboscopiaCrawlSeed, prepareCrawlerEvidenceIntake, resolveCrawlerSourceIdentity } from "../adapters/crawler-source-intake.mjs";

const source = {
  id: "src-test", url: "https://docs.example.com/manual", authorityTier: "manufacturer_primary",
  reviewStatus: "verified",
  rights: {
    automatedAccessPermitted: true, processingPermitted: true, reviewedBy: "reviewer",
    reviewedAt: "2026-12-01T00:00:00Z", basis: "Written permission for automated access and processing.",
  },
};

test("crawl seed authorization requires exact registry source, verified rights and robots clearance", () => {
  const registry = { sources: [source] };
  assert.equal(authorizeRoboscopiaCrawlSeed({ url: source.url, sourceRegistry: registry, robotsAllowed: true }).allowed, true);
  assert.equal(authorizeRoboscopiaCrawlSeed({ url: source.url, sourceRegistry: registry, robotsAllowed: false }).allowed, false);
  assert.equal(authorizeRoboscopiaCrawlSeed({ url: "https://other.example.com/", sourceRegistry: registry, robotsAllowed: true }).code, "CRAWL_SOURCE_NOT_REGISTERED");
  assert.equal(authorizeRoboscopiaCrawlSeed({ url: source.url, sourceRegistry: { sources: [{ ...source, reviewStatus: "not_reviewed" }] }, robotsAllowed: true }).allowed, false);
});

test("unregistered crawler pages become proposals and their text is not retained", () => {
  const report = prepareCrawlerEvidenceIntake({
    jobId: "job-1", providerId: "browser-run",
    records: [{ url: "https://new.example.com/specs", title: "New robot", status: "completed", markdown: "Payload: 10 kg", robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" }],
    sourceRegistry: { sources: [] },
    now: "2026-12-05T12:00:00Z",
  });
  assert.equal(report.counts.accepted, 1);
  assert.equal(report.counts.quarantined, 1);
  assert.equal(report.candidates[0].sourceProposal.status, "new_source_candidate");
  assert.equal(report.candidates[0].document.textForExtraction, null);
  assert.equal(report.candidates[0].publication.catalogMutationAllowed, false);
});

test("PROCESS permission is evaluated by canonical Rights Engine before text is handed to extraction", () => {
  const url = "https://docs.example.com/manual";
  const markdown = "Payload: 10 kg";
  const hash = createHash("sha256").update(markdown, "utf8").digest("hex");
  const document = {
    id: "doc-test", sourceId: source.id, url, sha256: hash,
    rightsEvidence: {
      documentId: "doc-test", documentUrl: url, documentSha256: hash,
      url: "https://docs.example.com/rights", sha256: "b".repeat(64),
      locator: "Terms section 2", evidenceKind: "written_permission",
      licenseId: "CC-BY-4.0",
      permissions: { process: true },
    },
  };
  const report = prepareCrawlerEvidenceIntake({
    jobId: "job-2", providerId: "browser-run",
    records: [{ url, title: "Manual", status: "completed", markdown, robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" }],
    sourceRegistry: { sources: [source] },
    documentByUrl: { [url]: document },
    now: "2026-12-05T12:00:00Z",
  });
  assert.equal(report.counts.eligibleForExtraction, 1);
  assert.equal(report.candidates[0].document.textForExtraction, markdown);
  assert.equal(report.candidates[0].rightsDecision.status, "APPROVED");
  assert.equal(report.candidates[0].extractionReport.counts.candidates, 1);
  assert.equal(report.candidates[0].evidenceEngine.status, "extracted_unverified");
  assert.equal(report.candidates[0].publication.catalogMutationAllowed, false);
});

test("crawler intake rejects malformed records and never performs factual auto-approval", () => {
  const report = prepareCrawlerEvidenceIntake({
    jobId: "job-3", providerId: "crawl4ai",
    records: [
      { url: "http://bad.example.com", markdown: "x" },
      { url: "https://docs.example.com/a", status: "error", markdown: "x" },
      { url: "https://docs.example.com/b", status: "completed", markdown: "y", robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" },
    ],
    sourceRegistry: { sources: [] },
    now: "2026-12-05T12:00:00Z",
  });
  assert.equal(report.counts.accepted, 1);
  assert.equal(report.candidates[0].evidenceEngine.factualVerification, "not_performed");
  assert.equal(report.candidates[0].evidenceEngine.automaticApproval, false);
});

test("page-level robots denial and missing robots timestamps fail closed", () => {
  const report = prepareCrawlerEvidenceIntake({
    jobId: "job-4", providerId: "test-provider",
    records: [
      { url: source.url, status: "completed", markdown: "Payload: 10 kg", robotsAllowed: false, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" },
      { url: source.url, status: "completed", markdown: "Payload: 10 kg", robotsAllowed: true },
    ],
    sourceRegistry: { sources: [source] },
    now: "2026-12-05T12:00:00Z",
  });
  assert.equal(report.counts.eligibleForExtraction, 0);
  assert.equal(report.counts.robotsBlocked, 2);
  assert.ok(report.candidates.every(item => item.document.textForExtraction === null));
});

test("rights clearance is quarantined when its hash does not match the exact crawler capture", () => {
  const markdown = "Payload: 10 kg";
  const wrongHash = "a".repeat(64);
  const document = {
    id: "doc-hash-mismatch", sourceId: source.id, url: source.url, sha256: wrongHash,
    rightsEvidence: {
      documentId: "doc-hash-mismatch", documentUrl: source.url, documentSha256: wrongHash,
      url: "https://docs.example.com/rights", sha256: "b".repeat(64),
      locator: "Terms section 2", evidenceKind: "written_permission",
      licenseId: "CC-BY-4.0", permissions: { process: true },
    },
  };
  const report = prepareCrawlerEvidenceIntake({
    jobId: "job-5", providerId: "test-provider",
    records: [{ url: source.url, status: "completed", markdown, robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" }],
    sourceRegistry: { sources: [source] }, documentByUrl: { [source.url]: document },
    now: "2026-12-05T12:00:00Z",
  });
  assert.equal(report.candidates[0].rightsDecision.status, "QUARANTINED");
  assert.ok(report.candidates[0].rightsDecision.reasonCodes.includes("CRAWLER_CAPTURE_OR_RIGHTS_HASH_MISMATCH"));
  assert.equal(report.candidates[0].document.textForExtraction, null);
});

test("exact canonical URL duplicates are recorded once without merging distinct source identities", () => {
  const firstMarkdown = "Payload: 10 kg";
  const report = prepareCrawlerEvidenceIntake({
    jobId: "job-dedupe-1", providerId: "test-provider",
    records: [
      { url: "https://docs.example.com/manual#overview", title: "Manual", status: "completed", markdown: firstMarkdown, robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" },
      { url: "https://docs.example.com/manual", title: "Manual duplicate", status: "completed", markdown: firstMarkdown, robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" },
      { url: "https://mirror.example.net/manual", title: "Mirror", status: "completed", markdown: firstMarkdown, robotsAllowed: true, robotsCheckedAt: "2026-12-05T11:59:00Z", robotsExpiresAt: "2026-12-06T11:59:00Z" },
    ],
    sourceRegistry: { sources: [] },
    now: "2026-12-05T12:00:00Z",
  });
  assert.equal(report.counts.received, 3);
  assert.equal(report.counts.accepted, 2);
  assert.equal(report.counts.duplicates, 1);
  assert.equal(report.counts.rejected, 0);
  assert.deepEqual(report.duplicates, [{
    candidateId: "job-dedupe-1:1",
    duplicateOfCandidateId: "job-dedupe-1:0",
    url: "https://docs.example.com/manual",
    reason: "EXACT_CANONICAL_URL_AND_ROBOTS_EVIDENCE_DUPLICATE",
  }]);
  assert.deepEqual(report.candidates.map(item => item.candidateId), ["job-dedupe-1:0", "job-dedupe-1:2"]);
  assert.equal(report.policy.catalogMutationAllowed, false);
});

test("source identity resolution uses exact canonical URLs and keeps review state separate from trust", () => {
  const registry = { sources: [source] };
  const exact = resolveCrawlerSourceIdentity({
    url: "https://docs.example.com/manual#page-2",
    sourceRegistry: registry,
  });
  assert.equal(exact.status, "registered_verified");
  assert.equal(exact.sourceId, source.id);
  assert.equal(exact.normalizedUrl, source.url);

  const lookalike = resolveCrawlerSourceIdentity({
    url: "https://docs-example.com/manual",
    sourceRegistry: registry,
  });
  assert.equal(lookalike.status, "unregistered");

  const unreviewed = resolveCrawlerSourceIdentity({
    url: source.url,
    sourceRegistry: { sources: [{ ...source, reviewStatus: "not_reviewed", rights: undefined }] },
  });
  assert.equal(unreviewed.status, "registered_unreviewed");

  const restricted = resolveCrawlerSourceIdentity({
    url: source.url,
    sourceRegistry: { sources: [{ ...source, reviewStatus: "reviewed_restrictions_identified" }] },
  });
  assert.equal(restricted.status, "registered_restricted");

  const ambiguous = resolveCrawlerSourceIdentity({
    url: source.url,
    sourceRegistry: { sources: [source, { ...source, id: "src-test-duplicate" }] },
  });
  assert.equal(ambiguous.status, "ambiguous");
  assert.equal(ambiguous.matchCount, 2);
});

test("verified source identity does not imply automated access permission", () => {
  const restrictedAccess = {
    ...source,
    rights: { ...source.rights, automatedAccessPermitted: false },
  };
  const identity = resolveCrawlerSourceIdentity({
    url: restrictedAccess.url,
    sourceRegistry: { sources: [restrictedAccess] },
  });
  assert.equal(identity.status, "registered_verified");
  assert.equal(authorizeRoboscopiaCrawlSeed({
    url: restrictedAccess.url,
    sourceRegistry: { sources: [restrictedAccess] },
    robotsAllowed: true,
  }).allowed, false);
});

test("source identity resolver accepts an explicit canonical URL but rejects duplicate registry identities", () => {
  const alias = { ...source, url: "https://docs.example.com/legacy-manual", canonicalUrl: source.url };
  const resolved = resolveCrawlerSourceIdentity({
    url: source.url + "#specifications",
    sourceRegistry: { sources: [alias] },
  });
  assert.equal(resolved.status, "registered_verified");
  assert.equal(resolved.sourceId, source.id);

  const duplicateIdentity = resolveCrawlerSourceIdentity({
    url: source.url,
    sourceRegistry: { sources: [alias, { ...source, id: "src-test-second" }] },
  });
  assert.equal(duplicateIdentity.status, "ambiguous");
  assert.equal(duplicateIdentity.sourceId, null);
});
