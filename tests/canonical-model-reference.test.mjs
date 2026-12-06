import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolveCanonicalModelReference } from "../adapters/canonical-model-reference.mjs";

const robots = JSON.parse(await readFile(new URL("../data/robots.json", import.meta.url), "utf8"));
const cnc = JSON.parse(await readFile(new URL("../data/cnc.json", import.meta.url), "utf8"));
const clone = value => structuredClone(value);

test("resolves an existing canonical robot without mutating its catalog", () => {
  const input = clone(robots);
  const before = JSON.stringify(input);
  const result = resolveCanonicalModelReference({
    robotDatabase: input,
    cncDatabase: cnc,
    modelRef: { domain: "robot", modelId: "spot" }
  });
  assert.equal(result.status, "resolved");
  assert.equal(result.canonicalPath, "data/robots.json");
  assert.equal(result.model.id, "spot");
  assert.equal(result.readOnly, true);
  assert.equal(JSON.stringify(input), before);
});

test("resolves an existing canonical CNC model from data/cnc.json", () => {
  const result = resolveCanonicalModelReference({
    robotDatabase: robots,
    cncDatabase: cnc,
    modelRef: { domain: "cnc", modelId: "haas-vf-2ss" }
  });
  assert.equal(result.status, "resolved");
  assert.equal(result.canonicalPath, "data/cnc.json");
  assert.equal(result.model.id, "haas-vf-2ss");
});

test("blocks unknown robot and CNC IDs without demo fallback", () => {
  for (const modelRef of [
    { domain: "robot", modelId: "primer-a1" },
    { domain: "cnc", modelId: "primer-cnc-demo" }
  ]) {
    const result = resolveCanonicalModelReference({ robotDatabase: robots, cncDatabase: cnc, modelRef });
    assert.equal(result.status, "blocked");
    assert.equal(result.code, "UNKNOWN_CANONICAL_MODEL");
    assert.equal(result.model, null);
  }
});

test("blocks unavailable canonical domains instead of treating them as empty success", () => {
  const result = resolveCanonicalModelReference({
    robotDatabase: robots,
    cncDatabase: null,
    modelRef: { domain: "cnc", modelId: "haas-vf-2ss" }
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "CANONICAL_DOMAIN_UNAVAILABLE");
});

test("blocks malformed references and unsupported domains", () => {
  for (const modelRef of [null, {}, { domain: "components", modelId: "x" }, { domain: "robot", modelId: " " }]) {
    const result = resolveCanonicalModelReference({ robotDatabase: robots, cncDatabase: cnc, modelRef });
    assert.equal(result.status, "blocked");
    assert.equal(result.code, "INVALID_MODEL_REFERENCE");
  }
});

test("blocks duplicate canonical model IDs rather than choosing an arbitrary record", () => {
  const duplicate = clone(robots);
  duplicate.records.push(clone(duplicate.records[0]));
  const result = resolveCanonicalModelReference({
    robotDatabase: duplicate,
    cncDatabase: cnc,
    modelRef: { domain: "robot", modelId: "spot" }
  });
  assert.equal(result.status, "blocked");
  assert.equal(result.code, "DUPLICATE_CANONICAL_MODEL_ID");
});

test("does not mutate either canonical catalog", () => {
  const robotInput = clone(robots);
  const cncInput = clone(cnc);
  const before = [JSON.stringify(robotInput), JSON.stringify(cncInput)];
  resolveCanonicalModelReference({ robotDatabase: robotInput, cncDatabase: cncInput, modelRef: { domain: "cnc", modelId: "mazak-cv5-500" } });
  assert.deepEqual([JSON.stringify(robotInput), JSON.stringify(cncInput)], before);
});
