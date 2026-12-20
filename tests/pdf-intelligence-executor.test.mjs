import test from "node:test";
import assert from "node:assert/strict";
import { createPdfIntelligenceBatches } from "../ai/pdf-intelligence-adapter.mjs";
import { executePdfIntelligenceBatch } from "../ai/pdf-intelligence-executor.mjs";
import { buildProviderRequest } from "../ai/provider-adapters.mjs";
import { executeProviderRequest } from "../ai/provider-transport.mjs";

const sha="a".repeat(64);
const batch=createPdfIntelligenceBatches({
 documentId:"doc-001",sourceId:"src-0001",sha256:sha,
 pages:[{pageNumber:1,text:"Maximum payload: 14 kg. Maximum speed: 1.6 m/s."}]
})[0];
const auth={liveExecutionAuthorized:true,credentialReady:true,freeUseConfirmed:true,taskFamilyApproved:true,modelBenchmarkPassed:true,spendCeilingUsd:0,requestBudgetRemaining:true};
const mockTransport=async ({request})=>{
 assert.equal(request.taskFamily,"pdf_locator_extraction");
 return {ok:true,text:JSON.stringify({claims:[{subject:"Robot",attribute:"Maximum payload",value:"14",unit:"kg",pageNumber:1,quote:"Maximum payload: 14 kg"}]}),finishReason:"stop",usage:{totalTokens:20}};
};

test("PDF batch passes through provider transport and yields only source-bound candidates",async()=>{
 const result=await executePdfIntelligenceBatch({credentialId:"mistral-1",modelId:"mistral-small-latest",batch,authorization:auth,resolveSecret:async()=>"synthetic-secret-123",fetchImpl:async()=>{throw Error("network not expected in injected test");},transport:mockTransport});
 assert.equal(result.status,"candidates_ready_for_review");
 assert.equal(result.candidateCount,1);
 assert.equal(result.candidates[0].locator.pageNumber,1);
 assert.equal(result.candidates[0].locator.quote,"Maximum payload: 14 kg");
 assert.equal(result.candidates[0].status,"candidate_for_review");
 assert.equal(result.candidates[0].verificationStatus,"unverified");
 assert.equal(result.publication,false);
});

test("provider failure returns held batch without candidates",async()=>{
 const result=await executePdfIntelligenceBatch({credentialId:"mistral-1",modelId:"mistral-small-latest",batch,authorization:auth,resolveSecret:async()=>"synthetic-secret-123",transport:async()=>({ok:false,category:"rate_limited",retryable:false})});
 assert.equal(result.status,"provider_request_blocked");
 assert.equal(result.candidates.length,0);
 assert.equal(result.publication,false);
});

test("fabricated locator quote is rejected at the integration boundary",async()=>{
 await assert.rejects(executePdfIntelligenceBatch({credentialId:"mistral-1",modelId:"mistral-small-latest",batch,authorization:auth,resolveSecret:async()=>"synthetic-secret-123",transport:async()=>({ok:true,text:JSON.stringify({claims:[{subject:"Robot",attribute:"Payload",value:"99",unit:"kg",pageNumber:1,quote:"Maximum payload: 99 kg"}]})})}),/QUOTE_NOT_IN_SOURCE/);
});

test("real transport remains gated and uses mocked HTTP only",async()=>{
 let calls=0,secretReads=0;
 const request=buildProviderRequest({credentialId:"openrouter-1",modelId:"openrouter/free",messages:[{role:"user",content:"test"}]});
 await assert.rejects(executeProviderRequest({request,authorization:{},resolveSecret:async()=>{secretReads++;return "synthetic-secret-123";},fetchImpl:async()=>{calls++;return new Response("{}");}}),/EXECUTION_NOT_AUTHORIZED/);
 assert.equal(secretReads,0);assert.equal(calls,0);
});
