import test from "node:test";
import assert from "node:assert/strict";
import {
  appendEvidenceMatchingDecision,
  createEvidenceMatchingDecision,
} from "../scripts/record-evidence-matching-decision.mjs";

const sha = "e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";
const match = {
  matchId: "match-parol6-payload",
  claimId: "claim-parol6-payload",
  candidateId: "candidate-parol6-payload",
  status: "value_match_unverified",
  catalog: { modelId: "parol6" },
  evidence: {
    modelId: "parol6",
    documentId: "source-robotics-parol6-manual-release1-2026-a",
    documentSha256: sha,
    sourceId: "src-0020",
  },
};
const report = { matches: [match] };
const input = {
  matchId: match.matchId,
  outcome: "supported",
  evidenceLocator: "PDF p.53, Section 3 Technical data > Specifications, Payload row",
  note: "Reviewed the cited page and confirmed the candidate wording and applicable model.",
  reviewer: "human-reviewer",
};

test("binds a reviewer decision to exact match, model, document and hash", () => {
  const decision = createEvidenceMatchingDecision(input, report, {
    decidedAt: "2026-12-08T15:00:00.000Z",
  });
  assert.equal(decision.matchId, match.matchId);
  assert.equal(decision.claimId, match.claimId);
  assert.equal(decision.candidateId, match.candidateId);
  assert.equal(decision.documentId, match.evidence.documentId);
  assert.equal(decision.documentSha256, sha);
  assert.equal(decision.outcome, "supported");
  assert.equal(decision.catalogMutation, false);
  assert.equal(decision.publicationApproval, false);
});

test("rejects unknown match IDs and cross-model or cross-document matches", () => {
  assert.throws(() => createEvidenceMatchingDecision({ ...input, matchId: "unknown" }, report), /exactly one result/);
  assert.throws(() => createEvidenceMatchingDecision(input, {
    matches: [{ ...match, catalog: { modelId: "another-model" } }],
  }), /outside the exact PAROL6/);
  assert.throws(() => createEvidenceMatchingDecision(input, {
    matches: [{ ...match, evidence: { ...match.evidence, documentId: "other-document" } }],
  }), /outside the exact PAROL6/);
});

test("rejects unsupported outcomes, missing locator, note or reviewer", () => {
  assert.throws(() => createEvidenceMatchingDecision({ ...input, outcome: "approved" }, report), /Outcome must be/);
  assert.throws(() => createEvidenceMatchingDecision({ ...input, evidenceLocator: " " }, report), /precise evidenceLocator/);
  assert.throws(() => createEvidenceMatchingDecision({ ...input, note: "" }, report), /non-empty reviewer note/);
  assert.throws(() => createEvidenceMatchingDecision({ ...input, reviewer: "" }, report), /Reviewer identity/);
});

test("appends hash-chained events and preserves previous event bytes", () => {
  const decision1 = createEvidenceMatchingDecision(input, report, { decidedAt: "2026-12-08T15:00:00.000Z" });
  const first = appendEvidenceMatchingDecision({ events: [] }, decision1);
  const firstEvent = JSON.stringify(first.events[0]);
  const decision2 = createEvidenceMatchingDecision({ ...input, outcome: "partially_supported" }, report, {
    decidedAt: "2026-12-08T15:05:00.000Z",
  });
  const second = appendEvidenceMatchingDecision(first, decision2);
  assert.equal(second.eventCount, 2);
  assert.equal(second.events[0].sequence, 1);
  assert.equal(second.events[1].sequence, 2);
  assert.equal(second.events[1].previousHash, first.events[0].eventHash);
  assert.equal(JSON.stringify(second.events[0]), firstEvent);
  assert.equal(second.policy.appendOnly, true);
  assert.equal(second.policy.hashChained, true);
  assert.equal(second.policy.catalogMutation, false);
  assert.equal(second.policy.publicationApproval, false);
});

test("rejects a tampered prior event hash chain", () => {
  const decision = createEvidenceMatchingDecision(input, report);
  const first = appendEvidenceMatchingDecision({ events: [] }, decision);
  const tampered = structuredClone(first);
  tampered.events[0].decision.note = "tampered";
  assert.throws(() => appendEvidenceMatchingDecision(tampered, decision), /hash chain is invalid/);
});

test("refuses duplicate decisions and inconsistent store metadata", () => {
  const decision = createEvidenceMatchingDecision(input, report, { decidedAt: "2026-12-08T15:00:00.000Z" });
  const first = appendEvidenceMatchingDecision({ events: [] }, decision);
  assert.throws(() => appendEvidenceMatchingDecision(first, decision), /Identical matching review decision already exists/);
  assert.throws(() => appendEvidenceMatchingDecision({ ...first, headHash: "wrong" }, {
    ...decision, outcome: "partially_supported", note: "New review finding.",
  }), /head hash/);
  assert.throws(() => appendEvidenceMatchingDecision({ ...first, eventCount: 0 }, {
    ...decision, outcome: "partially_supported", note: "New review finding.",
  }), /event count/);
});
