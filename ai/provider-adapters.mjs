// Roboscopia provider adapter contracts.
const DEFINITIONS = Object.freeze({
  "nvidia-1": Object.freeze({providerId:"nvidia",protocol:"openai-chat-completions",endpoint:"https://integrate.api.nvidia.com/v1/chat/completions",secretBinding:"ROBO_NVIDIA_API_KEY_1",quotaGroup:"nvidia-account"}),
  "nvidia-2": Object.freeze({providerId:"nvidia",protocol:"openai-chat-completions",endpoint:"https://integrate.api.nvidia.com/v1/chat/completions",secretBinding:"ROBO_NVIDIA_API_KEY_2",quotaGroup:"nvidia-account"}),
  "kimi-1": Object.freeze({providerId:"nvidia",protocol:"openai-chat-completions",endpoint:"https://integrate.api.nvidia.com/v1/chat/completions",secretBinding:"ROBO_NVIDIA_KIMI_API_KEY",quotaGroup:"nvidia-kimi-account"}),
  "gemini-1": Object.freeze({providerId:"gemini",protocol:"gemini-generate-content",endpoint:"https://generativelanguage.googleapis.com/v1beta/models/",secretBinding:"ROBO_GEMINI_API_KEY_1",quotaGroup:"gemini-account"}),
  "gemini-2": Object.freeze({providerId:"gemini",protocol:"gemini-generate-content",endpoint:"https://generativelanguage.googleapis.com/v1beta/models/",secretBinding:"ROBO_GEMINI_API_KEY_2",quotaGroup:"gemini-account"}),
  "mistral-1": Object.freeze({providerId:"mistral",protocol:"openai-chat-completions",endpoint:"https://api.mistral.ai/v1/chat/completions",secretBinding:"ROBO_MISTRAL_API_KEY",quotaGroup:"mistral-account"}),
  "openrouter-1": Object.freeze({providerId:"openrouter",protocol:"openai-chat-completions",endpoint:"https://openrouter.ai/api/v1/chat/completions",secretBinding:"ROBO_OPENROUTER_API_KEY",quotaGroup:"openrouter-account"})
});
const MODEL_PATTERN=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const ROLES=new Set(["system","user","assistant"]);
const plain=v=>v!==null&&typeof v==="object"&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
function validateInput(input){
 if(!plain(input))throw new TypeError("PROVIDER_ADAPTER_INPUT_INVALID");
 const {credentialId,modelId,messages,maxOutputTokens=2048}=input;
 if(typeof credentialId!=="string"||!DEFINITIONS[credentialId])throw new Error("PROVIDER_ADAPTER_CREDENTIAL_UNKNOWN");
 if(typeof modelId!=="string"||!MODEL_PATTERN.test(modelId))throw new Error("PROVIDER_ADAPTER_MODEL_ID_INVALID");
 if(!Array.isArray(messages)||messages.length<1||messages.length>50)throw new Error("PROVIDER_ADAPTER_MESSAGES_INVALID");
 let total=0;for(const m of messages){if(!plain(m)||!ROLES.has(m.role)||typeof m.content!=="string"||!m.content.trim())throw new Error("PROVIDER_ADAPTER_MESSAGE_INVALID");total+=m.content.length;}
 if(total>100000)throw new Error("PROVIDER_ADAPTER_INPUT_TOO_LARGE");
 if(!Number.isInteger(maxOutputTokens)||maxOutputTokens<1||maxOutputTokens>8192)throw new Error("PROVIDER_ADAPTER_OUTPUT_LIMIT_INVALID");
 if(credentialId==="openrouter-1"&&modelId!=="openrouter/free")throw new Error("OPENROUTER_FREE_MODEL_ONLY");
 return {definition:DEFINITIONS[credentialId],credentialId,modelId,messages,maxOutputTokens};
}
function openAiBody(modelId,messages,maxOutputTokens,providerId){
 const body={model:modelId,messages:messages.map(m=>({role:m.role,content:m.content})),max_tokens:maxOutputTokens,stream:false};
 if(providerId==="openrouter")body.provider={allow_fallbacks:false};return body;
}
function geminiBody(messages,maxOutputTokens){
 const system=messages.filter(m=>m.role==="system").map(m=>m.content).join("\n\n");
 const contents=messages.filter(m=>m.role!=="system").map(m=>({role:m.role==="assistant"?"model":"user",parts:[{text:m.content}]}));
 if(!contents.length)throw new Error("GEMINI_USER_CONTENT_REQUIRED");
 const body={contents,generationConfig:{maxOutputTokens,candidateCount:1}};
 if(system)body.systemInstruction={parts:[{text:system}]};return body;
}
export function buildProviderRequest(input){
 const {definition,credentialId,modelId,messages,maxOutputTokens}=validateInput(input);
 const gemini=definition.protocol==="gemini-generate-content";
 return Object.freeze({
  credentialId,providerId:definition.providerId,protocol:definition.protocol,modelId,method:"POST",
  endpoint:gemini?definition.endpoint+encodeURIComponent(modelId)+":generateContent":definition.endpoint,
  auth:Object.freeze({scheme:"secret_header",binding:definition.secretBinding}),quotaGroup:definition.quotaGroup,
  headers:Object.freeze({"content-type":"application/json",...(gemini?{"x-goog-api-key":"[INJECT_AT_TRANSPORT_BOUNDARY]"}:{authorization:"[INJECT_AT_TRANSPORT_BOUNDARY]"})}),
  body:gemini?geminiBody(messages,maxOutputTokens):openAiBody(modelId,messages,maxOutputTokens,definition.providerId),
  networkRequestsPerformed:0,credentialsRead:false,executionAuthorized:false
 });
}
function extractOpenAiText(p){
 const c=p?.choices?.[0]?.message?.content;if(typeof c==="string")return c;
 if(Array.isArray(c)){const t=c.filter(x=>plain(x)&&x.type==="text"&&typeof x.text==="string").map(x=>x.text).join("");return t||null;}return null;
}
function extractGeminiText(p){const a=p?.candidates?.[0]?.content?.parts;if(!Array.isArray(a))return null;const t=a.filter(x=>plain(x)&&typeof x.text==="string").map(x=>x.text).join("");return t||null;}
function usageFrom(p,protocol){
 const u=protocol==="gemini-generate-content"?p?.usageMetadata:p?.usage;if(!plain(u))return null;
 const valid=v=>Number.isInteger(v)&&v>=0?v:null;
 return {promptTokens:valid(u.prompt_tokens??u.promptTokenCount),completionTokens:valid(u.completion_tokens??u.candidatesTokenCount),totalTokens:valid(u.total_tokens??u.totalTokenCount)};
}
export function parseProviderResponse({credentialId,payload}={}){
 if(typeof credentialId!=="string"||!DEFINITIONS[credentialId])throw new Error("PROVIDER_ADAPTER_CREDENTIAL_UNKNOWN");
 if(!plain(payload))throw new TypeError("PROVIDER_ADAPTER_RESPONSE_INVALID");
 const protocol=DEFINITIONS[credentialId].protocol;
 const text=protocol==="gemini-generate-content"?extractGeminiText(payload):extractOpenAiText(payload);
 const finishReason=payload?.choices?.[0]?.finish_reason??payload?.candidates?.[0]?.finishReason??null;
 if(typeof text!=="string"||!text.trim())return Object.freeze({ok:false,category:finishReason==="SAFETY"||finishReason==="content_filter"?"safety_blocked":"empty_or_unrecognized_response",finishReason:typeof finishReason==="string"?finishReason:null,usage:usageFrom(payload,protocol)});
 if(text.length>100000)throw new Error("PROVIDER_ADAPTER_RESPONSE_TOO_LARGE");
 return Object.freeze({ok:true,text,finishReason:typeof finishReason==="string"?finishReason:null,usage:usageFrom(payload,protocol)});
}
export function getProviderAdapterDefinition(credentialId){
 const d=DEFINITIONS[credentialId];return d?Object.freeze({credentialId,providerId:d.providerId,protocol:d.protocol,endpoint:d.endpoint,secretBinding:d.secretBinding,quotaGroup:d.quotaGroup,transportImplemented:false}):null;
}
export function classifyProviderAdapterError({status=null,code=null,retryAfterMs=null}={}){
 const c=typeof code==="string"?code.toLowerCase():"";
 if(status!==null&&(!Number.isInteger(status)||status<100||status>599))throw new Error("PROVIDER_ADAPTER_STATUS_INVALID");
 if(status===402||["payment_required","billing_required","insufficient_credits"].includes(c))return Object.freeze({category:"billing_required",retryable:false,credentialMustPause:true,retryAfterMs:null});
 if(status===429||["rate_limit","quota_exceeded"].includes(c))return Object.freeze({category:"rate_limited",retryable:false,credentialMustPause:false,retryAfterMs:Number.isInteger(retryAfterMs)&&retryAfterMs>=0?Math.min(retryAfterMs,300000):null});
 if(c==="timeout"||c==="abort_error")return Object.freeze({category:"timeout",retryable:true,credentialMustPause:false,retryAfterMs:null});
 return Object.freeze({category:"provider_error",retryable:status===null||status>=500,credentialMustPause:false,retryAfterMs:null});
}
