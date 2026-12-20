// Deterministic offline-only runtime simulator. No fetch, timers, secrets or live inference.
const TASKS = new Set(["source_research","pdf_locator_extraction","spec_structuring","conflict_detection","code_review","sr_en_technical","visual_interpretation"]);
const DEFAULTS = Object.freeze({simulationEnabled:false,liveInferenceAuthorized:false,allowPaidRequests:false,spendCeilingUsd:0,requestTimeoutMs:25000,totalDeadlineMs:45000,maxAttempts:7,circuitFailureThreshold:2,circuitCooldownMs:30000});
const plain = v => v !== null && typeof v === "object" && !Array.isArray(v) && [Object.prototype,null].includes(Object.getPrototypeOf(v));
const clone = v => JSON.parse(JSON.stringify(v));
function validatePolicy(p) {
 if (!plain(p) || p.allowPaidRequests !== false || p.spendCeilingUsd !== 0) throw Error("SIMULATION_ZERO_SPEND_POLICY_REQUIRED");
 if (p.simulationEnabled !== true || p.liveInferenceAuthorized !== false) throw Error("SIMULATION_ONLY_MODE_REQUIRED");
 for (const [k,min,max] of [["requestTimeoutMs",1,120000],["totalDeadlineMs",1,180000],["maxAttempts",1,7],["circuitFailureThreshold",1,10],["circuitCooldownMs",1,3600000]])
  if (!Number.isInteger(p[k]) || p[k]<min || p[k]>max) throw Error("SIMULATION_POLICY_LIMIT_INVALID:"+k);
 if (p.totalDeadlineMs<p.requestTimeoutMs) throw Error("SIMULATION_DEADLINE_INVALID");
}
function qualified(s,id,task) {
 if (!plain(s)||s.taskId!==task||s.recommendation!=="winner_supported"||s.winner!==id||!Array.isArray(s.models)) return false;
 const m=s.models.find(x=>plain(x)&&x.modelId===id), n=Number.isInteger(s.minimumCases)?s.minimumCases:3;
 return !!m&&m.sampleCount>=n&&m.passedCount>=n&&m.qualitySampleCount>=n&&Number.isFinite(m.meanQualityScore);
}
function blockers(c,task,benchmark,quotas,health) {
 if (!plain(c)) return ["CANDIDATE_INVALID"];
 const b=[];
 for (const k of ["credentialId","providerId","modelId","quotaGroup","secretBinding"]) if(typeof c[k]!=="string"||!c[k].trim()) b.push("CANDIDATE_FIELD_MISSING:"+k);
 if(c.ready!==true||c.secretConfigured!==true||c.modelVerified!==true||c.freeUseConfirmed!==true||c.freeUseEligible!==true||c.paidUseAllowed!==false)b.push("PROVIDER_REGISTRY_GATE_NOT_PASSED");
 if(c.adapterAvailable!==true)b.push("PROVIDER_ADAPTER_MISSING");
 if(c.providerId==="openrouter"&&c.modelId!=="openrouter/free")b.push("OPENROUTER_FREE_MODEL_ONLY");
 if(!qualified(benchmark,c.modelId,task))b.push("TASK_BENCHMARK_NOT_QUALIFIED");
 const q=quotas[c.quotaGroup];
 const used=Number.isInteger(quotas.__usage?.[c.quotaGroup])?quotas.__usage[c.quotaGroup]:0;
 if(!plain(q)||q.status!=="available"||q.billingMode!=="free"||q.spendCeilingUsd!==0||!Number.isInteger(q.remainingRequests)||q.remainingRequests-used<1)b.push("FREE_QUOTA_NOT_CONFIRMED");
 if(!plain(health[c.credentialId])||health[c.credentialId].status!=="healthy")b.push("PROVIDER_NOT_HEALTHY");
 return b;
}
export function createRuntimeSimulationState(){return {circuits:{},quotaUsage:{},events:[]};}
export function simulateModelRuntime({taskFamily,candidates=[],benchmarkSummary=null,quotaByGroup={},healthByCredential={},outcomes=[],state=createRuntimeSimulationState(),policy={...DEFAULTS,simulationEnabled:true},nowMs=0}={}) {
 validatePolicy(policy);
 if(!TASKS.has(taskFamily)||!Array.isArray(candidates)||!plain(quotaByGroup)||!plain(healthByCredential)||!Array.isArray(outcomes)||!Number.isFinite(nowMs)||nowMs<0)throw Error("SIMULATION_INPUT_INVALID");
 if(!plain(state)||!plain(state.circuits)||!plain(state.quotaUsage)||!Array.isArray(state.events))throw Error("SIMULATION_STATE_INVALID");
 const next=clone(state), rejected=[], eligible=[];
 const quotaView={...quotaByGroup,__usage:next.quotaUsage};
 for(const c of candidates){const b=blockers(c,taskFamily,benchmarkSummary,quotaView,healthByCredential);if(b.length)rejected.push({credentialId:c?.credentialId??null,blockers:b});else eligible.push(c);}
 eligible.sort((a,b)=>(a.priority??10000)-(b.priority??10000)||a.credentialId.localeCompare(b.credentialId));
 const primary=eligible[0];let elapsed=0,selected=null,failure=null;const attempts=[];
 for(const c of eligible){
  if(attempts.length>=policy.maxAttempts)break;
  if(elapsed>=policy.totalDeadlineMs){failure="TOTAL_DEADLINE_EXCEEDED";break;}
  if(c!==primary&&(c.providerId===primary.providerId||c.quotaGroup===primary.quotaGroup)){rejected.push({credentialId:c.credentialId,blockers:["FALLBACK_NOT_INDEPENDENT"]});continue;}
  const circuit=next.circuits[c.credentialId]??{failures:0,status:"closed",openedAtMs:null};
  if(circuit.status==="open"){if(nowMs+elapsed<circuit.openedAtMs+policy.circuitCooldownMs){rejected.push({credentialId:c.credentialId,blockers:["CIRCUIT_OPEN"]});continue;}circuit.status="half_open";}
  const o=outcomes[attempts.length];if(!plain(o)){failure="SIMULATED_OUTCOME_MISSING";break;}
  const duration=Number.isFinite(o.durationMs)&&o.durationMs>=0?o.durationMs:0,remaining=policy.totalDeadlineMs-elapsed;
  const timedOut=duration>policy.requestTimeoutMs||duration>remaining,spent=timedOut?Math.min(remaining,policy.requestTimeoutMs):duration;
  elapsed+=spent;const status=timedOut?"timeout":o.status===200?"success":"failure";
  attempts.push({credentialId:c.credentialId,providerId:c.providerId,quotaGroup:c.quotaGroup,status,elapsedMs:spent});
  // Every dispatched attempt may consume provider quota, including timeout/error responses.
  next.quotaUsage[c.quotaGroup]=(next.quotaUsage[c.quotaGroup]??0)+1;
  if(status==="success"){next.circuits[c.credentialId]={failures:0,status:"closed",openedAtMs:null};selected={credentialId:c.credentialId,providerId:c.providerId,modelId:c.modelId};failure=null;break;}
  failure=timedOut?"timeout":o.status===402?"billing_required":o.status===429?"rate_limited":o.status>=500?"provider_error":"request_failed";
  const old=next.circuits[c.credentialId]??{failures:0},n=old.failures+1,open=o.status===402||n>=policy.circuitFailureThreshold;
  next.circuits[c.credentialId]={failures:n,status:open?"open":"closed",openedAtMs:open?nowMs+elapsed:null};
  if(o.status===402)rejected.push({credentialId:c.credentialId,blockers:["BILLING_REQUIRED_CREDENTIAL_PAUSED"]});
  if(o.status===429)rejected.push({credentialId:c.credentialId,blockers:["QUOTA_RATE_LIMITED"]});
  if(timedOut&&elapsed>=policy.totalDeadlineMs)break;
 }
 if(!selected&&!failure)failure="NO_ELIGIBLE_INDEPENDENT_PROVIDER";
 next.events.push({taskFamily,status:selected?"simulated_success":"simulated_blocked",attempts:attempts.length,elapsedMs:elapsed,failureCategory:failure});
 return Object.freeze({status:selected?"simulated_success":"simulated_blocked",selected,failureCategory:failure,attempts,rejected,elapsedMs:elapsed,state:next,sideEffects:{networkRequests:0,credentialsRead:0,spendAuthorizedUsd:0,quotaUnitsConsumed:attempts.length,catalogMutation:false,evidenceApproval:false,publication:false}});
}
export const DEFAULT_RUNTIME_SIMULATION_POLICY=DEFAULTS;
