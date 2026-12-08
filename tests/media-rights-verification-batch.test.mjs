import test from "node:test";
import assert from "node:assert/strict";
import { runMediaRightsVerificationBatch } from "../scripts/media-rights-verification-batch.mjs";
const eligible=id=>({id,provider:"openverse",title:"Robot",sourceAssetUrl:"https://example.org/asset/"+id,reviewLane:"automated_verification",status:"automated_verification_pending",publicationEligible:false,checks:{originalAssetPageReviewed:false}});
test("processes only automated candidates and leaves source queue unchanged",async()=>{
 const queue={modelId:"ur5e",items:[eligible("openverse:1"),{id:"deferred:1",reviewLane:"excluded_or_deferred",status:"deferred_rights_policy"},{id:"exception:1",reviewLane:"human_exception_review",status:"human_exception_review_required"}]};
 const before=structuredClone(queue),calls=[];
 const report=await runMediaRightsVerificationBatch({queue,now:"2026-12-07T12:00:00.000Z",verify:async({candidate})=>{calls.push(candidate.id);return {status:"METADATA_VERIFIED",reasonCodes:[],rightsStatus:"authority_and_third_party_rights_pending",metadataEvidence:{metadataSha256:"abc123"},attribution:{creator:"Photographer"},publicationEligible:false,catalogMutationAllowed:false};}});
 assert.deepEqual(calls,["openverse:1"]);assert.deepEqual(queue,before);
 assert.equal(report.items[0].status,"metadata_verified_scope_checks_pending");assert.equal(report.items[0].reviewLane,"automated_scope_checks_pending");
 assert.equal(report.items[0].publicationEligible,false);assert.equal(report.items[1].status,"deferred_rights_policy");
 assert.equal(report.items[2].status,"human_exception_review_required");assert.equal(report.summary.metadataVerified,1);
 assert.equal(report.summary.publicationEligible,0);assert.equal(report.audit.records.length,3);
});
test("routes material rights conflicts to human exception review",async()=>{
 const report=await runMediaRightsVerificationBatch({queue:{items:[eligible("openverse:2")]},verify:async()=>({status:"QUARANTINED",reasonCodes:["LICENSE_CHANGED_SINCE_DISCOVERY"],publicationEligible:false})});
 assert.equal(report.items[0].reviewLane,"human_exception_review");assert.equal(report.items[0].status,"human_exception_review_required");assert.equal(report.summary.humanExceptionReview,1);
});
test("defers provider outages without creating routine human review",async()=>{
 const report=await runMediaRightsVerificationBatch({queue:{items:[eligible("openverse:3")]},verify:async()=>({status:"QUARANTINED",reasonCodes:["OPENVERSE_METADATA_HTTP_503"],publicationEligible:false})});
 assert.equal(report.items[0].reviewLane,"excluded_or_deferred");assert.equal(report.items[0].deferralReason,"provider_temporarily_unavailable");assert.equal(report.summary.humanExceptionReview,0);
});
test("limits each batch and validates queue identity and configuration",async()=>{
 const queue={items:[eligible("openverse:4"),eligible("openverse:5")]};
 const report=await runMediaRightsVerificationBatch({queue,maxItems:1,verify:async()=>({status:"METADATA_VERIFIED",reasonCodes:[],publicationEligible:false})});
 assert.equal(report.processed,1);assert.equal(report.remainingAutomated,1);
 await assert.rejects(runMediaRightsVerificationBatch({queue:{items:[eligible("x"),eligible("x")]}}),/duplicate/);
 await assert.rejects(runMediaRightsVerificationBatch({queue,maxItems:0}),/maxItems/);
});

