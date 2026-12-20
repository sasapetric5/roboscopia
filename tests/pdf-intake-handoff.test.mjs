import test from "node:test";
import assert from "node:assert/strict";
import { resolvePdfIntakeHandoff } from "../adapters/pdf-intake-handoff.mjs";

const url = "https://docs.example.com/manual.pdf";
const sha = "a".repeat(64);
const source = {
  id: "src-1234",
  url: "https://docs.example.com/specs",
  reviewStatus: "verified",
  authorityTier: "manufacturer_primary",
  rights: {
    processingPermitted: true,
    automatedAccessPermitted: true,
    reviewedBy: "test reviewer",
    reviewedAt: "2026-12-19T00:00:00.000Z",
    basis: "Synthetic rights fixture for resolver tests",
  },
};
const document = {
  id: "doc-example-01",
  canonicalSourceId: "src-1234",
  sourcePageUrl: "https://docs.example.com/specs",
  downloadUrl: url,
  officialHost: "docs.example.com",
  deliveryHost: "docs.example.com",
  documentType: "pdf",
  modelIds: ["model-1"],
  revision: "A",
  rightsEvidence: {
    documentId: "doc-example-01",
    documentUrl: url,
    documentSha256: sha,
    url: "https://rights.example.com/decision.pdf",
    sha256: "b".repeat(64),
    locator: "Rights decision, section 2",
    evidenceKind: "written_permission",
    licenseId: "MIT",
    permissions: { download: true, process: true },
  },
};
const model = { id: "model-1", model: "Example Robot", manufacturerId: "example-maker" };
const candidate = { url, sourceId: "src-1234", robotsAllowed: true, reviewedAt: "2026-12-20T12:00:00.000Z" };
const registries = () => ({
  documentRegistry: { sources: [structuredClone(document)] },
  sourceRegistry: { sources: [structuredClone(source)], records: [structuredClone(model)] },
});

test("unknown discovered PDF is held and cannot be handed to acquisition", () => {
  const { documentRegistry, sourceRegistry } = registries();
  const result = resolvePdfIntakeHandoff({
    candidate: { ...candidate, url: "https://docs.example.com/unknown.pdf" },
    documentRegistry, sourceRegistry,
  });
  assert.equal(result.status, "held");
  assert.deepEqual(result.reasonCodes, ["PDF_DOCUMENT_NOT_REGISTERED"]);
  assert.equal(result.downloadEligible, false);
});

test("ambiguous exact PDF registry match is held", () => {
  const { documentRegistry, sourceRegistry } = registries();
  documentRegistry.sources.push(structuredClone(document));
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["PDF_DOCUMENT_MATCH_AMBIGUOUS"]);
});

test("same file URL under a different canonical source ID is not accepted", () => {
  const { documentRegistry, sourceRegistry } = registries();
  const result = resolvePdfIntakeHandoff({
    candidate: { ...candidate, sourceId: "src-9999" }, documentRegistry, sourceRegistry,
  });
  assert.deepEqual(result.reasonCodes, ["PDF_DOCUMENT_NOT_REGISTERED"]);
});

test("registered URL with a mismatched delivery host is held", () => {
  const { documentRegistry, sourceRegistry } = registries();
  documentRegistry.sources[0].deliveryHost = "cdn.other.example";
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["PDF_DELIVERY_HOST_MISMATCH"]);
});

test("ambiguous model identity is held", () => {
  const { documentRegistry, sourceRegistry } = registries();
  documentRegistry.sources[0].modelIds = ["model-1", "model-2"];
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["PDF_MODEL_IDENTITY_NOT_UNIQUE"]);
});

test("source URL must match the canonical source record exactly", () => {
  const { documentRegistry, sourceRegistry } = registries();
  sourceRegistry.sources[0].url = "https://docs.example.com/other";
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["PDF_SOURCE_URL_BINDING_MISMATCH"]);
});

test("existing acquired hash cannot conflict with rights evidence hash", () => {
  const { documentRegistry, sourceRegistry } = registries();
  documentRegistry.sources[0].acquisition = { sha256: "c".repeat(64) };
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["DOCUMENT_PROCESS_RIGHTS_NOT_APPROVED_OR_HASH_NOT_BOUND"]);
});

test("missing document-scoped DOWNLOAD permission is held", () => {
  const { documentRegistry, sourceRegistry } = registries();
  delete documentRegistry.sources[0].rightsEvidence;
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["DOCUMENT_DOWNLOAD_RIGHTS_NOT_APPROVED"]);
});

test("missing document-scoped PROCESS permission is held", () => {
  const { documentRegistry, sourceRegistry } = registries();
  documentRegistry.sources[0].rightsEvidence.permissions.process = false;
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["DOCUMENT_PROCESS_RIGHTS_NOT_APPROVED_OR_HASH_NOT_BOUND"]);
});

test("source access and document rights must both be explicitly approved", () => {
  const { documentRegistry, sourceRegistry } = registries();
  sourceRegistry.sources[0].rights.automatedAccessPermitted = false;
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.deepEqual(result.reasonCodes, ["SOURCE_DOWNLOAD_RIGHTS_NOT_APPROVED"]);
});

test("authorized PDF receives a handoff descriptor without performing a download", () => {
  const { documentRegistry, sourceRegistry } = registries();
  const result = resolvePdfIntakeHandoff({ candidate, documentRegistry, sourceRegistry });
  assert.equal(result.status, "ready_for_authorized_node_intake");
  assert.equal(result.documentId, "doc-example-01");
  assert.equal(result.sourceId, "src-1234");
  assert.equal(result.modelId, "model-1");
  assert.equal(result.downloadEligible, true);
  assert.equal(result.processingEligibleAfterHashCheck, true);
  assert.equal(result.policy.networkRequestPerformed, false);
  assert.equal(result.policy.extractionPerformed, false);
  assert.equal(result.policy.publicDisplayRightsNotImplied, true);
});
