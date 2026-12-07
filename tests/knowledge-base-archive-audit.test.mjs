import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditKnowledgeBaseArchives } from "../scripts/knowledge-base-archive-audit.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "roboscopia-kb-audit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const robotsDir = join(root, "robots");
  const cncDir = join(root, "cnc");
  await mkdir(join(robotsDir, "models"), { recursive: true });
  await mkdir(join(cncDir, "models"), { recursive: true });
  const robot = { id: "robot-a", manufacturerId: "maker-robot", sources: [{ url: "https://maker.example/products/robot-a" }], relatedModels: [{ type: "cnc", id: "cnc-a", relation: "machine_tending" }] };
  const cnc = { id: "cnc-a", manufacturerId: "maker-cnc", sources: [{ url: "https://maker.example/products/cnc-a" }], relatedModels: [{ type: "robot", id: "robot-a", relation: "machine_tending" }] };
  await writeFile(join(robotsDir, "manufacturers.json"), JSON.stringify({ manufacturers: [{ id: "maker-robot" }] }));
  await writeFile(join(cncDir, "manufacturers.json"), JSON.stringify({ manufacturers: [{ id: "maker-cnc" }] }));
  await writeFile(join(robotsDir, "models", "robot-a.json"), JSON.stringify(robot));
  await writeFile(join(cncDir, "models", "cnc-a.json"), JSON.stringify(cnc));
  await writeFile(join(robotsDir, "index.json"), JSON.stringify({ models: [{ id: robot.id }] }));
  await writeFile(join(cncDir, "index.json"), JSON.stringify({ models: [{ id: cnc.id }] }));
  const mediaFile = join(root, "media.json");
  await writeFile(mediaFile, JSON.stringify({ media: [{ id: "asset-a", entityType: "cnc", entityId: "cnc-a", rightsStatus: "licensed", rightsEvidence: { evidenceUrl: "https://rights.example/license" }, permittedUse: ["display"], published: true }] }));
  return { root, robotsDir, cncDir, mediaFile };
}

test("validates both catalogs and resolves cross-catalog links", async (t) => {
  const input = await fixture(t);
  const report = await auditKnowledgeBaseArchives(input);
  assert.equal(report.status, "passed");
  assert.equal(report.importEligible, true);
  assert.deepEqual(report.catalogs, { robots: 1, cnc: 1 });
  assert.equal(report.canonicalCatalogMutated, false);
});

test("fails closed when a counterpart catalog is missing", async (t) => {
  const input = await fixture(t);
  await rm(input.robotsDir, { recursive: true, force: true });
  const report = await auditKnowledgeBaseArchives(input);
  assert.equal(report.status, "failed");
  assert.equal(report.importEligible, false);
  assert.ok(report.issues.some((item) => item.code === "CATALOG_DIRECTORY_MISSING"));
  assert.ok(report.issues.some((item) => item.code === "RELATION_TARGET_MISSING"));
});

test("rejects unresolved relationship and media entity references", async (t) => {
  const input = await fixture(t);
  const robotPath = join(input.robotsDir, "models", "robot-a.json");
  const robot = JSON.parse(await readFile(robotPath, "utf8"));
  robot.relatedModels[0].id = "missing-cnc";
  await writeFile(robotPath, JSON.stringify(robot));
  await writeFile(input.mediaFile, JSON.stringify({ media: [{ id: "asset-a", entityType: "robot", entityId: "missing-robot", rightsStatus: "licensed", published: true }] }));
  const report = await auditKnowledgeBaseArchives(input);
  assert.ok(report.issues.some((item) => item.code === "RELATION_TARGET_MISSING"));
  assert.ok(report.issues.some((item) => item.code === "MEDIA_ENTITY_REFERENCE_MISSING"));
});

test("marks sample identities and example-domain sources as review required", async (t) => {
  const input = await fixture(t);
  const path = join(input.cncDir, "models", "cnc-a.json");
  const cnc = JSON.parse(await readFile(path, "utf8"));
  cnc._sample = true;
  cnc.sources[0].url = "https://example.com/datasheet";
  await writeFile(path, JSON.stringify(cnc));
  const report = await auditKnowledgeBaseArchives(input);
  assert.equal(report.status, "review_required");
  assert.equal(report.importEligible, false);
  assert.ok(report.issues.some((item) => item.code === "SAMPLE_MODEL_NOT_IMPORTABLE"));
  assert.ok(report.issues.some((item) => item.code === "PLACEHOLDER_SOURCE_URL"));
});

test("blocks published media with unconfirmed rights", async (t) => {
  const input = await fixture(t);
  await writeFile(input.mediaFile, JSON.stringify({ media: [{ id: "asset-a", entityType: "cnc", entityId: "cnc-a", rightsStatus: "permission_not_confirmed", published: true }] }));
  const report = await auditKnowledgeBaseArchives(input);
  assert.equal(report.status, "failed");
  assert.ok(report.issues.some((item) => item.code === "UNCLEARED_MEDIA_PUBLISHED"));
});

test("does not treat a declared media rights status as proof", async (t) => {
  const input = await fixture(t);
  await writeFile(input.mediaFile, JSON.stringify({ media: [{ id: "asset-a", entityType: "cnc", entityId: "cnc-a", rightsStatus: "own", permittedUse: ["display"], published: true }] }));
  const report = await auditKnowledgeBaseArchives(input);
  assert.equal(report.status, "review_required");
  assert.equal(report.importEligible, false);
  assert.ok(report.issues.some((item) => item.code === "MEDIA_RIGHTS_EVIDENCE_MISSING"));
});
