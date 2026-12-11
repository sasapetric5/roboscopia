import {createHash} from "node:crypto";
import {readFile,stat,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";
import {extractEvidenceCandidates} from "./technical-evidence-extraction-engine.mjs";
const HASH="e51c29ef0bf06ba1fdaefcc10ffc4f1cfe68c58c0b9f3a9fb8fd3fdb8421e77f";
const MODEL_ID="parol6",MODEL_NAME="PAROL6",MANUFACTURER_ID="source-robotics",CONFIGURATION_ID="control board v2.0";
const FIELDS={"degrees of freedom":["degrees_of_freedom"],reach:["reach"],payload:["payload"],repeatability:["repeatability"],weight:["mass"],material:["material"],motors:["motors"],gearing:["gearing"],"position reference":["position_reference"],brakes:["brakes"],"power supply":["power_supply"],"power consumption":["power"],controller:["control"],"pc connection":["pc_connection"],"inputs and outputs":["inputs_outputs"],buses:["buses"],"tool connections":["tool_connections"],mounting:["mounting"],"operating temperature":["operating_temperature"],"joint ranges":["joint_ranges"],"speed limits":["tool_speed_limits","joint_speed_limits"]};
const digest=b=>createHash("sha256").update(b).digest("hex");
const norm=s=>String(s??"").toLowerCase().replace(/[^\\p{L}\\p{N}]+/gu," ").trim().replace(/\\s+/g," ");
function pages(locator){const out=new Set();for(const m of String(locator).matchAll(/p{1,2}\\.\\s*(\\d+)(?:\\s*[–-]\\s*(\\d+))?/gi)){for(let p=+m[1];p<=Math.min(+(m[2]??m[1]),+m[1]+20);p++)out.add(p);}return out;}
export function buildParol6PdfReproducibilityReport({evidencePackage,extractionReport}){
 const d=evidencePackage?.document, claims=evidencePackage?.extraction?.claims;
 if(!d||!Array.isArray(claims)||!extractionReport?.document||!Array.isArray(extractionReport.candidates))throw Error("Missing PAROL6 package or extraction metadata.");
 if(d.sha256!==HASH||extractionReport.document.sha256!==d.sha256)throw Error("PDF SHA-256 does not match registered source.");
 if(extractionReport.document.pageCount!==d.pageCount)throw Error("PDF page count does not match registered source.");
 if(extractionReport.document.contentType!=="application/pdf")throw Error("Input is not a PDF extraction.");
 const context=extractionReport.context??{};
 const contextMatches=context.modelMentionStatus==="mention_found"&&context.configurationMentionStatus==="mention_found";
 const items=claims.map(c=>{const ps=pages(c.locator);const cs=extractionReport.candidates.filter(x=>(FIELDS[norm(c.field)]??[]).includes(x.field)&&ps.has(x.evidenceLocator?.page)&&x.documentSha256===d.sha256&&x.modelId===MODEL_ID&&x.modelName===MODEL_NAME&&x.manufacturerId===MANUFACTURER_ID&&x.configurationId===CONFIGURATION_ID&&x.modelMentionStatus==="mention_found"&&x.configurationMentionStatus==="mention_found");return{field:c.field,locator:c.locator,expectedPages:[...ps].sort((a,b)=>a-b),extractedCandidateCount:cs.length,candidateIds:cs.map(x=>x.candidateId),locatorStatus:cs.length?"candidate_at_registered_locator":"candidate_missing_at_registered_locator",valueComparison:"not_performed",factualVerification:"not_performed",humanClaimApproval:"pending"};});
 const matched=items.filter(x=>x.extractedCandidateCount).length;
 return{schemaVersion:"1.0.0",status:matched===items.length&&contextMatches?"REPRODUCIBLE_LOCATORS_PRESENT_REVIEW_PENDING":"REPRODUCIBILITY_DIFFERENCES_FOUND",generatedAt:new Date().toISOString(),document:{documentId:d.documentId??evidencePackage.id,documentNumber:d.documentNumber,revision:d.revision,sha256:d.sha256,pageCount:extractionReport.document.pageCount,sourceUrl:d.sourceUrl},counts:{expectedCandidates:items.length,candidatesAtRegisteredLocators:matched,missingAtRegisteredLocators:items.length-matched,extractedCandidates:extractionReport.candidates.length},context:{modelMentionStatus:context.modelMentionStatus??"not_checked",configurationMentionStatus:context.configurationMentionStatus??"not_checked"},policy:{readOnly:true,catalogMutation:false,automaticApproval:false,factualVerificationPerformed:false,valueComparisonPerformed:false,humanClaimApproval:"pending",originalPdfCommittedToRepository:false},items};
}
async function pdfText(path){
 const b=await readFile(path);if(b.length<8||b.length>25*1024*1024||b.subarray(0,5).toString("ascii")!=="%PDF-")throw Error("Expected a valid local PDF under 25 MB.");
 if(digest(b)!==HASH)throw Error("PDF SHA-256 mismatch; refusing to process.");
 if(!(await stat(path)).isFile())throw Error("PDF must be a regular local file.");
 const text=await new Promise((ok,no)=>{const p=spawn("pdftotext",["-layout","-enc","UTF-8",path,"-"],{stdio:["ignore","pipe","pipe"]}),out=[],err=[];let n=0;const timer=setTimeout(()=>p.kill("SIGKILL"),30000);p.stdout.on("data",x=>{n+=x.length;if(n>12*1024*1024)p.kill("SIGKILL");else out.push(x);});p.stderr.on("data",x=>err.push(x));p.on("error",e=>{clearTimeout(timer);no(e);});p.on("close",(code,sig)=>{clearTimeout(timer);if(code!==0)return no(Error(sig==="SIGKILL"?"PDF extraction timed out or exceeded 12 MB.":Buffer.concat(err).toString("utf8").trim()||"pdftotext failed."));const t=Buffer.concat(out).toString("utf8");if(!t.trim())return no(Error("PDF has no selectable text; OCR is not enabled."));ok(t);});});
 return{bytes:b,text};
}
async function main(){
 const a=process.argv.slice(2),opt=k=>{const i=a.indexOf(k);return i<0?undefined:a[i+1];};
 if(a.includes("--help")){console.log("node scripts/parol6-pdf-reproducibility.mjs --pdf <local-original.pdf> [--output report.json]\\nnode scripts/parol6-pdf-reproducibility.mjs --ci-status --output report.json\\nOriginal PDF stays outside Git; local mode requires exact SHA-256 and Poppler pdftotext.");return;}
 const pkg=JSON.parse(await readFile(resolve(opt("--package")??"data/evidence-packages/source-robotics-parol6-release1-2026-a.json"),"utf8"));let report;
 if(a.includes("--ci-status"))report={schemaVersion:"1.0.0",status:"NOT_RUN_SOURCE_NOT_IN_REPOSITORY",generatedAt:new Date().toISOString(),document:{documentId:pkg.id,documentNumber:pkg.document.documentNumber,revision:pkg.document.revision,sha256:pkg.document.sha256,pageCount:pkg.document.pageCount},counts:{expectedCandidates:pkg.extraction.claims.length,candidatesAtRegisteredLocators:null},policy:{readOnly:true,catalogMutation:false,automaticApproval:false,factualVerificationPerformed:false,originalPdfCommittedToRepository:false},reason:"CI excludes the original licensed PDF. Run local --pdf mode with the exact source file."};
 else{const path=opt("--pdf");if(!path)throw Error("Provide --pdf or --ci-status.");const{bytes,text}=await pdfText(resolve(path));const extractionReport=extractEvidenceCandidates({text,documentSha256:digest(bytes),documentName:"483727036.pdf",documentContentType:"application/pdf",sourceUrl:pkg.document.sourceUrl,sourceId:pkg.document.sourceId,modelId:MODEL_ID,modelName:MODEL_NAME,manufacturerId:MANUFACTURER_ID,configurationId:CONFIGURATION_ID,documentRevision:pkg.document.revision,documentDate:pkg.document.publishedDate});report=buildParol6PdfReproducibilityReport({evidencePackage:pkg,extractionReport});}
 const json=JSON.stringify(report,null,2)+"\\n";if(opt("--output"))await writeFile(resolve(opt("--output")),json);process.stdout.write(json);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(e=>{console.error("PAROL6 PDF reproducibility failed: "+e.message);process.exitCode=2;});
