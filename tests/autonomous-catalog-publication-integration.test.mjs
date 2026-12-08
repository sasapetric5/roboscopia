import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runAutonomousPublication } from "../scripts/autonomous-publication-orchestrator.mjs";
import { createAtomicCatalogPublisherAdapter, validateCanonicalCatalog } from "../scripts/autonomous-catalog-publication-adapter.mjs";
import { createFileBackedPublicationRuntime } from "../scripts/autonomous-publication-runtime.mjs";
import { evaluateMediaOperationScope } from "../scripts/media-operation-scope-engine.mjs";
import { auditDatabase } from "../scripts/data-quality-audit.mjs";

const sha256 = value => createHash("sha256").update(value).digest("hex");
const fixedNow = "2026-12-08T12:00:00.000Z";
const assetSha = "a".repeat(64);
const docSha = "b".repeat(64);
const evidenceSha = "c".repeat(64);

const qualityGates = Object.fromEntries(
  ["content", "publication_rights", "seo", "internal_links", "external_sources", "security", "duplicates", "freshness"]
    .map(name => [name, { status: "passed" }])
);

function buildClearedMediaDecision() {
  const scopedEvidence = {
    assetId: "asset-parol6-1",
    url: "https://rights.example/cc0-record",
    sha256: evidenceSha,
    locator: "CC0 asset deed",
    reviewer: "rights-reviewer",
    basis: "Exact asset permission review",
    reviewedAt: "2026-12-07T10:00:00.000Z",
    permitted: true,
  };
  const source = {
    id: "src-0021",
    authorityTier: "manufacturer_primary",
    reviewStatus: "verified",
    url: "https://source-robotics.example/parol6",
    rights: {
      processingPermitted: true,
      automatedAccessPermitted: true,
      redistributionPermitted: "unknown",
      reviewedBy: "rights-reviewer",
      reviewedAt: "2026-12-07T10:00:00.000Z",
      basis: "Reviewed source access and rights record",
    },
  };
  const document = {
    id: "doc-parol6-img",
    sourceId: "src-0021",
    assetId: "asset-parol6-1",
    mediaType: "image",
    url: "https://media.example/parol6-lab-cell.webp",
    sha256: assetSha,
    rightsEvidence: {
      documentId: "doc-parol6-img",
      assetId: "asset-parol6-1",
      documentUrl: "https://media.example/parol6-lab-cell.webp",
      url: "https://rights.example/cc0-record",
      sha256: evidenceSha,
      documentSha256: assetSha,
      locator: "CC0 asset deed",
      evidenceKind: "official_asset_license",
      licenseId: "CC0-1.0",
      permissions: {
        publicDisplay: true,
        commercialUse: true,
        download: true,
        process: true,
        derivative: true,
        redistribute: true,
        automatedAccess: true,
      },
      mediaOperationScope: { commercial_display: scopedEvidence },
      rightsholderAuthority: { ...scopedEvidence, status: "verified" },
      thirdPartyRights: { ...scopedEvidence, status: "cleared" },
      securityReview: {
        status: "passed",
        assetId: "asset-parol6-1",
        contentSha256: assetSha,
        malwareScanPassed: true,
        fileTypeVerified: true,
        scannedAt: "2026-12-07T10:00:00.000Z",
      },
    },
  };
  return evaluateMediaOperationScope({
    source,
    document,
    operation: "commercial_display",
    context: { commercialUse: true, attributionProvided: false },
    now: fixedNow,
  });
}

