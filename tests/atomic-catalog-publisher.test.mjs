import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createAtomicCatalogPublisher } from "../scripts/atomic-catalog-publisher.mjs";
import { REQUIRED_PUBLICATION_GATES } from "../scripts/publication-readiness-engine.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const readiness = (overrides = {}) => ({
  pageId: "robot-new", decisionId: "decision-123", decision: "publish", publishEligible: true,
  gates: REQUIRED_PUBLICATION_GATES.map(name => ({ name, status: "passed", reasonCodes: [] })),
  ...overrides,
});
const record = () => ({ id: "robot-new", manufacturer: "Example Robotics", model: "ER-1",
  category: "industrial", specifications: [], media: [] });
async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-publisher-"));
  const publicRoot = path.join(dir, "public");
  const catalogPath = path.join(publicRoot, "robots.json");
  const lockPath = path.join(dir, "private", "catalog.lock");
  await mkdir(path.dirname(catalogPath), { recursive: true });
  await writeFile(catalogPath, JSON.stringify({ schemaVersion: "1.0.0", records: [] }, null, 2) + "\n");
  const publisher = createAtomicCatalogPublisher({ catalogPath, lockPath, publicRoot,
    validateCatalog: async value => value.schemaVersion === "1.0.0" &&
      Array.isArray(value.records) && new Set(value.records.map(item => item.id)).size === value.records.length });
  return { dir, publicRoot, catalogPath, lockPath, publisher, expectedCatalogSha256: hash(await readFile(catalogPath)) };
}

test("publishes atomically only after all ten gates pass and verifies readback", async () => {
  const f = await fixture();
  try {
    const result = await f.publisher({ record: record(), readiness: readiness(), expectedCatalogSha256: f.expectedCatalogSha256 });
    assert.equal(result.success, true);
    assert.equal(result.action, "created");
    assert.equal(JSON.parse(await readFile(f.catalogPath, "utf8")).records.length, 1);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test("retry after uncertain response is idempotent for the exact existing record", async () => {
  const f = await fixture();
  try {
    await f.publisher({ record: record(), readiness: readiness(), expectedCatalogSha256: f.expectedCatalogSha256 });
    const result = await f.publisher({ record: record(), readiness: readiness(), expectedCatalogSha256: f.expectedCatalogSha256 });
    assert.equal(result.idempotent, true);
    assert.equal(result.action, "already_present");
    assert.equal(JSON.parse(await readFile(f.catalogPath, "utf8")).records.length, 1);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test("rejects missing gates and stale catalog without mutating concurrent changes", async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.publisher({ record: record(), readiness: readiness({ publishEligible: false }), expectedCatalogSha256: f.expectedCatalogSha256 }), /NOT_APPROVED/);
    await writeFile(f.catalogPath, JSON.stringify({ schemaVersion: "1.0.0", records: [{ id: "concurrent" }] }));
    await assert.rejects(f.publisher({ record: record(), readiness: readiness(), expectedCatalogSha256: f.expectedCatalogSha256 }), /CATALOG_CHANGED/);
    assert.equal(JSON.parse(await readFile(f.catalogPath, "utf8")).records[0].id, "concurrent");
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test("rejects conflicting duplicate IDs and active publication lock", async () => {
  const f = await fixture();
  try {
    const db = JSON.parse(await readFile(f.catalogPath, "utf8"));
    db.records.push({ ...record(), model: "Different" });
    await writeFile(f.catalogPath, JSON.stringify(db));
    const digest = hash(await readFile(f.catalogPath));
    await assert.rejects(f.publisher({ record: record(), readiness: readiness(), expectedCatalogSha256: digest }), /IDEMPOTENCY_CONFLICT/);
    await mkdir(path.dirname(f.lockPath), { recursive: true });
    await writeFile(f.lockPath, "held");
    await assert.rejects(f.publisher({ record: { ...record(), id: "other" }, readiness: readiness({ pageId: "other" }), expectedCatalogSha256: digest }), /PUBLICATION_LOCKED/);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test("requires canonical catalog validator and complete record shape", async () => {
  assert.throws(() => createAtomicCatalogPublisher({ catalogPath: "public/catalog.json", lockPath: "private.lock", publicRoot: "public" }), /validateCatalog/);
  const f = await fixture();
  try {
    await assert.rejects(f.publisher({ record: { ...record(), model: "" }, readiness: readiness(), expectedCatalogSha256: f.expectedCatalogSha256 }), /RECORD_INVALID/);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});


test("enforces public catalog and private lock path boundaries", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-path-policy-"));
  const publicRoot = path.join(dir, "public");
  try {
    assert.throws(() => createAtomicCatalogPublisher({
      catalogPath: path.join(dir, "private", "robots.json"),
      lockPath: path.join(dir, "private", "lock"), publicRoot,
      validateCatalog: () => true,
    }), /inside publicRoot/);
    assert.throws(() => createAtomicCatalogPublisher({
      catalogPath: path.join(publicRoot, "robots.json"),
      lockPath: path.join(publicRoot, ".lock"), publicRoot,
      validateCatalog: () => true,
    }), /outside publicRoot/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