test("persists stable media rights audit events when an audit sink is supplied",async()=>{
 const dir=await import("node:fs/promises").then(m=>m.mkdtemp);
 const os=await import("node:os"),path=await import("node:path");
 const {createPublicationAuditStore,verifyPublicationAuditLog}=await import("../scripts/publication-audit-store.mjs");
 const root=await dir(path.join(os.tmpdir(),"roboscopia-media-audit-"));
 try {
  const filePath=path.join(root,"private","media.jsonl");
  const recordAudit=createPublicationAuditStore({filePath});
  const queue={items:[eligible("openverse:audited")]};
  const report=await runMediaRightsVerificationBatch({queue,now:"2026-12-07T12:00:00.000Z",recordAudit,verify:async()=>({status:"METADATA_VERIFIED",reasonCodes:[],metadataEvidence:{metadataSha256:"a".repeat(64),title:"Robot",creator:"Creator",licenseId:"CC-BY-4.0",licenseVersion:"4.0",licenseUrl:"https://creativecommons.org/licenses/by/4.0/",attributionText:"Photo by Creator"},attribution:{title:"Robot",creator:"Creator",licenseId:"CC-BY-4.0",licenseVersion:"4.0",licenseUrl:"https://creativecommons.org/licenses/by/4.0/",attributionText:"Photo by Creator"},publicationEligible:false})});
  assert.equal(report.auditPersistence.configured,true);
  assert.equal(report.auditPersistence.persisted,1);
  const savedText=await (await import("node:fs/promises")).readFile(filePath,"utf8");
  const saved=JSON.parse(savedText.trim());
  assert.equal(saved.attributionRecord.creator,"Creator");
  assert.equal(saved.metadataEvidence.metadataSha256,"a".repeat(64));
  assert.equal((await verifyPublicationAuditLog(filePath)).entries,1);
  const again=await runMediaRightsVerificationBatch({queue,now:"2026-12-07T12:00:00.000Z",recordAudit,verify:async()=>({status:"METADATA_VERIFIED",reasonCodes:[],metadataEvidence:{metadataSha256:"a".repeat(64),title:"Robot",creator:"Creator",licenseId:"CC-BY-4.0",licenseVersion:"4.0",licenseUrl:"https://creativecommons.org/licenses/by/4.0/",attributionText:"Photo by Creator"},attribution:{title:"Robot",creator:"Creator",licenseId:"CC-BY-4.0",licenseVersion:"4.0",licenseUrl:"https://creativecommons.org/licenses/by/4.0/",attributionText:"Photo by Creator"},publicationEligible:false})});
  assert.equal(again.auditPersistence.records[0].idempotent,true);
  assert.equal((await verifyPublicationAuditLog(filePath)).entries,1);
 } finally { await import("node:fs/promises").then(m=>m.rm(root,{recursive:true,force:true})); }
});


test("defers removed provider assets as unavailable rather than a temporary outage",async()=>{
 const report=await runMediaRightsVerificationBatch({
  queue:{items:[eligible("openverse:deleted")]},
  verify:async()=>({status:"QUARANTINED",reasonCodes:["OPENVERSE_METADATA_HTTP_404"],publicationEligible:false})
 });
 assert.equal(report.items[0].reviewLane,"excluded_or_deferred");
 assert.equal(report.items[0].status,"deferred_rights_policy");
 assert.equal(report.items[0].deferralReason,"provider_asset_unavailable");
 assert.equal(report.summary.humanExceptionReview,0);
});


test("routes a real refreshed licence conflict to exception review and audits the conflict", async () => {
 const { verifyMediaRightsCandidate } = await import("../scripts/media-rights-verification-engine.mjs");
 const { createPublicationAuditStore, verifyPublicationAuditLog } = await import("../scripts/publication-audit-store.mjs");
 const { mkdtemp, readFile, rm } = await import("node:fs/promises");
 const os = await import("node:os"), path = await import("node:path");
 const root = await mkdtemp(path.join(os.tmpdir(), "roboscopia-media-conflict-"));
 try {
  const filePath = path.join(root, "private", "media.jsonl");
  const recordAudit = createPublicationAuditStore({ filePath });
  const candidate = { ...eligible("openverse:asset-42"), title:"Industrial robot", creator:"A. Photographer", licenseUrl:"https://creativecommons.org/licenses/by/4.0/", licenseVersion:"4.0" };
  const payload = { id:"asset-42", title:"Industrial robot", creator:"A. Photographer", foreign_landing_url:candidate.sourceAssetUrl, url:"https://cdn.example.org/robot.jpg", license:"by-nc", license_version:"4.0", license_url:"https://creativecommons.org/licenses/by-nc/4.0/", attribution:"A. Photographer" };
  const report = await runMediaRightsVerificationBatch({
   queue:{items:[candidate]}, recordAudit, now:"2026-12-08T05:00:00.000Z",
   verify:({candidate,fetchImpl,now})=>verifyMediaRightsCandidate({candidate,fetchImpl:async()=>({ok:true,status:200,json:async()=>payload}),now})
  });
  assert.equal(report.items[0].reviewLane,"human_exception_review");
  assert.equal(report.items[0].rightsVerification.reasonCodes[0],"LICENSE_METADATA_NOT_CANONICAL");
  assert.equal(report.items[0].publicationEligible,false);
  assert.equal(report.items[0].rightsEvidence,null);
  const event = JSON.parse((await readFile(filePath,"utf8")).trim());
  assert.equal(event.event,"media_rights_exception");
  assert.equal(event.reviewLane,"human_exception_review");
  assert.deepEqual(event.reasonCodes,["LICENSE_METADATA_NOT_CANONICAL"]);
  assert.equal(event.metadataEvidence,null);
  assert.equal((await verifyPublicationAuditLog(filePath)).valid,true);
 } finally { await rm(root,{recursive:true,force:true}); }
});