function buildScenario({ id = "parol6-lab-cell" } = {}) {
  const candidate = {
    id,
    claims: [{
      claimId: "claim-parol6-payload",
      modelId: id,
      sourceId: "src-0021",
      sourceUrl: "https://source-robotics.example/parol6",
    }],
    mediaAssets: [{
      id: "asset-parol6-1",
      documentId: "doc-parol6-img",
      sourceId: "src-0021",
      sha256: assetSha,
      url: "https://media.example/parol6-lab-cell.webp",
    }],
  };

  const record = {
    id,
    manufacturer: "Source Robotics",
    manufacturerId: "source-robotics",
    model: "PAROL6 Lab Cell",
    family: "PAROL6",
    familyId: "source-robotics-parol6",
    category: "cobot",
    summary: "Compact 6-axis desktop robotic arm cell for laboratory automation.",
    summarySr: "Kompaktna šestoosna robotska ruka za laboratorijsku automatizaciju.",
    specifications: [{
      name: "Maximum payload",
      value: 3,
      unit: "kg",
      source: "https://source-robotics.example/parol6",
      sourceId: "src-0021",
      provenance: {
        sourceId: "src-0021",
        verificationStatus: "source_linked_unverified",
        checkedAt: null,
        applicableModelId: id,
        configurationId: null,
        notes: "p. 4, Payload table",
      },
    }],
    media: [{
      type: "primary",
      url: "https://media.example/parol6-lab-cell.webp",
      sourceId: "src-0021",
      assetId: "asset-parol6-1",
      documentId: "doc-parol6-img",
      sha256: assetSha,
      rightsStatus: "cleared",
    }],
  };

  const sourceVerificationReport = {
    claims: [{
      claimId: "claim-parol6-payload",
      sourceId: "src-0021",
      outcome: "supported",
      evidenceLocator: "p. 4, Payload table",
      reviewedBy: "reviewer",
      reviewedAt: "2026-12-07T11:00:00.000Z",
    }],
    sources: [{ sourceId: "src-0021", sourceReviewStatus: "verified" }],
  };

  const matchingReport = {
    policy: { catalogMutated: false, automaticApproval: false },
    matches: [{
      claimId: "claim-parol6-payload",
      status: "value_match_unverified",
      valueComparison: "equal",
      identity: { sameModel: true, sameSourceId: true },
      evidence: {
        exactMatch: true,
        modelId: id,
        sourceId: "src-0021",
        documentSha256: docSha,
        evidenceQuote: "Maximum payload 3 kg",
        evidenceLocator: "p. 4, Payload table",
      },
    }],
  };

  const mediaOperationDecisions = [buildClearedMediaDecision()];
  return { candidate, record, sourceVerificationReport, matchingReport, mediaOperationDecisions };
}

async function createIntegrationFixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-e2e-pub-"));
  const publicRoot = path.join(dir, "public");
  const privateRoot = path.join(dir, "private");
  const catalogPath = path.join(publicRoot, "robots.json");
  const lockPath = path.join(privateRoot, "catalog.lock");
  const auditPath = path.join(privateRoot, "audit.jsonl");
  const reviewQueuePath = path.join(privateRoot, "quarantine.jsonl");
  await mkdir(publicRoot, { recursive: true });
  await mkdir(privateRoot, { recursive: true });

  const canonicalSeed = await readFile(path.resolve("data/robots.json"), "utf8");
  await writeFile(catalogPath, canonicalSeed, "utf8");

  const publisher = createAtomicCatalogPublisherAdapter({
    catalogPath,
    lockPath,
    publicRoot,
    validateCatalog: validateCanonicalCatalog,
  });
  const runtime = createFileBackedPublicationRuntime({
    auditPath,
    reviewQueuePath,
    publicRoot,
    publish: publisher,
  });

  const readJsonl = async filePath => {
    const raw = await readFile(filePath, "utf8").catch(() => "");
    return raw.split("\n").filter(Boolean).map(line => JSON.parse(line));
  };

  return {
    dir,
    publicRoot,
    catalogPath,
    lockPath,
    auditPath,
    reviewQueuePath,
    runtime: { ...runtime, catalogPath },
    initialSha256: sha256(canonicalSeed),
    initialCount: JSON.parse(canonicalSeed).records.length,
    readAuditEntries: () => readJsonl(auditPath),
    readQuarantineEntries: () => readJsonl(reviewQueuePath),
  };
}

