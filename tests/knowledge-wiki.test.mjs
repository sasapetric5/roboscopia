import test from "node:test";
import assert from "node:assert/strict";
import { buildKnowledgeIndex, extractWikiLinks, validateWikiRecord } from "../knowledge/wiki-index.mjs";

const date = "2026-12-19T10:00:00Z";
const record = (overrides = {}) => ({
  id: "wiki:spot-overview", title: "Spot overview", kind: "model",
  entityRefs: ["robot:spot"], sourceRefs: ["source:manufacturer"], evidenceRefs: [], links: [],
  claimStatus: "unverified",
  rights: { process: "allowed", download: "unknown", publicDisplay: "unknown", evidenceRefs: [] },
  document: { version: "rev-1", sha256: "a".repeat(64), capturedAt: null, acquiredAt: date },
  createdAt: date, updatedAt: date, body: "See [[wiki:spot-manual|manual]].", ...overrides,
});

test("validates stable metadata while preserving unknown claim and rights states", () => {
  const item = record();
  assert.deepEqual(validateWikiRecord(item), { ok: true, errors: [] });
  assert.equal(item.claimStatus, "unverified");
  assert.equal(item.rights.publicDisplay, "unknown");
});
test("verified claims require both source and evidence references", () => {
  const item = record({ claimStatus: "verified", evidenceRefs: [] });
  assert.ok(validateWikiRecord(item).errors.includes("VERIFIED_CLAIM_REQUIRES_SOURCE_AND_EVIDENCE_REFS"));
});
test("public display permission requires explicit rights evidence", () => {
  const item = record({ rights: { process: "allowed", download: "unknown", publicDisplay: "allowed", evidenceRefs: [] } });
  assert.ok(validateWikiRecord(item).errors.includes("PUBLIC_DISPLAY_REQUIRES_RIGHTS_EVIDENCE_REFS"));
});
test("rejects malformed hashes, timestamps, and duplicate references", () => {
  const item = record({ document: { version: "v1", sha256: "bad", capturedAt: "unknown", acquiredAt: null }, links: ["wiki:x", "wiki:x"] });
  const errors = validateWikiRecord(item).errors;
  assert.ok(errors.includes("INVALID_DOCUMENT_PROVENANCE"));
  assert.ok(errors.includes("INVALID_LINKS"));
});
test("extracts unique internal links but ignores ordinary markdown links", () => {
  assert.deepEqual(extractWikiLinks("A [[wiki:a]] and [[wiki:b|B]], again [[wiki:a]]. [external](https://example.com)"), ["wiki:a", "wiki:b"]);
});
test("builds deterministic backlinks and reports unresolved links", () => {
  const a = record({ links: ["wiki:spot-manual"] });
  const b = record({ id: "wiki:spot-manual", title: "Manual", kind: "document", links: [], body: "Manual", lastVerifiedAt: date });
  const result = buildKnowledgeIndex([a, b], { asOf: date, freshnessDays: 365 });
  assert.equal(result.ok, true);
  const overview = result.entries.find(entry => entry.id === "wiki:spot-overview");
  const manual = result.entries.find(entry => entry.id === "wiki:spot-manual");
  assert.deepEqual(overview.links, ["wiki:spot-manual"]);
  assert.deepEqual(manual.backlinks, ["wiki:spot-overview"]);
  assert.equal(manual.freshness, "current");
  assert.equal(overview.publicationEligible, false);
});
test("flags stale and unknown verification dates without changing source records", () => {
  const old = record({ id: "wiki:old-source", kind: "source", lastVerifiedAt: "2024-01-01T00:00:00Z", body: "" });
  const unknown = record({ id: "wiki:unknown-source", kind: "source", body: "" });
  const result = buildKnowledgeIndex([old, unknown], { asOf: date, freshnessDays: 180 });
  assert.equal(result.summary.stale, 1);
  assert.equal(result.summary.verificationDateUnknown, 1);
  assert.equal(old.lastVerifiedAt, "2024-01-01T00:00:00Z");
});
test("fails closed on duplicate IDs, invalid records, and invalid settings", () => {
  const duplicate = buildKnowledgeIndex([record(), record()], { asOf: date });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.errors[0].errors[0], "DUPLICATE_ID");
  assert.equal(buildKnowledgeIndex([record({ claimStatus: "approved" })], { asOf: date }).ok, false);
  assert.equal(buildKnowledgeIndex([], { asOf: "yesterday" }).code, "INVALID_INDEX_INPUT");
});
