import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePublicationReadiness,
  REQUIRED_PUBLICATION_GATES,
  HARD_PUBLICATION_GATES
} from "../scripts/publication-readiness-engine.mjs";

const passingGates = Object.fromEntries(REQUIRED_PUBLICATION_GATES.map(name => [name, { status: "passed" }]));

test("publishes when all hard gates pass", () => {
  const result = evaluatePublicationReadiness({ pageId: "spot", gates: passingGates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "publish");
  assert.equal(result.publishEligible, true);
  assert.equal(result.counts.hardRequired, HARD_PUBLICATION_GATES.length);
  assert.equal(result.publicationActionPerformed, false);
});

test("missing hard gates require verification and never publish", () => {
  const gates = { ...passingGates };
  delete gates.media_rights;
  const result = evaluatePublicationReadiness({ pageId: "spot", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "needs_verification");
  assert.equal(result.publishEligible, false);
  assert.ok(result.reasonCodes.includes("MEDIA_RIGHTS_GATE_REPORT_MISSING"));
});

test("SEO and link improvements are advisory and do not block a sound page", () => {
  const gates = {
    ...passingGates,
    seo: { status: "needs_verification", reasonCodes: ["MISSING_META_DESCRIPTION"] },
    internal_links: { status: "failed", reasonCodes: ["BROKEN_INTERNAL_LINK"] },
    freshness: { status: "needs_verification", reasonCodes: ["RECHECK_RECOMMENDED"] }
  };
  const result = evaluatePublicationReadiness({ pageId: "spot", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "publish");
  assert.equal(result.publishEligible, true);
  assert.equal(result.counts.advisoryFindings, 3);
  assert.equal(result.publicationWarnings.length, 3);
});

test("a partial profile can publish when every displayed claim is verified and sourced", () => {
  const gates = {
    ...passingGates,
    content: { status: "passed", reasonCodes: ["MINIMUM_PROFILE_CONTENT_PRESENT"] },
    facts: { status: "passed", reasonCodes: ["DISPLAYED_CLAIMS_VERIFIED_ONLY"] },
    provenance: { status: "passed", reasonCodes: ["DISPLAYED_CLAIMS_HAVE_LOCATORS"] },
    seo: { status: "needs_verification", reasonCodes: ["OPTIONAL_FIELDS_NOT_YET_COMPLETE"] }
  };
  const result = evaluatePublicationReadiness({ pageId: "partial-robot-profile", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "publish");
  assert.equal(result.publishEligible, true);
  assert.equal(result.publicationWarnings[0].gate, "seo");
});

test("a hard media-rights failure quarantines even when every other gate passes", () => {
  const gates = { ...passingGates, media_rights: { status: "failed", reasonCodes: ["RIGHTS_NOT_CONFIRMED"] } };
  const result = evaluatePublicationReadiness({ pageId: "spot", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "quarantine");
  assert.equal(result.publishEligible, false);
  assert.ok(result.reasonCodes.includes("MEDIA_RIGHTS_RIGHTS_NOT_CONFIRMED"));
});

test("media rights may be not applicable when no media is attached", () => {
  const gates = { ...passingGates, media_rights: { status: "not_applicable", reasonCodes: ["NO_MEDIA_ATTACHED"] } };
  const result = evaluatePublicationReadiness({ pageId: "text-only-profile", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "publish");
  assert.equal(result.counts.notApplicable, 1);
});

test("not_applicable cannot bypass factual verification", () => {
  const gates = { ...passingGates, facts: { status: "not_applicable", reasonCodes: ["NO_FACTS"] } };
  const result = evaluatePublicationReadiness({ pageId: "spot", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "quarantine");
  assert.ok(result.reasonCodes.includes("FACTS_NOT_APPLICABLE_SCOPE_INVALID"));
});

test("media not_applicable requires explicit no-media evidence", () => {
  const gates = { ...passingGates, media_rights: { status: "not_applicable", reasonCodes: ["RIGHTS_UNKNOWN"] } };
  const result = evaluatePublicationReadiness({ pageId: "text-only-profile", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "quarantine");
  assert.ok(result.reasonCodes.includes("MEDIA_RIGHTS_NOT_APPLICABLE_SCOPE_INVALID"));
});

test("unresolved facts or provenance still block publication", () => {
  const gates = {
    ...passingGates,
    facts: { status: "needs_verification", reasonCodes: ["DISPLAYED_CLAIM_UNVERIFIED"] }
  };
  const result = evaluatePublicationReadiness({ pageId: "spot", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "needs_verification");
  assert.equal(result.publishEligible, false);
});

test("a malformed gate status fails closed into quarantine", () => {
  const gates = { ...passingGates, facts: { status: "maybe" } };
  const result = evaluatePublicationReadiness({ pageId: "spot", gates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(result.decision, "quarantine");
  assert.ok(result.reasonCodes.includes("FACTS_GATE_STATUS_INVALID"));
});

test("decision fingerprint is stable for identical inputs", () => {
  const first = evaluatePublicationReadiness({ pageId: "spot", gates: passingGates, now: "2026-11-23T08:00:00.000Z" });
  const second = evaluatePublicationReadiness({ pageId: "spot", gates: passingGates, now: "2026-11-23T08:00:00.000Z" });
  assert.equal(first.decisionId, second.decisionId);
});

test("rejects invalid page identifiers and timestamps", () => {
  assert.throws(() => evaluatePublicationReadiness({ pageId: "../spot", gates: passingGates }), /pageId/);
  assert.throws(() => evaluatePublicationReadiness({ pageId: "spot", gates: passingGates, now: "not-a-date" }), /timestamp/);
});