test("publishes candidate passing all 11 gates through real atomic publisher and persists to canonical catalog", async () => {
  const f = await createIntegrationFixture();
  try {
    const s = buildScenario();
    const { gateReport, publication } = await runAutonomousPublication({
      ...s,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });

    assert.equal(Object.values(gateReport.gates).every(g => g.status === "passed"), true);
    assert.equal(publication.decision, "AUTO_PUBLISH");
    assert.equal(publication.publicationAttempted, true);
    assert.equal(publication.publicationSucceeded, true);
    assert.equal(publication.publicationActionPerformed, true);
    assert.equal(publication.publicationAction, "created");
    assert.equal(publication.publicationIdempotent, false);

    const writtenDb = JSON.parse(await readFile(f.catalogPath, "utf8"));
    assert.equal(writtenDb.records.length, f.initialCount + 1);
    const created = writtenDb.records.find(item => item.id === s.record.id);
    assert.deepEqual(created, s.record);
    assert.equal(auditDatabase(writtenDb).counts.error, 0);

    const integrity = await f.runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.audit.entries, 2);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 0);

    const auditEntries = await f.readAuditEntries();
    assert.deepEqual(auditEntries.map(e => e.event), ["decision", "published"]);
    assert.equal(auditEntries[1].publicationReference, s.record.id);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("records publisher failure accurately without claiming publication succeeded when catalog lock is held", async () => {
  const f = await createIntegrationFixture();
  try {
    await writeFile(f.lockPath, "held", "utf8");
    const beforeBytes = await readFile(f.catalogPath, "utf8");
    const s = buildScenario();
    const { publication } = await runAutonomousPublication({
      ...s,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });

    assert.equal(publication.decision, "PUBLICATION_FAILED");
    assert.equal(publication.publicationAttempted, true);
    assert.equal(publication.publicationSucceeded, false);
    assert.equal(publication.publicationActionPerformed, false);
    assert.match(publication.publicationError, /PUBLICATION_LOCKED/);
    assert.equal(await readFile(f.catalogPath, "utf8"), beforeBytes);

    const integrity = await f.runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 1);

    const auditEntries = await f.readAuditEntries();
    assert.deepEqual(auditEntries.map(e => e.event), ["decision", "publication_failed"]);
    assert.equal(auditEntries[1].publicationSucceeded, false);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("blocks write and quarantines candidate when evidence is incomplete", async () => {
  const f = await createIntegrationFixture();
  try {
    const beforeBytes = await readFile(f.catalogPath, "utf8");
    const s = buildScenario();
    s.sourceVerificationReport.claims[0].outcome = "pending";
    const { publication } = await runAutonomousPublication({
      ...s,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });

    assert.equal(publication.decision, "QUARANTINED");
    assert.equal(publication.publicationAttempted, false);
    assert.equal(publication.publicationSucceeded, false);
    assert.equal(publication.publicationActionPerformed, false);
    assert.equal(await readFile(f.catalogPath, "utf8"), beforeBytes);

    const integrity = await f.runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.audit.entries, 1);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 1);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("blocks write when media rights are unapproved or restricted", async () => {
  const f = await createIntegrationFixture();
  try {
    const beforeBytes = await readFile(f.catalogPath, "utf8");
    const s = buildScenario();
    s.mediaOperationDecisions = [];
    const { publication } = await runAutonomousPublication({
      ...s,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });

    assert.equal(publication.decision, "BLOCKED");
    assert.equal(publication.publicationAttempted, false);
    assert.equal(publication.publicationSucceeded, false);
    assert.equal(publication.publicationActionPerformed, false);
    assert.equal(await readFile(f.catalogPath, "utf8"), beforeBytes);

    const integrity = await f.runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.audit.entries, 1);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 1);
    const quarantineEntries = await f.readQuarantineEntries();
    assert.equal(quarantineEntries[0].decision, "BLOCKED");
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("blocks write and quarantines without inventing fields when canonical record is missing or invalid", async () => {
  const f = await createIntegrationFixture();
  try {
    const beforeBytes = await readFile(f.catalogPath, "utf8");
    const s = buildScenario();
    const incomplete = await runAutonomousPublication({
      candidate: s.candidate,
      sourceVerificationReport: s.sourceVerificationReport,
      matchingReport: s.matchingReport,
      mediaOperationDecisions: s.mediaOperationDecisions,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });

    assert.equal(incomplete.publication.decision, "QUARANTINED");
    assert.equal(incomplete.publication.publicationAttempted, false);
    assert.equal(incomplete.publication.publicationSucceeded, false);
    assert.equal(incomplete.publication.publicationActionPerformed, false);
    assert.deepEqual(incomplete.publication.missingFields, ["manufacturer", "model", "category", "specifications"]);
    assert.equal(await readFile(f.catalogPath, "utf8"), beforeBytes);

    const quarantineEntries = await f.readQuarantineEntries();
    assert.equal(quarantineEntries.length, 1);
    assert.deepEqual(quarantineEntries[0].reasonCodes, ["CANONICAL_RECORD_INCOMPLETE"]);

    // Also reject invalid canonical provenance (applicableModelId mismatch)
    const invalidScenario = buildScenario({ id: "parol6-invalid-prov" });
    invalidScenario.record.specifications[0].provenance.applicableModelId = "spot";
    const invalidRes = await runAutonomousPublication({
      ...invalidScenario,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });
    assert.equal(invalidRes.publication.publicationSucceeded, false);
    assert.equal(invalidRes.publication.publicationActionPerformed, false);
    assert.equal(await readFile(f.catalogPath, "utf8"), beforeBytes);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("blocks write when catalog changes after SHA-256 readiness calculation", async () => {
  const f = await createIntegrationFixture();
  try {
    const expectedCatalogSha256 = f.initialSha256;
    const db = JSON.parse(await readFile(f.catalogPath, "utf8"));
    db.records.push({
      id: "concurrent-entry",
      manufacturer: "Boston Dynamics",
      manufacturerId: "boston-dynamics",
      model: "Concurrent",
      family: "Spot",
      familyId: "boston-dynamics-spot",
      category: "quadruped",
      specifications: [],
      media: [],
    });
    const mutatedContent = JSON.stringify(db, null, 2) + "\n";
    await writeFile(f.catalogPath, mutatedContent, "utf8");

    const s = buildScenario();
    const { publication } = await runAutonomousPublication({
      ...s,
      expectedCatalogSha256,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });

    assert.equal(publication.decision, "PUBLICATION_FAILED");
    assert.equal(publication.publicationSucceeded, false);
    assert.equal(publication.publicationActionPerformed, false);
    assert.match(publication.publicationError, /CATALOG_CHANGED_SINCE_READINESS/);
    assert.equal(await readFile(f.catalogPath, "utf8"), mutatedContent);

    const integrity = await f.runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 1);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("repeated identical publication request is idempotent across catalog and audit logs", async () => {
  const f = await createIntegrationFixture();
  try {
    const s = buildScenario();
    const first = await runAutonomousPublication({
      ...s,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });
    assert.equal(first.publication.publicationSucceeded, true);
    assert.equal(first.publication.publicationAction, "created");

    const afterFirstBytes = await readFile(f.catalogPath, "utf8");
    const second = await runAutonomousPublication({
      ...s,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });
    assert.equal(second.publication.decision, "AUTO_PUBLISH");
    assert.equal(second.publication.publicationSucceeded, true);
    assert.equal(second.publication.publicationActionPerformed, true);
    assert.equal(second.publication.publicationIdempotent, true);
    assert.equal(second.publication.publicationAction, "already_present");
    assert.equal(await readFile(f.catalogPath, "utf8"), afterFirstBytes);

    const db = JSON.parse(await readFile(f.catalogPath, "utf8"));
    assert.equal(db.records.filter(r => r.id === s.record.id).length, 1);

    const integrity = await f.runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.audit.entries, 2);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 0);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});

test("quarantines a pre-cleared media item not bound to the approved candidate asset", async () => {
  const f = await createIntegrationFixture();
  try {
    const beforeBytes = await readFile(f.catalogPath, "utf8");
    const s = buildScenario();
    s.record.media[0].assetId = "unrelated-asset";
    s.record.media[0].documentId = "unrelated-document";
    s.record.media[0].sha256 = "d".repeat(64);
    const { publication } = await runAutonomousPublication({ ...s, qualityGates, ...f.runtime, now: fixedNow });
    assert.equal(publication.decision, "QUARANTINED");
    assert.equal(publication.publicationAttempted, false);
    assert.equal(publication.publicationSucceeded, false);
    assert.match(publication.publicationError, /exact, approved asset/);
    assert.equal(await readFile(f.catalogPath, "utf8"), beforeBytes);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});

test("refuses atomic publication when readiness-time catalog snapshot is missing", async () => {
  const f = await createIntegrationFixture();
  try {
    const s = buildScenario();
    const publisher = createAtomicCatalogPublisherAdapter({ catalogPath: f.catalogPath, lockPath: f.lockPath, publicRoot: f.publicRoot, validateCatalog: validateCanonicalCatalog });
    const readiness = { decision: "publish", publishEligible: true, pageId: s.candidate.id, decisionId: "a".repeat(32),
      gates: ["content", "facts", "provenance", "publication_rights", "media_rights", "seo", "internal_links", "external_sources", "security", "duplicates", "freshness"].map(name => ({ name, status: "passed" })) };
    const result = await publisher({ readiness, record: s.record, candidate: s.candidate, sourceVerificationReport: s.sourceVerificationReport, mediaOperationDecisions: s.mediaOperationDecisions });
    assert.equal(result.success, false);
    assert.equal(result.publicationAttempted, false);
    assert.deepEqual(result.reasonCodes, ["CATALOG_READINESS_SNAPSHOT_MISSING"]);
  } finally { await rm(f.dir, { recursive: true, force: true }); }
});
test("conflicting existing record ID never overwrites existing catalog entry", async () => {
  const f = await createIntegrationFixture();
  try {
    const beforeBytes = await readFile(f.catalogPath, "utf8");
    const beforeSpot = JSON.parse(beforeBytes).records.find(r => r.id === "spot");
    const s = buildScenario({ id: "spot" });
    s.record.model = "Conflicting Spot Override";

    const { publication } = await runAutonomousPublication({
      ...s,
      qualityGates,
      ...f.runtime,
      now: fixedNow,
    });

    assert.equal(publication.decision, "PUBLICATION_FAILED");
    assert.equal(publication.publicationSucceeded, false);
    assert.equal(publication.publicationActionPerformed, false);
    assert.match(publication.publicationError, /IDEMPOTENCY_CONFLICT/);
    assert.equal(await readFile(f.catalogPath, "utf8"), beforeBytes);

    const afterSpot = JSON.parse(await readFile(f.catalogPath, "utf8")).records.find(r => r.id === "spot");
    assert.deepEqual(afterSpot, beforeSpot);

    const integrity = await f.runtime.verify();
    assert.equal(integrity.audit.valid, true);
    assert.equal(integrity.quarantine.valid, true);
    assert.equal(integrity.quarantine.entries, 1);
    const auditEntries = await f.readAuditEntries();
    assert.deepEqual(auditEntries.map(e => e.event), ["decision", "publication_failed"]);
  } finally {
    await rm(f.dir, { recursive: true, force: true });
  }
});
