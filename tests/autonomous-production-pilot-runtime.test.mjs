import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPublicationAuditStore } from "../scripts/publication-audit-store.mjs";
import { evaluateAutonomousProductionPilot } from "../scripts/autonomous-production-pilot.mjs";
import {
  inspectAutonomousProductionPilotRun,
  runAutonomousProductionPilotWithAudit
} from "../scripts/autonomous-production-pilot-runtime.mjs";

const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value) ?? "null";
};
const decisionId = (runId, candidateId) =>
  "pilot-" + createHash("sha256").update(runId + ":" + candidateId).digest("hex").slice(0, 48);
const candidates = () => [
  { id: "candidate-001", discoveryProvider: "test-provider", canonicalUrl: "https://example.org/a.pdf" },
  { id: "candidate-002", discoveryProvider: "test-provider", canonicalUrl: "https://example.org/b.pdf" }
];

test("resumes a partially audited run idempotently and completes the remaining candidate events", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-pilot-runtime-"));
  try {
    const auditPath = path.join(dir, "private", "pilot.jsonl");
    const publicRoot = path.join(dir, "public");
    const input = candidates();
    const generatedAt = "2026-12-12T10:00:00.000Z";
    const policyVersion = "1.0.0";
    const report = evaluateAutonomousProductionPilot({
      candidates: input, expectedCount: 2, generatedAt, policyVersion
    });
    const inputSha256 = createHash("sha256").update(canonical(input)).digest("hex");
    const record = createPublicationAuditStore({ filePath: auditPath });

    await record({
      schemaVersion: "1.0.0", candidateId: report.runId,
      decisionId: report.runId + "-started", runId: report.runId,
      manifestSha256: report.manifest.sha256, inputSha256,
      candidateCount: report.summary.received, policyVersion,
      decision: "DRY_RUN_STARTED", event: "pilot_run_started", generatedAt
    });
    const first = report.candidates[0];
    await record({
      schemaVersion: "1.0.0", candidateId: first.candidateId,
      decisionId: decisionId(report.runId, first.candidateId), runId: report.runId,
      originalCandidateId: first.candidateId, manifestSha256: report.manifest.sha256,
      candidateStatus: first.status, reasonCodes: first.reasonCodes ?? [],
      readinessDecision: first.readiness?.decision ?? null,
      readinessReasonCodes: first.readiness?.reasonCodes ?? [],
      publicationActionPerformed: false, decision: "DRY_RUN_EVALUATED",
      event: "pilot_candidate_evaluated", generatedAt
    });

    const resumed = await runAutonomousProductionPilotWithAudit({
      candidates: input, expectedCount: 2, generatedAt: "2026-12-12T11:00:00.000Z",
      policyVersion, auditPath, publicRoot
    });
    assert.equal(resumed.status, "completed");
    assert.ok(resumed.audit.idempotent >= 2);
    assert.equal(resumed.report.generatedAt, generatedAt);
    const snapshot = await inspectAutonomousProductionPilotRun({ auditPath, publicRoot, runId: report.runId });
    assert.equal(snapshot.completed, true);
    assert.equal(snapshot.resumable, false);
    assert.equal(snapshot.evaluatedCount, 2);
    assert.deepEqual(snapshot.evaluatedCandidates, ["candidate-001", "candidate-002"]);

    const replay = await runAutonomousProductionPilotWithAudit({
      candidates: input, expectedCount: 2, generatedAt, policyVersion, auditPath, publicRoot
    });
    assert.equal(replay.status, "already_completed");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("refuses to resume when the candidate payload or policy changes under the same manifest", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-pilot-runtime-"));
  try {
    const auditPath = path.join(dir, "private", "pilot.jsonl");
    const input = candidates();
    const first = await runAutonomousProductionPilotWithAudit({
      candidates: input, expectedCount: 2,
      generatedAt: "2026-12-12T10:00:00.000Z", policyVersion: "1.0.0", auditPath,
      publicRoot: path.join(dir, "public")
    });
    assert.equal(first.status, "completed");
    const changed = candidates();
    changed[0].title = "Changed input with same discovery identity";
    await assert.rejects(runAutonomousProductionPilotWithAudit({
      candidates: changed, expectedCount: 2,
      generatedAt: "2026-12-12T10:00:00.000Z", policyVersion: "1.0.0", auditPath,
      publicRoot: path.join(dir, "public")
    }), /PILOT_RUN_INPUT_CONFLICT/);
    await assert.rejects(runAutonomousProductionPilotWithAudit({
      candidates: input, expectedCount: 2,
      generatedAt: "2026-12-12T10:00:00.000Z", policyVersion: "2.0.0", auditPath,
      publicRoot: path.join(dir, "public")
    }), /PILOT_RUN_POLICY_CONFLICT/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("keeps the Pilot 100 audit lifecycle explicitly dry-run only", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-pilot-runtime-"));
  try {
    const result = await runAutonomousProductionPilotWithAudit({
      candidates: candidates(), expectedCount: 2,
      generatedAt: "2026-12-12T10:00:00.000Z", auditPath: path.join(dir, "private", "pilot.jsonl"),
      publicRoot: path.join(dir, "public")
    });
    assert.equal(result.status, "completed");
    assert.equal(result.report.mode, "dry_run");
    assert.equal(result.report.policy.publicationAllowed, false);
    assert.equal(result.report.policy.catalogMutationAllowed, false);
    assert.ok(result.report.candidates.every(item => item.publicationActionPerformed === false));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rejects audit logs inside the public Pages root", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-pilot-runtime-"));
  try {
    const publicRoot = path.join(dir, "public");
    await assert.rejects(runAutonomousProductionPilotWithAudit({
      candidates: candidates(), expectedCount: 2,
      generatedAt: "2026-12-12T10:00:00.000Z",
      auditPath: path.join(publicRoot, "pilot.jsonl"), publicRoot
    }), /PILOT_AUDIT_MUST_BE_OUTSIDE_PUBLIC_ROOT/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rejects an existing audit-file symlink that resolves into the public root", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-pilot-runtime-"));
  try {
    const publicRoot = path.join(dir, "public");
    const privateDir = path.join(dir, "private");
    await mkdir(publicRoot, { recursive: true });
    await mkdir(privateDir, { recursive: true });
    const publicFile = path.join(publicRoot, "leak.jsonl");
    const auditPath = path.join(privateDir, "audit.jsonl");
    await writeFile(publicFile, "", "utf8");
    await symlink(publicFile, auditPath, "file");
    await assert.rejects(runAutonomousProductionPilotWithAudit({
      candidates: candidates(), expectedCount: 2,
      generatedAt: "2026-12-12T10:00:00.000Z", auditPath, publicRoot
    }), /PILOT_AUDIT_FILE_SYMLINK_VIOLATION/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("recovery inspection also rejects audit logs under the public Pages root", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "roboscopia-pilot-runtime-"));
  try {
    const publicRoot = path.join(dir, "public");
    const auditPath = path.join(publicRoot, "pilot.jsonl");
    await assert.rejects(inspectAutonomousProductionPilotRun({
      auditPath, publicRoot, runId: "pilot-run-001"
    }), /PILOT_AUDIT_MUST_BE_OUTSIDE_PUBLIC_ROOT/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
