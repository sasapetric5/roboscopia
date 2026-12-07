import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runMediaRightsPipeline } from "../adapters/media-rights-pipeline.mjs";

function fixtureFetch(calls) {
  return async (input, options) => {
    const url = new URL(input);
    calls.push({ url: url.href, redirect: options?.redirect ?? null });
    if (url.hostname === "api.openverse.org" && url.pathname === "/v1/images/") {
      return { ok: true, status: 200, json: async () => ({
        result_count: 1,
        results: [{
          id: "robot-photo-1", title: "Industrial robot", creator: "A. Photographer",
          source: "Example", foreign_landing_url: "https://example.org/photo/1",
          url: "https://cdn.example.org/robot.jpg", thumbnail: "https://cdn.example.org/thumb.jpg",
          license: "by", license_version: "4.0",
          license_url: "https://creativecommons.org/licenses/by/4.0/",
          attribution: "A. Photographer / CC BY 4.0"
        }]
      }) };
    }
    if (url.hostname === "commons.wikimedia.org") {
      return { ok: true, status: 200, json: async () => ({ query: { pages: [] } }) };
    }
    if (url.hostname === "api.openverse.org" && url.pathname === "/v1/images/robot-photo-1/") {
      return { ok: true, status: 200, json: async () => ({
        id: "robot-photo-1", title: "Industrial robot", creator: "A. Photographer",
        foreign_landing_url: "https://example.org/photo/1",
        url: "https://cdn.example.org/robot.jpg", license: "by",
        license_version: "4.0", license_url: "https://creativecommons.org/licenses/by/4.0/",
        attribution: "A. Photographer / CC BY 4.0"
      }) };
    }
    throw new Error("Unexpected URL in test: " + url.href);
  };
}

test("runs discovery through metadata verification and private audit without fetching media binaries", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-media-pipeline-"));
  const calls = [];
  try {
    const report = await runMediaRightsPipeline({
      query: "industrial robot",
      modelId: "ur5e",
      auditPath: path.join(dir, "private", "media.jsonl"),
      publicRoot: path.join(dir, "public"),
      now: "2026-12-07T19:30:00.000Z",
      fetchImpl: fixtureFetch(calls)
    });
    assert.equal(report.discovery.candidateCount, 1);
    assert.equal(report.queue.automatedVerification, 1);
    assert.equal(report.verification.processed, 1);
    assert.equal(report.verification.items[0].rightsVerification.status, "METADATA_VERIFIED");
    assert.equal(report.verification.auditPersistence.integrity.valid, true);
    const auditText = await readFile(path.join(dir, "private", "media.jsonl"), "utf8");
    const auditEvent = JSON.parse(auditText.trim());
    assert.equal(auditEvent.metadataEvidence.title, "Industrial robot");
    assert.equal(auditEvent.metadataEvidence.creator, "A. Photographer");
    assert.equal(auditEvent.metadataEvidence.licenseId, "CC-BY-4.0");
    assert.equal(auditEvent.metadataEvidence.licenseVersion, "4.0");
    assert.equal(auditEvent.metadataEvidence.licenseUrl, "https://creativecommons.org/licenses/by/4.0/");
    assert.equal(auditEvent.metadataEvidence.attributionText, "A. Photographer / CC BY 4.0");
    assert.equal(auditEvent.attributionRecord.creator, "A. Photographer");
    assert.match(auditEvent.metadataEvidence.metadataSha256, /^[a-f0-9]{64}$/);
    assert.equal(report.publicationEligible, false);
    assert.equal(report.catalogMutationAllowed, false);
    assert.equal(report.mediaBinaryDownloaded, false);
    assert.equal(calls.some(call => call.url.includes("/robot.jpg") || call.url.includes("/thumb.jpg")), false);
    assert.equal(calls.filter(call => call.url.startsWith("https://api.openverse.org/")).length, 2);
    assert.equal(calls.every(call => call.redirect === null || call.redirect === "error"), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("does not start discovery when required runtime paths are missing", async () => {
  let calls = 0;
  await assert.rejects(runMediaRightsPipeline({
    query: "robot", modelId: "ur5e",
    fetchImpl: async () => { calls++; throw new Error("must not fetch"); }
  }), /auditPath and publicRoot are required/);
  assert.equal(calls, 0);
});
