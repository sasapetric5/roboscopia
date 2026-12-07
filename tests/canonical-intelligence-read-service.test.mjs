import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createCanonicalIntelligenceReadService } from "../adapters/canonical-intelligence-read-service.mjs";
import { createComparisonCompatibilityAgent } from "../agents/comparison-compatibility-agent.mjs";

const robots = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
const cnc = JSON.parse(await readFile(new URL("../data/cnc.json", import.meta.url), "utf8"));
const clone = value => structuredClone(value);

test("Intelligence adapter reads both canonical catalogs without filesystem assumptions or mutation", () => {
  const robotInput = clone(robots), cncInput = clone(cnc);
  const before = [JSON.stringify(robotInput), JSON.stringify(cncInput)];
  const service = createCanonicalIntelligenceReadService({ robotDatabase: robotInput, cncDatabase: cncInput });
  assert.equal(service.ok, true);
  assert.equal(service.summary.robotModels, robots.records.length);
  assert.equal(service.summary.cncModels, cnc.records.length);
  assert.equal(service.getModel("spot").domain, "robot");
  assert.equal(service.getModel("haas-vf-2ss").domain, "cnc");
  assert.equal(JSON.stringify(robotInput), before[0]);
  assert.equal(JSON.stringify(cncInput), before[1]);
});

test("missing or empty canonical domains fail closed rather than becoming empty catalog results", () => {
  assert.equal(createCanonicalIntelligenceReadService({ robotDatabase: robots }).code, "CNC_CATALOG_UNAVAILABLE");
  assert.equal(createCanonicalIntelligenceReadService({ robotDatabase: robots, cncDatabase: { records: [] } }).code, "CNC_CATALOG_EMPTY");
  assert.equal(createCanonicalIntelligenceReadService({ robotDatabase: { records: [] }, cncDatabase: cnc }).code, "ROBOT_CATALOG_EMPTY");
});

test("duplicate IDs inside either domain and collisions across domains are blocked", () => {
  const duplicateRobot = clone(robots);
  duplicateRobot.records.push(clone(duplicateRobot.records[0]));
  assert.equal(createCanonicalIntelligenceReadService({ robotDatabase: duplicateRobot, cncDatabase: cnc }).code, "DUPLICATE_ROBOT_MODEL_ID");
  const collisionCnc = clone(cnc);
  collisionCnc.records[0].id = robots.records[0].id;
  assert.equal(createCanonicalIntelligenceReadService({ robotDatabase: robots, cncDatabase: collisionCnc }).code, "CROSS_DOMAIN_MODEL_ID_COLLISION");
});

test("claims preserve units, qualifiers, source IDs and unverified state", () => {
  const service = createCanonicalIntelligenceReadService({ robotDatabase: robots, cncDatabase: cnc });
  const claims = service.getClaims("haas-vf-2ss");
  assert.ok(claims.length > 0);
  assert.equal(claims[0].unit, "mm");
  assert.equal(claims[0].sourceId, "src-0021");
  assert.equal(claims[0].verificationStatus, "source_linked_unverified");
  assert.equal(claims[0].humanReview, null);
});

test("missing model and malformed or duplicate specifications fail closed", () => {
  const service = createCanonicalIntelligenceReadService({ robotDatabase: robots, cncDatabase: cnc });
  assert.equal(service.getModel("not-a-model"), null);
  assert.equal(service.inspectModel("not-a-model").code, "MODEL_NOT_REGISTERED");
  const changed = clone(robots);
  changed.records[0].specifications.push(clone(changed.records[0].specifications[0]));
  const malformed = createCanonicalIntelligenceReadService({ robotDatabase: changed, cncDatabase: cnc });
  assert.equal(malformed.ok, true);
  assert.equal(malformed.inspectModel(changed.records[0].id).code, "DUPLICATE_SPECIFICATION_CLAIM");
});

test("existing comparison agent can consume the canonical adapter without a duplicate catalog", async () => {
  const service = createCanonicalIntelligenceReadService({ robotDatabase: robots, cncDatabase: cnc });
  const agent = createComparisonCompatibilityAgent({ getModel: service.getModel, getClaims: service.getClaims });
  const result = await agent.run({ modelIds: ["spot", "go2"] });
  assert.equal(result.ok, true);
  assert.equal(result.policy.catalogMutation, false);
  assert.equal(result.policy.ranking, false);
  assert.equal(result.reviewRequired, true);
});
