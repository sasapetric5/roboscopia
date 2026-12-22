import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { bindAcquisitionToExtraction } from "../scripts/evidence-acquisition-extraction-adapter.mjs";
import { runAutonomousProductionPilotWithAudit, inspectAutonomousProductionPilotRun } from "../scripts/autonomous-production-pilot-runtime.mjs";

test("evidence source registry contains manufacturer-primary records including the integrated PAROL6 document", async () => {
  const registry = JSON.parse(await readFile(new URL("../data/evidence-document-registry.json", import.meta.url), "utf8"));
  assert.equal(registry.schemaVersion, "1.0.0");
  assert.equal(registry.sources.length, 10);
  assert.equal(new Set(registry.sources.map((item) => item.id)).size, registry.sources.length);
  for (const source of registry.sources) {
    assert.ok(source.sourcePageUrl.startsWith("https://"));
    assert.ok(["pdf", "html"].includes(source.documentType));
    assert.ok(source.modelIds.length > 0 || source.pilotOnly === true);
    if (source.acquisition.status === "processed") {
      assert.equal(source.rightsStatus, "open_license_scoped_cc_by_sa_4_0");
      assert.equal(source.acquisition.status, "processed");
      assert.equal(source.acquisition.rightsReview, "approved");
      assert.equal(source.acquisition.processingPermission, true);
      assert.match(source.acquisition.sha256, /^[a-f0-9]{64}$/);
    } else {
      assert.ok(["review_required", "restricted_automated_access_pending_written_permission"].includes(source.rightsStatus));
      assert.equal(source.acquisition.status, "not_acquired");
      assert.equal(source.acquisition.rightsReview, "pending");
      assert.equal(source.acquisition.sha256, null);
    }
  }
});

