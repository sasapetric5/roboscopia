import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { evaluateParol6SourceAccess } from "../scripts/parol6-source-access-preflight.mjs";

async function fixtures() {
  const evidencePackage = JSON.parse(await readFile(new URL("../data/evidence-packages/source-robotics-parol6-release1-2026-a.json", import.meta.url), "utf8"));
  const db = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
  const canonicalSource = db.sources.find((source) => source.id === evidencePackage.document.sourceId);
  assert.ok(canonicalSource);
  return { evidencePackage, canonicalSource };
}

test("PAROL6 PROCESS-only scope blocks automated access and download before any network request", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const report = evaluateParol6SourceAccess({ evidencePackage, canonicalSource, now: "2026-12-22T12:00:00.000Z" });
  assert.equal(report.authorized, false);
  assert.equal(report.status, "BLOCKED_AUTOMATED_ACCESS_OR_DOWNLOAD_NOT_APPROVED");
  assert.deepEqual(report.operations.map((item) => item.operation), ["AUTOMATED_ACCESS", "DOWNLOAD"]);
  assert.ok(report.operations.every((item) => item.status !== "APPROVED"));
  assert.ok(report.reasonCodes.includes("SOURCE_AUTOMATED_ACCESS_NOT_EXPLICITLY_PERMITTED"));
  assert.equal(report.networkAccessPerformed, false);
  assert.equal(report.policy.processingPermissionDoesNotImplyDownload, true);
});

test("package URL must match both canonical Source Registry URL fields", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const alteredPackage = structuredClone(evidencePackage);
  alteredPackage.document.sourceUrl = "https://unregistered.example/PAROL6-manual.pdf";
  const report = evaluateParol6SourceAccess({ evidencePackage: alteredPackage, canonicalSource });
  assert.equal(report.authorized, false);
  assert.equal(report.status, "BLOCKED_SOURCE_OR_PACKAGE_MISMATCH");
  assert.deepEqual(report.reasonCodes, ["PACKAGE_SOURCE_URL_MISMATCH"]);
  assert.equal(report.networkAccessPerformed, false);
});

test("canonical URL mismatch fails closed even when package URL is unchanged", async () => {
  const { evidencePackage, canonicalSource } = await fixtures();
  const alteredSource = { ...canonicalSource, canonicalUrl: "https://unregistered.example/PAROL6-manual.pdf" };
  const report = evaluateParol6SourceAccess({ evidencePackage, canonicalSource: alteredSource });
  assert.equal(report.authorized, false);
  assert.equal(report.status, "BLOCKED_SOURCE_OR_PACKAGE_MISMATCH");
  assert.deepEqual(report.reasonCodes, ["PACKAGE_SOURCE_URL_MISMATCH"]);
  assert.equal(report.networkAccessPerformed, false);
});

test("missing canonical source fails closed without network access", () => {
  const report = evaluateParol6SourceAccess({ evidencePackage: { id: "package" }, canonicalSource: null });
  assert.equal(report.authorized, false);
  assert.equal(report.status, "BLOCKED_SOURCE_OR_PACKAGE_MISSING");
  assert.equal(report.networkAccessPerformed, false);
});

test("PAROL6 workflow contains no remote source-fetch command", async () => {
  const workflow = await readFile(new URL("../.github/workflows/parol6-local-pilot.yml", import.meta.url), "utf8");
  assert.doesNotMatch(workflow, /\bcurl\b|\bwget\b|PAROL6-manual\.pdf/i);
  assert.match(workflow, /parol6-source-access-preflight\.mjs/);
});
