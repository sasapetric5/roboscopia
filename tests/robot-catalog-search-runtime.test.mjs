import test from "node:test";
import assert from "node:assert/strict";
import { createRobotCatalogSearchRuntime, normalizeSearchText, tokenizeSearchText } from "../adapters/robot-catalog-search-runtime.mjs";

const database = { records: [
  { id:"spot", model:"Spot", manufacturer:"Boston Dynamics", family:"Spot",
    category:"quadruped", summary:"Mobile inspection platform", summarySr:"Mobilna inspekcijska platforma",
    applications:["Industrial inspection","Asset monitoring"], strengths:["Uneven terrain"],
    limitations:["Runtime varies"], specifications:[{name:"Maximum payload",value:14,unit:"kg"}] },
  { id:"go2", model:"Go2", manufacturer:"Unitree Robotics", family:"Go2",
    category:"quadruped", summary:"Compact bionic quadruped", summarySr:"Kompaktni četvoronožni robot",
    applications:["Research and education"], strengths:["4D LiDAR"], limitations:[],
    specifications:[{name:"Battery endurance",value:"2–4",unit:"h"}] },
  { id:"h1", model:"H1", manufacturer:"Unitree Robotics", family:"H1",
    category:"humanoid", summary:"Full-size humanoid platform", summarySr:"Humanoidni robot pune veličine",
    applications:["Humanoid robotics research"], strengths:[], limitations:[],
    specifications:[] },
  { id:"ur5e", model:"UR5e", manufacturer:"Universal Robots", family:"e-Series",
    category:"cobot", summary:"Collaborative robot arm", summarySr:"Kolaborativna robotska ruka",
    applications:["Assembly","Machine tending"], strengths:[], limitations:[],
    specifications:[{name:"Payload",value:5,unit:"kg"}] }
] };
const runtime = createRobotCatalogSearchRuntime({ database });

test("normalizes Serbian diacritics and đ consistently", () => {
  assert.equal(normalizeSearchText("Četvoronožni Đak"), "cetvoronozni djak");
  assert.deepEqual(tokenizeSearchText("robot za inspekciju"), ["robot","inspekciju"]);
});
test("finds exact model and manufacturer names", () => {
  assert.equal(runtime.search("Boston Dynamics")[0].id, "spot");
  assert.equal(runtime.search("UR5e")[0].id, "ur5e");
});
test("Serbian query ranks matching application and summary", () => {
  assert.equal(runtime.search("mobilna inspekcijska platforma")[0].id, "spot");
});
test("English query ranks matching applications", () => {
  assert.equal(runtime.search("assembly")[0].id, "ur5e");
});
test("Serbian category wording expands to canonical English category", () => {
  assert.equal(runtime.search("humanoidni")[0].id, "h1");
  assert.deepEqual(new Set(runtime.search("četvoronožni").map(item => item.id)), new Set(["spot","go2"]));
});
test("cobot synonym finds collaborative robot profile", () => {
  assert.equal(runtime.search("cobot")[0].id, "ur5e");
});
test("empty query returns no results and limit is enforced", () => {
  assert.deepEqual(runtime.search("   "), []);
  assert.throws(() => runtime.search("robot", { limit: 0 }), /INVALID_SEARCH_LIMIT/);
});
test("search policy is read-only and cannot certify evidence or rights", () => {
  assert.equal(runtime.policy.catalogMutation, false);
  assert.equal(runtime.policy.evidenceVerification, false);
  assert.equal(runtime.policy.publicationDecision, false);
  assert.equal(runtime.policy.mediaRightsDecision, false);
  assert.equal(runtime.policy.technicalRanking, false);
});
test("rejects duplicate or malformed catalog identities", () => {
  assert.throws(() => createRobotCatalogSearchRuntime({ database: { records: [
    {id:"x",model:"X",manufacturer:"A",specifications:[]},
    {id:"x",model:"Y",manufacturer:"B",specifications:[]}
  ]}}), /INVALID_ROBOT_CATALOG_RECORD/);
});
