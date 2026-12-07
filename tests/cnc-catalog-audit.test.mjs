import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { auditCncCatalog } from "../scripts/cnc-catalog-audit.mjs";

const [cncDatabase, sourceDatabase] = await Promise.all([
  readFile(new URL("../data/cnc.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("../data/robots.json", import.meta.url), "utf8").then(JSON.parse)
]);

test("canonical CNC catalog resolves its manufacturer and shared official source", () => {
  const report = auditCncCatalog({ cncDatabase, sourceDatabase });
  assert.equal(report.status, "review_required");
  assert.equal(report.models, 3);
  assert.equal(report.manufacturers, 3);
  assert.equal(report.counts.error, 0);
  assert.ok(report.issues.some(issue => issue.code === "CNC_MODEL_REVIEW_PENDING"));
});

test("rejects unknown source IDs and mismatched provenance", () => {
  const copy = structuredClone(cncDatabase);
  copy.records[0].specifications[0].sourceId = "missing-source";
  const report = auditCncCatalog({ cncDatabase: copy, sourceDatabase });
  assert.ok(report.issues.some(issue => issue.code === "CNC_SPEC_SOURCE_UNKNOWN"));
  assert.ok(report.issues.some(issue => issue.code === "CNC_SPEC_PROVENANCE_MISMATCH"));
});

test("rejects publication of unverified CNC records", () => {
  const copy = structuredClone(cncDatabase);
  copy.records[0].published = true;
  const report = auditCncCatalog({ cncDatabase: copy, sourceDatabase });
  assert.ok(report.issues.some(issue => issue.code === "UNVERIFIED_CNC_MODEL_PUBLISHED"));
});

test("rejects duplicate CNC identities and missing manufacturers", () => {
  const copy = structuredClone(cncDatabase);
  copy.records.push({ ...copy.records[0], manufacturerId: "missing-maker" });
  const report = auditCncCatalog({ cncDatabase: copy, sourceDatabase });
  assert.ok(report.issues.some(issue => issue.code === "CNC_MODEL_ID_DUPLICATE"));
  assert.ok(report.issues.some(issue => issue.code === "CNC_MODEL_MANUFACTURER_MISSING"));
});

test("does not allow a verified claim to rely on an unreviewed source", () => {
  const copy = structuredClone(cncDatabase);
  copy.records[0].specifications[0].provenance.verificationStatus = "verified";
  const report = auditCncCatalog({ cncDatabase: copy, sourceDatabase });
  assert.ok(report.issues.some(issue => issue.code === "CNC_SPEC_VERIFICATION_UNSUPPORTED"));
});

test("Okuma MU-S600V is a source-linked candidate with five unverified claims", () => {
  const model = cncDatabase.records.find(x => x.id === "okuma-mu-s600v");
  assert.ok(model);
  assert.equal(model.manufacturerId, "okuma");
  assert.equal(model.recordStatus, "candidate");
  assert.equal(model.published, false);
  assert.equal(model.specifications.length, 5);
  assert.ok(model.specifications.every(spec => spec.sourceId === "src-0022" && spec.provenance.verificationStatus === "source_linked_unverified"));
});

test("Mazak CV5-500 remains a source-linked unpublished candidate", () => {
  const model = cncDatabase.records.find(x => x.id === "mazak-cv5-500");
  assert.ok(model);
  assert.equal(model.axes, 5);
  assert.equal(model.recordStatus, "candidate");
  assert.equal(model.published, false);
  assert.equal(model.specifications.length, 4);
  assert.ok(model.specifications.every(spec => spec.sourceId === "src-0023" && spec.provenance.verificationStatus === "source_linked_unverified"));
});
