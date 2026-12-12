import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { importCrossrefMetadata } from "../adapters/crossref-metadata-import.mjs";

function fixture() {
  return { message: { items: [
    {
      DOI: "10.1234/ROBO.2026.01", title: ["Robotics manufacturing review"],
      publisher: "Example Academic Press", "container-title": ["Journal of Robotics"],
      type: "journal-article", "published-print": { "date-parts": [[2026, 4, 9]] },
      author: [{ given: "Ada", family: "Example", ORCID: "https://orcid.org/0000-0000-0000-0000" }],
      URL: "https://doi.org/10.1234/robo.2026.01",
      license: [{ URL: "https://creativecommons.org/licenses/by/4.0/" }],
      abstract: "<jats:p>Copyrighted abstract must not be retained.</jats:p>"
    },
    { DOI: "10.1234/robo.2026.01", title: ["Duplicate DOI"] },
    { DOI: "not-a-doi", title: ["Invalid record"] },
    { DOI: "10.1234/no-title" }
  ] } };
}

test("imports Crossref metadata as pending proposals without rights or publication approval", () => {
  const report = importCrossrefMetadata(fixture());
  assert.equal(report.mode, "offline_metadata_import");
  assert.equal(report.counts.proposals, 1);
  assert.equal(report.counts.rejected, 3);
  const proposal = report.proposals[0];
  assert.equal(proposal.title, "Robotics manufacturing review");
  assert.equal(proposal.publicationDate, "2026-04-09");
  assert.equal(proposal.authors[0].family, "Example");
  assert.equal(proposal.licenseEvidenceStatus, "metadata_reference_only");
  assert.equal(proposal.rights.processingPermitted, false);
  assert.equal(proposal.publication.status, "blocked");
  assert.equal(Object.hasOwn(proposal, "abstract"), false);
  assert.equal(report.policy.networkAccessPerformed, false);
  assert.equal(report.policy.catalogMutationAllowed, false);
});

test("rejects malformed Crossref response envelopes", () => {
  assert.throws(() => importCrossrefMetadata({}), /INVALID_CROSSREF_RESPONSE_ENVELOPE/);
});

test("enforces bounded record limits", () => {
  assert.throws(() => importCrossrefMetadata(fixture(), { maxRecords: 501 }), /INVALID_CROSSREF_IMPORT_LIMIT/);
  const report = importCrossrefMetadata(fixture(), { maxRecords: 1 });
  assert.equal(report.processedCount, 1);
});

test("CLI imports a local JSON file and emits a machine-readable report", () => {
  const dir = mkdtempSync(join(tmpdir(), "roboscopia-crossref-"));
  try {
    const input = join(dir, "crossref.json");
    writeFileSync(input, JSON.stringify(fixture()));
    const script = resolve("scripts/import-crossref-metadata.mjs");
    const output = execFileSync(process.execPath, [script, "--input", input, "--max-records", "10"], { encoding: "utf8" });
    const report = JSON.parse(output);
    assert.equal(report.counts.proposals, 1);
    assert.equal(report.policy.networkAccessPerformed, false);
    assert.equal(report.policy.publicationAllowed, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
