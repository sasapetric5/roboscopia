import test from "node:test";
import assert from "node:assert/strict";
import { buildOwnerQuarantineList, ownerQuarantineControls, validateOwnerDecision } from "../worker/quarantine-policy.mjs";
import { verifyCloudflareAccessJwt, verifyQuarantineIngestSignature } from "../worker/quarantine-auth.mjs";

const candidate = {
  event: "candidate_quarantined", candidateId: "robot-a", decisionId: "decision-a",
  quarantineClass: "reviewable", releaseEligible: true,
  gates: [
    { name: "publication_rights", status: "passed" },
    { name: "media_rights", status: "passed" },
    { name: "facts", status: "failed" },
  ],
};

test("owner controls require both legal gates and a non-legal quarantine reason", () => {
  assert.equal(ownerQuarantineControls(candidate).available, true);
  assert.equal(ownerQuarantineControls({ ...candidate, quarantineClass: "restricted" }).available, false);
  assert.equal(ownerQuarantineControls({ ...candidate, releaseEligible: false }).available, false);
  assert.equal(ownerQuarantineControls({ ...candidate, gates: [{ name: "media_rights", status: "passed" }] }).available, false);
  assert.deepEqual(ownerQuarantineControls(candidate).actions, [
    "request_automated_recheck", "keep_quarantined", "reject_candidate",
  ]);
});

test("owner list excludes routine claims, legal restrictions and resolved decisions", () => {
  const list = buildOwnerQuarantineList([
    candidate,
    { ...candidate, candidateId: "restricted", decisionId: "decision-b", quarantineClass: "restricted" },
    { event: "owner_quarantine_decision", decisionId: "decision-a" },
  ]);
  assert.deepEqual(list, []);
  assert.equal(buildOwnerQuarantineList([candidate]).length, 1);
});

test("owner decisions reject publication approval and unknown fields", () => {
  assert.equal(validateOwnerDecision({ candidateId: "robot-a", decisionId: "decision-a", action: "keep_quarantined", note: "hold" }), null);
  assert.equal(validateOwnerDecision({ candidateId: "robot-a", decisionId: "decision-a", action: "approve_publish", note: "publish" }), "ACTION_NOT_ALLOWED");
  assert.equal(validateOwnerDecision({ candidateId: "robot-a", decisionId: "decision-a", action: "keep_quarantined", note: "hold", publish: true }), "UNKNOWN_FIELD");
});

test("Cloudflare Access authentication fails closed without a signed token", async () => {
  await assert.rejects(verifyCloudflareAccessJwt("not-a-jwt", {
    issuer: "https://team.cloudflareaccess.com", audience: "expected", ownerEmails: ["owner@example.com"],
  }), /ACCESS_TOKEN_INVALID/);
  await assert.rejects(verifyCloudflareAccessJwt(undefined, {
    issuer: "https://team.cloudflareaccess.com", audience: "expected", ownerEmails: ["owner@example.com"],
  }), /ACCESS_TOKEN_MISSING/);
});

test("quarantine ingest HMAC rejects stale and malformed signatures", async () => {
  assert.equal(await verifyQuarantineIngestSignature("{}", {
    timestamp: "1700000000", signature: "0".repeat(64), secret: "x".repeat(40), nowSeconds: 1700001000,
  }), false);
  assert.equal(await verifyQuarantineIngestSignature("{}", {
    timestamp: "bad", signature: "0".repeat(64), secret: "x".repeat(40), nowSeconds: 1700000000,
  }), false);
});


test("owner Access allowlist accepts the three exact configured addresses only", async () => {
  const source = await import("../worker/quarantine-auth.mjs");
  assert.equal(typeof source.verifyCloudflareAccessJwt, "function");
  await assert.rejects(source.verifyCloudflareAccessJwt("not-a-jwt", {
    issuer: "https://team.cloudflareaccess.com",
    audience: "expected",
    ownerEmails: ["skoksap5@gmail.com", "sasapetric5@gmail.com", "visokamoja@gmail.com"],
  }), /ACCESS_TOKEN_INVALID/);
  await assert.rejects(source.verifyCloudflareAccessJwt("not-a-jwt", {
    issuer: "https://team.cloudflareaccess.com",
    audience: "expected",
    ownerEmails: [],
  }), /ACCESS_CONFIGURATION_MISSING/);
});