test("Spot SDK candidate is registered without granting rights or changing existing claim mappings", async () => {
  const registry = JSON.parse(await readFile(new URL("../data/evidence-document-registry.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const candidate = registry.sources.find((item) => item.id === "spot-sdk-payload-configuration");
  assert.ok(candidate);
  assert.equal(candidate.canonicalSourceId, "src-0018");
  assert.deepEqual(candidate.catalogClaims, []);
  assert.equal(candidate.rightsStatus, "restricted_automated_access_pending_written_permission");
  assert.equal(candidate.acquisition.status, "not_acquired");
  assert.equal(candidate.acquisition.processingPermission, false);
  assert.equal(candidate.acquisition.redistributionPermission, "unknown");
  const canonical = db.sources.find((item) => item.id === "src-0018");
  assert.ok(canonical);
  assert.equal(canonical.reviewStatus, "reviewed_restrictions_identified");
  assert.equal(canonical.rights.processingPermitted, false);
  assert.equal(canonical.rights.automatedAccessPermitted, false);
  assert.equal(canonical.rights.redistributionPermitted, "unknown");
  const spot = db.records.find((item) => item.id === "spot");
  assert.equal(spot.specifications.length, 6);
  assert.ok(spot.specifications.every((claim) => claim.sourceId === "src-0001"));
});

test("acquisition CLI documents manual rights gate and has no download mode", () => {
  const result = spawnSync(process.execPath, ["scripts/evidence-document-acquisition.mjs", "--help"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /never downloads source URLs/i);
  assert.match(result.stdout, /processing-permitted yes/i);
  assert.doesNotMatch(result.stdout, /--download\b/i);
});

test("registered source records link all catalog claims to real catalog model IDs", async () => {
  const registry = JSON.parse(await readFile(new URL("../data/evidence-document-registry.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const ids = new Set(db.records.map((record) => record.id));
  let linked = 0;
  for (const source of registry.sources) {
    for (const modelId of source.modelIds) assert.ok(ids.has(modelId), "unknown model ID: " + modelId);
    assert.ok(Array.isArray(source.catalogClaims));
    linked += source.catalogClaims.length;
  }
  assert.equal(linked, 60);

  const sourceById = new Map(db.sources.map((source) => [source.id, source]));
  for (const source of registry.sources) {
    const canonical = sourceById.get(source.canonicalSourceId);
    assert.ok(canonical, "canonical source ID must resolve: " + source.id);
    const relatedIds = new Set([source.canonicalSourceId, ...(source.relatedSourceIds ?? [])]);
    for (const claim of source.catalogClaims) {
      assert.ok(relatedIds.has(claim.catalogSourceId), "claim source must be declared on its evidence record: " + source.id + " / " + claim.specification);
      const claimSource = sourceById.get(claim.catalogSourceId);
      assert.ok(claimSource, "claim source ID must resolve: " + claim.catalogSourceId);
      assert.ok(
        [source.sourcePageUrl, source.downloadUrl, ...(source.relatedSourceUrls ?? [])].filter(Boolean).includes(claimSource.url) ||
        relatedIds.has(claim.catalogSourceId),
        "claim source relationship must be explicit: " + source.id + " / " + claim.specification
      );
    }
    assert.ok(
      [source.sourcePageUrl, source.downloadUrl].filter(Boolean).includes(canonical.url),
      "source page or download URL must exactly match canonical registry URL: " + source.id
    );
  }
});


test("CLI flags cannot override missing canonical source rights approval", () => {
  const result = spawnSync(process.execPath, [
    "scripts/evidence-document-acquisition.mjs",
    "--source-id", "ur20-user-manual-sw5-26",
    "--file", "does-not-exist.pdf",
    "--processing-permitted", "yes",
    "--output", "unused-report.json"
  ], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /canonical Source Registry|exact URL/i);
  assert.doesNotMatch(result.stderr, /ENOENT|does-not-exist/);
});

test("HTML evidence acquisition remains behind the canonical rights gate", () => {
  const result = spawnSync(process.execPath, [
    "scripts/evidence-document-acquisition.mjs",
    "--source-id", "unitree-go2-product-page",
    "--file", "does-not-exist.html",
    "--processing-permitted", "yes",
    "--rights-reviewer", "self-asserted-reviewer",
    "--rights-note", "self-asserted permission",
    "--redistribution", "unknown",
    "--output", "unused-html-report.json"
  ], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /canonical Source Registry|exact URL/i);
  assert.doesNotMatch(result.stderr, /ENOENT|does-not-exist/);
});


test("capture method cannot be claimed without a capture timestamp", () => {
  const result = spawnSync(process.execPath, [
    "scripts/evidence-document-acquisition.mjs",
    "--source-id", "unitree-go2-product-page",
    "--file", "does-not-exist.html",
    "--processing-permitted", "yes",
    "--rights-reviewer", "self-asserted-reviewer",
    "--rights-note", "self-asserted permission",
    "--redistribution", "unknown",
    "--capture-method", "other_authorized_copy",
    "--output", "unused-capture-report.json"
  ], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /requires --capture-timestamp/i);
});

test("authorized local HTML evidence is processed with provenance and without catalog mutation", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "roboscopia-html-evidence-"));
  try {
    await mkdir(join(workspace, "data"), { recursive: true });
    const registry = JSON.parse(await readFile(new URL("../data/evidence-document-registry.json", import.meta.url), "utf8"));
    const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
    const source = db.sources.find((item) => item.id === "src-0003");
    assert.ok(source, "Unitree Go2 canonical source must exist in the test fixture");
    source.reviewStatus = "verified";
    source.authorityTier = "manufacturer_primary";
    source.lastReviewedAt = "2026-11-22T00:00:00.000Z";
    source.rights = {
      processingPermitted: true,
      redistributionPermitted: "unknown",
      reviewedBy: "synthetic test fixture",
      reviewedAt: "2026-11-22T00:00:00.000Z",
      basis: "Synthetic fixture only; this is not a real-world rights determination."
    };
    const canonicalBefore = JSON.stringify(db);
    await writeFile(join(workspace, "data", "robots.json"), JSON.stringify(db, null, 2));
    await writeFile(join(workspace, "data", "evidence-document-registry.json"), JSON.stringify(registry, null, 2));

    const htmlPath = join(workspace, "authorized-source-capture.html");
    const outputPath = join(workspace, "evidence-report.json");
    const html = `<!doctype html><html><head><title>Unitree Go2</title></head><body>
      <h1>Unitree Go2</h1><section><h2>Performance Parameters</h2>
      <p>Payload: 8 kg</p><p>Maximum speed: 3.7 m/s</p></section></body></html>`;
    await writeFile(htmlPath, html, "utf8");

    const scriptPath = fileURLToPath(new URL("../scripts/evidence-document-acquisition.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [
      scriptPath,
      "--source-id", "unitree-go2-product-page",
      "--file", htmlPath,
      "--processing-permitted", "yes",
      "--model-name", "Go2",
      "--capture-timestamp", "2026-11-22T05:00:00.000Z",
      "--capture-method", "user_supplied_library_copy",
      "--output", outputPath
    ], { cwd: workspace, encoding: "utf8" });

    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(await readFile(outputPath, "utf8"));
    assert.equal(report.localDocument.contentType, "text/html");
    assert.equal(report.localDocument.sha256.length, 64);
    assert.equal(report.localDocument.sourceCaptureTimestamp, "2026-11-22T05:00:00.000Z");
    assert.equal(report.localDocument.sourceCaptureMethod, "user_supplied_library_copy");
    assert.ok(Number.isFinite(Date.parse(report.localDocument.processedAt)));
    assert.equal(report.source.sourceId, "src-0003");
    assert.equal(report.extraction.document.documentId, "unitree-go2-product-page");
    const binding = bindAcquisitionToExtraction({ acquisitionReport: report });
    assert.equal(binding.status, "bound_for_review");
    assert.equal(binding.candidateCounts.boundForReview, report.extraction.candidates.length);
    assert.equal(binding.candidateCounts.quarantined, 0);
    assert.equal(binding.policy.publicationEligible, false);
    assert.equal(binding.policy.automaticApproval, false);
    assert.equal(report.rightsReview.processingPermitted, true);
    assert.equal(report.rightsReview.redistribution, "unknown");
    assert.equal(report.verification.factualVerification, "not_performed");
    assert.equal(report.verification.catalogMutation, false);
    assert.equal(report.extraction.policy.sourcePageFetched, false);
    assert.equal(report.extraction.policy.automaticApproval, false);
    assert.equal(report.extraction.policy.catalogMutated, false);
    assert.ok(report.extraction.counts.candidates >= 2);
    assert.ok(report.extraction.candidates.every((candidate) => candidate.reviewStatus === "extracted_unverified"));

    assert.equal(JSON.stringify(JSON.parse(await readFile(join(workspace, "data", "robots.json"), "utf8"))), canonicalBefore);

    // Feed the real CLI receipt into the existing Pilot 100 runtime.
    // Missing independent factual/publication reports must remain fail-closed.
    const pilotCandidateId = "unitree-go2-product-page";
    const pilot = await runAutonomousProductionPilotWithAudit({
      candidates: [{
        id: pilotCandidateId,
        discoveryProvider: "authorized-local-acquisition-cli",
        canonicalUrl: report.source.sourcePageUrl,
        documentId: report.source.evidenceDocumentId,
        sha256: report.localDocument.sha256,
        acquisitionReport: report,
        candidateRecord: {
          id: pilotCandidateId,
          sourceId: report.source.sourceId,
          documentSha256: report.localDocument.sha256,
          claims: [],
          mediaAssets: []
        }
      }],
      expectedCount: 1,
      generatedAt: "2026-11-22T06:00:00.000Z",
      auditPath: join(workspace, "private", "pilot-audit.jsonl"),
      publicRoot: join(workspace, "public")
    });
    assert.equal(pilot.status, "completed");
    assert.equal(pilot.report.mode, "dry_run");
    assert.equal(pilot.report.candidates[0].acquisitionBinding.status, "bound_for_review");
    assert.equal(pilot.report.candidates[0].processingEligible, false);
    assert.equal(pilot.report.candidates[0].status, "needs_verification");
    assert.equal(pilot.report.candidates[0].publicationActionPerformed, false);
    assert.equal(pilot.report.policy.publicationAllowed, false);
    const pilotSnapshot = await inspectAutonomousProductionPilotRun({
      auditPath: join(workspace, "private", "pilot-audit.jsonl"),
      publicRoot: join(workspace, "public"),
      runId: pilot.runId
    });
    assert.equal(pilotSnapshot.completed, true);
    assert.equal(pilotSnapshot.evaluatedCount, 1);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("PAROL6 is integrated as a processed, rights-scoped catalog model without auto-approval", async () => {
  const registry = JSON.parse(await readFile(new URL("../data/evidence-document-registry.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const pilot = registry.sources.find(item => item.id === "source-robotics-parol6-manual-release1-2026-a");
  assert.ok(pilot);
  assert.equal(pilot.pilotOnly, false);
  assert.deepEqual(pilot.modelIds, ["parol6"]);
  assert.equal(pilot.catalogClaims.length, 21);
  assert.ok(pilot.catalogClaims.every(claim => Object.hasOwn(claim, "catalogValue")));
  assert.equal(pilot.canonicalSourceId, "src-0020");
  assert.equal(pilot.acquisition.status, "processed");
  assert.equal(pilot.acquisition.sha256, "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f");
  assert.equal(pilot.acquisition.byteSize, 13776175);
  assert.equal(pilot.acquisition.pageCount, 402);
  assert.equal(pilot.acquisition.processingPermission, true);
  assert.equal(pilot.acquisition.factualVerification, "not_performed");
  const canonical = db.sources.find(item => item.id === "src-0020");
  assert.equal(canonical.reviewStatus, "verified");
  assert.equal(canonical.rights.processingPermitted, true);
  assert.match(canonical.rights.basis, /CC BY-SA 4\.0/);
  const parol6 = db.records.find(item => item.id === "parol6");
  assert.ok(parol6);
  assert.ok(parol6.specifications.every(claim => claim.provenance?.verificationStatus === "source_linked_unverified"));
});
