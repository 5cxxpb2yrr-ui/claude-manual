// Reviewed reconciliation planning only. No network calls, deploys or credential reads.
import {createHash} from "node:crypto";
import {normalizeBindings,activeConfig,verifyActiveState} from "./prepare-active-production-release.mjs";
const SHA=/^[a-f0-9]{40}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fail=code=>{throw Error(code);}, canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const same=(a,b)=>JSON.stringify(canon(a))===JSON.stringify(canon(b));
export const fingerprint=x=>createHash("sha256").update(JSON.stringify(canon(x))).digest("hex");
export const dedicatedName="motornote-guided-preview-claude-manual";
export const dedicatedHost=dedicatedName+".phillipstg.workers.dev";
const secretNames=["GARAGE_BASELINE_SHA256","GOOGLE_DRIVE_CLIENT_SECRET","GOOGLE_DRIVE_ENCRYPTION_KEY"];
const exact=(x,keys)=>Object.keys(x||{}).sort().join("|")===[...keys].sort().join("|");
function deploymentId(d){const x=d?.deployments?.[0];if(!UUID.test(x?.id||"")||x.versions?.length!==1||x.versions[0].percentage!==100||!UUID.test(x.versions[0].version_id||""))fail("single-active-version-required");return {deployment:x.id,version:x.versions[0].version_id};}
function previewBindings(rows,{build,issuer,aud}){
 if(!Array.isArray(rows)||rows.length!==9||new Set(rows.map(x=>x.name)).size!==9)fail("unexpected-preview-binding-set");
 const expected={FACTORY_BUILD_ID:build,FACTORY_ACCESS_ISSUER:issuer,FACTORY_ACCESS_AUD:aud,FACTORY_ACCESS_DIAGNOSTICS:"true"};
 const normalized=rows.map(r=>{
  if(Object.hasOwn(expected,r.name)&&r.type==="plain_text"&&r.text===expected[r.name])return {name:r.name,type:r.type,text:r.text};
  if(secretNames.includes(r.name)&&r.type==="secret_text")return {name:r.name,type:r.type}; // name only; never inherit from preview
  if(r.name==="MANUALS"&&r.type==="r2_bucket"&&r.bucket_name==="motornote-manual-site"&&(!r.jurisdiction||r.jurisdiction==="default"))return {name:r.name,type:r.type,bucket_name:r.bucket_name};
  if(r.name==="ASSETS"&&r.type==="assets")return {name:r.name,type:r.type};
  fail("unexpected-preview-binding");
 });
 if(!secretNames.every(n=>normalized.some(x=>x.name===n))||!Object.keys(expected).every(n=>normalized.some(x=>x.name===n)))fail("preview-binding-missing");
 return normalized.sort((a,b)=>a.name.localeCompare(b.name));
}
export function draftReconciliation({config,read,reviewed}){
 // Review is immutable metadata only; no API token, private records, or secret values.
 if(!exact(reviewed,["workerId","activeVersion","activeDeployment","previewVersion","previewBuild","previewIssuer","previewAudience","mainSha"])||!/^[a-f0-9]{32}$/.test(reviewed.workerId)||![reviewed.activeVersion,reviewed.activeDeployment,reviewed.previewVersion].every(s=>UUID.test(s))||reviewed.activeVersion===reviewed.previewVersion||!SHA.test(reviewed.previewBuild)||!SHA.test(reviewed.mainSha)||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(reviewed.previewIssuer)||!/^[a-f0-9]{64}$/.test(reviewed.previewAudience))fail("review-pins-invalid");
 const {deployment,version}=deploymentId(read.deployment);
 if(read.worker?.id!==reviewed.workerId||read.worker?.name!=="claude-manual"||deployment!==reviewed.activeDeployment||version!==reviewed.activeVersion||read.active?.id!==version||read.preview?.id!==reviewed.previewVersion||read.latest?.items?.[0]?.id!==reviewed.previewVersion||read.subdomain?.enabled!==true||read.subdomain.previews_enabled!==true)fail("reviewed-versions-changed");
 const bindings=normalizeBindings(read.active.resources?.bindings),runtime=read.active.resources?.script_runtime;
 const old=activeConfig(config,bindings);
 if(!runtime||runtime.compatibility_date!==old.compatibility_date||runtime.usage_model!=="standard"||runtime.compatibility_flags?.length||!runtime.assets||!same(runtime,read.preview.resources?.script_runtime)||read.settings?.compatibility_date!==runtime.compatibility_date||read.settings?.usage_model!==runtime.usage_model||read.settings?.compatibility_flags?.length)fail("runtime-unverified");
 const p={build:reviewed.previewBuild,issuer:reviewed.previewIssuer,aud:reviewed.previewAudience};
 const preview=previewBindings(read.preview.resources?.bindings,p);
 if(!same(preview,previewBindings(read.settings?.bindings,p))||bindings.find(b=>b.name==="FACTORY_ACCESS_AUD").text===p.aud)fail("preview-configuration-changed");
 const proof={reviewed,bindings,runtime,preview,subdomain:{enabled:true,previews_enabled:true}};
 return {proof,digest:fingerprint(proof)};
}
export function requireReviewedFresh(input,digest){
 const current=draftReconciliation(input);
 if(!/^[a-f0-9]{64}$/.test(digest||"")||current.digest!==digest)fail("review-proof-changed");
 return current.proof;
}
export function candidateMetadata(proof,config,assetCompletionJwt){
 // No secret values or latest inheritance; caller must use only POST /workers/{worker_id}/versions?deploy=false (never PUT script).
 if(typeof assetCompletionJwt!=="string"||!assetCompletionJwt||assetCompletionJwt.length>16384)fail("asset-completion-token-required");
 const c=activeConfig(config,proof.bindings);
 const bindings=proof.bindings.map(b=>b.type==="secret_text"?{name:b.name,type:"inherit",version_id:proof.reviewed.activeVersion}:b);
 return {main_module:"worker.js",compatibility_date:c.compatibility_date,usage_model:"standard",bindings,assets:{jwt:assetCompletionJwt,config:{base_path:"/",not_found_handling:c.assets.not_found_handling,run_worker_first:c.assets.run_worker_first}},annotations:{"workers/message":"Reviewed reconciliation "+proof.reviewed.mainSha}};
}
export function verifyUndeployedCandidate(proof,{candidate,latest,deployment,settings,subdomain}){
 if(!UUID.test(candidate?.id||"")||[proof.reviewed.activeVersion,proof.reviewed.previewVersion].includes(candidate.id)||latest?.items?.[0]?.id!==candidate.id||latest?.items?.[1]?.id!==proof.reviewed.previewVersion||!same(deploymentId(deployment),{deployment:proof.reviewed.activeDeployment,version:proof.reviewed.activeVersion})||!same(subdomain,proof.subdomain)||!same(normalizeBindings(candidate.resources?.bindings),proof.bindings)||!same(normalizeBindings(settings?.bindings),proof.bindings)||!same(candidate.resources?.script_runtime,proof.runtime))fail("candidate-mismatch-or-active-changed");
 return candidate.id;
}
export function verifyReconciledPublication(proof,read,candidateId){
 const after=verifyActiveState(read);
 if(after.version!==candidateId||after.deployment===proof.reviewed.activeDeployment||!same(after.bindings,proof.bindings)||!same(after.runtime,proof.runtime))fail("production-postflight-unverified");
 return after.version;
}
export function dedicatedPreviewConfig(config,{build,audience,issuer,researchPilot=false}){
 if(!SHA.test(build)||!/^[a-f0-9]{64}$/.test(audience)||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))fail("dedicated-access-pins-required");
 if(config.name!=="claude-manual"||config.main!=="worker.js"||config.compatibility_date!=="2026-11-01"||config.assets?.binding!=="ASSETS"||config.assets.directory!=="./public"||config.r2_buckets?.length!==1||config.r2_buckets[0].binding!=="MANUALS"||config.r2_buckets[0].bucket_name!=="motornote-manual-site")fail("source-config-unverified");
 if(typeof researchPilot!=="boolean")fail("dedicated-research-pilot-invalid");
 // Allowlist only; no spread of arbitrary source vars/secrets/other bindings.
 return {name:dedicatedName,main:config.main,compatibility_date:config.compatibility_date,build:config.build,assets:config.assets,workers_dev:true,preview_urls:false,keep_vars:false,r2_buckets:[{binding:"MANUALS",bucket_name:"motornote-manual-site"}],vars:{FACTORY_ACCESS_AUD:audience,FACTORY_ACCESS_ISSUER:issuer,FACTORY_ACCESS_DIAGNOSTICS:"true",FACTORY_BUILD_ID:build,...(researchPilot?{GARAGE_STEP_RESEARCH_PILOT:"enabled"}:{})},...(researchPilot?{ai:{binding:"AI"}}:{})};
}
export function verifyDedicatedAccess(app,policies,{ownerEmail,serviceTokenId,audience}){
 if(app?.domain!==dedicatedHost||app.aud!==audience||app.type!=="self_hosted"||app.destinations?.length!==1||app.destinations[0].uri!==dedicatedHost||policies?.length!==2)fail("dedicated-access-app-unverified");
 const exactPolicy=(decision,key,field,value)=>policies.filter(p=>p.decision===decision&&p.include?.length===1&&exact(p.include[0],[key])&&p.include[0][key]?.[field]===value&&!(p.exclude||[]).length&&!(p.require||[]).length).length===1;
 if(typeof ownerEmail!=="string"||!ownerEmail.includes("@")||!UUID.test(serviceTokenId||"")||!exactPolicy("allow","email","email",ownerEmail)||!exactPolicy("non_identity","service_token","token_id",serviceTokenId))fail("dedicated-access-policy-unverified");
 return true;
}

// Testable orchestration boundary. The injected transport is deliberately not wired to
// production in this development PR. A later reviewed runner must use only exact account/
// script endpoints, require owner-ref/current-main approval, and never log the opaque JWT.
export async function stageReviewedCandidate({reviewed,config,approvedDigest,transport}){
 const first=await transport.readOnlyState();
 const proof=requireReviewedFresh({config,reviewed,read:first},approvedDigest);
 const assetJwt=await transport.stageAssets(); // version-scoped assets only, no active deployment
 requireReviewedFresh({config,reviewed,read:await transport.readOnlyState()},approvedDigest);
 const metadata=candidateMetadata(proof,config,assetJwt);
 const result=await transport.postVersion(metadata); // POST worker-ID versions with deploy=false, never PUT or deploy
 const check=await transport.readOnlyCandidate(result.id);
 const candidate=verifyUndeployedCandidate(proof,check);
 if(candidate!==result.id)fail("candidate-receipt-mismatch");
 return {candidate,retainedActive:proof.reviewed.activeVersion,digest:approvedDigest};
}
