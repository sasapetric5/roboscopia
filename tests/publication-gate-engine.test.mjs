import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePublicationGate } from "../scripts/publication-gate-engine.mjs";

const valid = () => ({
  candidateId: "candidate-spot-production",
  identity: { status: "confirmed", modelId: "spot", configurationStatus: "confirmed" },
  claims: [{
    claimId: "spot-speed",
    factualStatus: "verified",
    evidenceStatus: "verified",
    sourceId: "src-spot-manufacturer",
    documentSha256: "a".repeat(64),
    locator: "PDF page 12, Performance"
  }],
  conflicts: { status: "none" },
  assetRights: [{
    assetId: "spot-approved-photo",
    operation: "PUBLIC_DISPLAY",
    status: "APPROVED",
    conditionsSatisfied: true
  }],
  schemaValidation: { status: "valid" }
});

test("approves only when every independent publication gate explicitly passes", () => {
  const result = evaluatePublicationGate(valid());
  assert.equal(result.status, "APPROVED_FOR_PUBLICATION");
  assert.equal(result.publicationAllowed, true);
  assert.equal(result.publicationPerformed, false);
  assert.equal(result.catalogMutationAllowed, false);
  assert.deepEqual(result.reasonCodes, []);
});

test("missing identity or configuration is routed to automated retry", () => {
  const candidate = valid();
  candidate.identity.configurationStatus = "pending";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "AUTOMATED_ENRICHMENT_RETRY");
  assert.ok(result.reasonCodes.includes("MODEL_IDENTITY_OR_CONFIGURATION_NOT_CONFIRMED"));
});

test("ambiguous model identity or configuration is quarantined", () => {
  const candidate = valid();
  candidate.identity.status = "ambiguous";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "QUARANTINED_EXCEPTION");
  assert.ok(result.reasonCodes.includes("MODEL_OR_CONFIGURATION_AMBIGUOUS"));
});

test("ingestion eligibility is not treated as factual verification", () => {
  const candidate = valid();
  candidate.claims[0].factualStatus = "eligible_for_automatic_ingestion";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "AUTOMATED_ENRICHMENT_RETRY");
  assert.ok(result.reasonCodes.includes("FACTUAL_CLAIM_NOT_VERIFIED"));
});

test("missing source, document hash or locator blocks publication", () => {
  const candidate = valid();
  delete candidate.claims[0].sourceId;
  delete candidate.claims[0].documentSha256;
  delete candidate.claims[0].locator;
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "AUTOMATED_ENRICHMENT_RETRY");
  assert.ok(result.reasonCodes.includes("TRACEABLE_EVIDENCE_INCOMPLETE"));
});

test("invalid or tampered evidence integrity is quarantined", () => {
  const candidate = valid();
  candidate.claims[0].evidenceStatus = "tampered";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "QUARANTINED_EXCEPTION");
  assert.ok(result.reasonCodes.includes("EVIDENCE_INTEGRITY_FAILURE"));
});

test("unresolved material conflict is quarantined", () => {
  const candidate = valid();
  candidate.conflicts.status = "unresolved";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "QUARANTINED_EXCEPTION");
  assert.ok(result.reasonCodes.includes("UNRESOLVED_MATERIAL_CONFLICT"));
});

test("pending conflict analysis triggers automated retry", () => {
  const candidate = valid();
  candidate.conflicts.status = "pending";
  assert.equal(evaluatePublicationGate(candidate).status, "AUTOMATED_ENRICHMENT_RETRY");
});

test("PROCESS permission or DOWNLOAD permission cannot substitute for PUBLIC_DISPLAY", () => {
  const candidate = valid();
  candidate.assetRights[0].operation = "PROCESS";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "QUARANTINED_EXCEPTION");
  assert.ok(result.reasonCodes.includes("ASSET_RIGHTS_OPERATION_SCOPE_MISMATCH"));
});

test("uncleared public display rights are quarantined", () => {
  const candidate = valid();
  candidate.assetRights[0].status = "QUARANTINED";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "QUARANTINED_EXCEPTION");
  assert.ok(result.reasonCodes.includes("PUBLIC_DISPLAY_RIGHTS_UNCLEARED"));
});

test("restricted display rights pass only when every condition is satisfied", () => {
  const candidate = valid();
  candidate.assetRights[0].status = "RESTRICTED";
  candidate.assetRights[0].conditionsSatisfied = false;
  assert.equal(evaluatePublicationGate(candidate).status, "AUTOMATED_ENRICHMENT_RETRY");
  candidate.assetRights[0].conditionsSatisfied = true;
  assert.equal(evaluatePublicationGate(candidate).status, "APPROVED_FOR_PUBLICATION");
});

test("no asset rights decisions can be inferred from missing data", () => {
  const candidate = valid();
  delete candidate.assetRights;
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "AUTOMATED_ENRICHMENT_RETRY");
  assert.ok(result.reasonCodes.includes("ASSET_RIGHTS_DECISIONS_MISSING"));
});

test("invalid publication schema is quarantined; pending schema is retried", () => {
  const candidate = valid();
  candidate.schemaValidation.status = "pending";
  assert.equal(evaluatePublicationGate(candidate).status, "AUTOMATED_ENRICHMENT_RETRY");
  candidate.schemaValidation.status = "invalid";
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "QUARANTINED_EXCEPTION");
  assert.ok(result.reasonCodes.includes("PUBLICATION_SCHEMA_INVALID"));
});

test("duplicate claim and asset identities are quarantined", () => {
  const candidate = valid();
  candidate.claims.push({ ...candidate.claims[0] });
  candidate.assetRights.push({ ...candidate.assetRights[0] });
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "QUARANTINED_EXCEPTION");
  assert.ok(result.reasonCodes.includes("CLAIM_ID_MISSING_OR_DUPLICATED"));
  assert.ok(result.reasonCodes.includes("ASSET_RIGHTS_SCOPE_MISSING_OR_DUPLICATED"));
});

test("empty public claims cannot be published", () => {
  const candidate = valid();
  candidate.claims = [];
  assert.equal(evaluatePublicationGate(candidate).status, "AUTOMATED_ENRICHMENT_RETRY");
});

test("missing candidate ID fails closed", () => {
  const candidate = valid();
  delete candidate.candidateId;
  const result = evaluatePublicationGate(candidate);
  assert.equal(result.status, "AUTOMATED_ENRICHMENT_RETRY");
  assert.ok(result.reasonCodes.includes("CANDIDATE_ID_MISSING"));
});

test("does not mutate candidate input", () => {
  const candidate = valid();
  const before = JSON.stringify(candidate);
  evaluatePublicationGate(candidate);
  assert.equal(JSON.stringify(candidate), before);
});

test("unknown and missing statuses never default to approved", () => {
  const candidate = valid();
  candidate.claims[0].factualStatus = undefined;
  candidate.identity.status = "unknown";
  candidate.schemaValidation.status = "unknown";
  assert.notEqual(evaluatePublicationGate(candidate).status, "APPROVED_FOR_PUBLICATION");
});
