// Code-only publication of an already activated MotorNote version.
// No R2 reads/writes or credential extraction. No migration or route changes.
import {readFileSync,writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const REPO="5cxxpb2yrr-ui/claude-manual",OWNER="5cxxpb2yrr-ui",NAME="claude-manual",SHA=/^[a-f0-9]{40}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fail=code=>{throw Error(code);};
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const secrets=["GARAGE_BASELINE_SHA256","GOOGLE_DRIVE_CLIENT_SECRET","GOOGLE_DRIVE_ENCRYPTION_KEY"];
const vars=["FACTORY_ACCESS_AUD","FACTORY_ACCESS_DIAGNOSTICS","FACTORY_ACCESS_ISSUER","GARAGE_MIN_REVISION","GARAGE_RELEASE","GARAGE_SYNC_ATTACHMENTS","GARAGE_SYNC_REVISIONS","GARAGE_SYNC_STAGING"];
export function parseActiveReleaseRef({repository,actor,owner,eventName,event,sha,ref}){
 if(repository!==REPO||actor!==OWNER||owner!==OWNER||eventName!=="create"||event?.repository?.full_name!==REPO||event.ref_type!=="branch"||!SHA.test(sha||"")||event.ref!=="production-release/"+sha||ref!=="refs/heads/"+event.ref)return fail("release-ref-rejected");
 return sha;
}
export function normalizeBindings(bindings){
 if(!Array.isArray(bindings)||bindings.length!==14||new Set(bindings.map(x=>x.name)).size!==bindings.length)return fail("active-binding-set-unverified");
 const m=new Map(bindings.map(x=>[x.name,x])),rows=[];
 for(const n of secrets){if(m.get(n)?.type!=="secret_text")return fail("active-secret-missing");rows.push({name:n,type:"secret_text"});}
 for(const n of vars){const x=m.get(n);if(x?.type!=="plain_text"||typeof x.text!=="string")return fail("active-variable-missing");rows.push({name:n,type:"plain_text",text:x.text});}
 if(m.get("ASSETS")?.type!=="assets")return fail("active-assets-missing");
 rows.push({name:"ASSETS",type:"assets"});
 for(const [name,bucket] of [["MANUALS","motornote-manual-site"],["GARAGE_PRODUCTION_BACKUPS","motornote-backups"]]){
  const x=m.get(name);if(x?.type!=="r2_bucket"||x.bucket_name!==bucket||x.jurisdiction&&x.jurisdiction!=="default")return fail("active-bucket-mismatch");rows.push({name,type:"r2_bucket",bucket_name:bucket});
 }
 const get=n=>m.get(n).text;
 if(get("GARAGE_RELEASE")!=="production"||!/^\d+$/.test(get("GARAGE_MIN_REVISION"))||!Number.isSafeInteger(Number(get("GARAGE_MIN_REVISION")))||Number(get("GARAGE_MIN_REVISION"))<1||["GARAGE_SYNC_ATTACHMENTS","GARAGE_SYNC_REVISIONS","GARAGE_SYNC_STAGING"].some(n=>get(n)!=="enabled")||get("FACTORY_ACCESS_DIAGNOSTICS")!=="false"||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(get("FACTORY_ACCESS_ISSUER"))||! /^[a-f0-9]{64}$/.test(get("FACTORY_ACCESS_AUD")))return fail("active-production-not-verified");
 return rows.sort((a,b)=>a.name.localeCompare(b.name));
}
export function activeConfig(config,bindings){
 const normalized=normalizeBindings(bindings);
 if(config?.name!==NAME||config.main!=="worker.js"||config.compatibility_date!=="2026-11-01"||config.assets?.binding!=="ASSETS"||config.assets.directory!=="./public"||config.workers_dev!==true||config.r2_buckets?.length!==1||config.r2_buckets[0].binding!=="MANUALS"||config.r2_buckets[0].bucket_name!=="motornote-manual-site"||config.vars&&Object.keys(config.vars).length||config.secrets)return fail("checked-in-config-not-safe");
 return {...config,preview_urls:false,keep_vars:true,r2_buckets:normalized.filter(b=>b.type==="r2_bucket").map(({name,bucket_name})=>({binding:name,bucket_name})),vars:Object.fromEntries(normalized.filter(b=>b.type==="plain_text").map(({name,text})=>[name,text]))};
}
function currentVersion(deployments){
 const d=deployments?.deployments?.[0],v=d?.versions;
 if(!d||!UUID.test(d.id||"")||!Array.isArray(v)||v.length!==1||v[0].percentage!==100||!UUID.test(v[0].version_id||""))return fail("active-single-version-unverified");
 return {deployment:d.id,version:v[0].version_id};
}
export function verifyActiveState({settings,deployment,latest,version,subdomain},expected){
 const selected=currentVersion(deployment),bindings=normalizeBindings(settings?.bindings);
 if(version?.id!==selected.version||!same(bindings,normalizeBindings(version?.resources?.bindings))||latest?.items?.[0]?.id!==selected.version||subdomain?.enabled!==true||subdomain.previews_enabled!==false||settings.compatibility_date!=="2026-11-01"||settings.compatibility_flags?.length||settings.usage_model!=="standard")return fail("active-version-settings-unverified");
 const runtime=version.resources.script_runtime;
 if(!runtime||runtime.compatibility_date!==settings.compatibility_date||runtime.usage_model!==settings.usage_model||runtime.compatibility_flags?.length||!runtime.assets)return fail("active-runtime-unverified");
 const proof={...selected,bindings,runtime,subdomain};
 if(expected&&!same(proof,expected))return fail("active-state-changed");
 return proof;
}
export function verifyCandidate(before,candidate,uploadedId,latest,deployments,subdomain){
 if(!UUID.test(uploadedId||"")||uploadedId===before.version||candidate?.id!==uploadedId||latest?.items?.[0]?.id!==uploadedId||latest?.items?.[1]?.id!==before.version||!same(currentVersion(deployments),{deployment:before.deployment,version:before.version})||!same(subdomain,before.subdomain)||!same(normalizeBindings(candidate.resources?.bindings),before.bindings)||!same(candidate.resources?.script_runtime,before.runtime))return fail("candidate-runtime-or-bindings-changed");
 return uploadedId;
}
export function verifyPublished(before,after,candidateId){
 if(after.version!==candidateId||after.deployment===before.deployment||!same(after.bindings,before.bindings)||!same(after.runtime,before.runtime)||!same(after.subdomain,before.subdomain))return fail("published-settings-unverified");
}
export function parseUploadRecord(raw){
 const rows=raw.trim().split("\n").map(l=>JSON.parse(l)).filter(r=>r.type==="version-upload");
 if(rows.length!==1||rows[0].worker_name!==NAME||!UUID.test(rows[0].version_id||""))return fail("version-upload-receipt-invalid");
 return rows[0].version_id;
}
function exactMain(){
 const e=process.env,event=JSON.parse(readFileSync(e.GITHUB_EVENT_PATH,"utf8")),sha=parseActiveReleaseRef({repository:e.GITHUB_REPOSITORY,actor:e.GITHUB_ACTOR,owner:e.GITHUB_REPOSITORY_OWNER,eventName:e.GITHUB_EVENT_NAME,event,sha:e.GITHUB_SHA,ref:e.GITHUB_REF});
 const git=(...a)=>execFileSync("git",a,{encoding:"utf8"}).trim();
 if(git("rev-parse","HEAD")!==sha||git("ls-remote","origin","refs/heads/main").split(/\s+/)[0]!==sha||git("ls-remote","origin",e.GITHUB_REF).split(/\s+/)[0]!==sha)return fail("release-main-moved");
 return sha;
}
function apiClient(){
 const e=process.env;if(!/^[a-f0-9]{32}$/.test(e.CLOUDFLARE_ACCOUNT_ID||"")||!e.CLOUDFLARE_API_TOKEN||!e.MOTORNOTE_PRODUCTION_ACCESS_CLIENT_ID||!e.MOTORNOTE_PRODUCTION_ACCESS_CLIENT_SECRET)return fail("release-credentials-required");
 const base="https://api.cloudflare.com/client/v4/accounts/"+e.CLOUDFLARE_ACCOUNT_ID+"/workers/scripts/"+NAME;
 return async path=>{try{const r=await fetch(base+path,{headers:{Authorization:"Bearer "+e.CLOUDFLARE_API_TOKEN},redirect:"error",signal:AbortSignal.timeout(30000)}),v=await r.json();if(!r.ok||v.success!==true||!v.result)return fail("active-api-unavailable");return v.result;}catch{return fail("active-api-unavailable");}};
}
async function active(api){
 const settings=await api("/settings"),deployment=await api("/deployments"),latest=await api("/versions?per_page=1"),subdomain=await api("/subdomain"),v=currentVersion(deployment),version=await api("/versions/"+v.version);
 return {settings,deployment,latest,subdomain,version};
}
function fixtureConfig(){
 const config=JSON.parse(readFileSync("wrangler.jsonc","utf8").replace(/^\s*\/\/.*$/gm,""));
 const bindings=[{name:"ASSETS",type:"assets"},...secrets.map(name=>({name,type:"secret_text"})),...Object.entries({FACTORY_ACCESS_AUD:"a".repeat(64),FACTORY_ACCESS_DIAGNOSTICS:"false",FACTORY_ACCESS_ISSUER:"https://fixture.cloudflareaccess.com",GARAGE_MIN_REVISION:"96",GARAGE_RELEASE:"production",GARAGE_SYNC_ATTACHMENTS:"enabled",GARAGE_SYNC_REVISIONS:"enabled",GARAGE_SYNC_STAGING:"enabled"}).map(([name,text])=>({name,type:"plain_text",text})),{name:"MANUALS",type:"r2_bucket",bucket_name:"motornote-manual-site"},{name:"GARAGE_PRODUCTION_BACKUPS",type:"r2_bucket",bucket_name:"motornote-backups"}];
 writeFileSync(".motornote-active.generated.json",JSON.stringify(activeConfig(config,bindings)),{flag:"wx",mode:0o600});
}
async function run(){
 if(process.argv.length===3&&process.argv[2]==="--fixture"){if(process.env.CLOUDFLARE_API_TOKEN)return fail("release-mode-invalid");fixtureConfig();return;}
 const sha=exactMain(),api=apiClient(),[mode,proofPath,uploadPath]=process.argv.slice(2),read=p=>JSON.parse(readFileSync(p,"utf8")),write=(p,v)=>writeFileSync(p,JSON.stringify(v),{flag:"wx",mode:0o600});
 if(mode==="prepare"){
  const live=await active(api),proof=verifyActiveState(live),config=JSON.parse(readFileSync("wrangler.jsonc","utf8").replace(/^\s*\/\/.*$/gm,""));
  write(proofPath,{sha,proof});write(".motornote-active.generated.json",activeConfig(config,live.settings.bindings));
 }else{
  const p=read(proofPath);if(p.sha!==sha)return fail("release-main-moved");
  if(mode==="preupload"){verifyActiveState(await active(api),p.proof);return;}
  const candidateId=parseUploadRecord(readFileSync(uploadPath,"utf8"));
  if(mode==="candidate"){
   const candidate=await api("/versions/"+candidateId),latest=await api("/versions?per_page=2"),deployment=await api("/deployments"),subdomain=await api("/subdomain"),settings=await api("/settings");
   if(!same(normalizeBindings(settings.bindings),p.proof.bindings))return fail("active-state-changed");
   verifyCandidate(p.proof,candidate,candidateId,latest,deployment,subdomain);process.stdout.write(candidateId+"\n");
  }else if(mode==="published")verifyPublished(p.proof,verifyActiveState(await active(api)),candidateId);
  else return fail("release-mode-invalid");
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{await run();}catch(e){const allowed=/^(?:release-ref-rejected|release-main-moved|release-credentials-required|release-mode-invalid|active-[a-z-]+|checked-in-config-not-safe|candidate-runtime-or-bindings-changed|published-settings-unverified|version-upload-receipt-invalid)$/;console.error("Code-only release blocked: "+(allowed.test(e.message)?e.message:"unexpected-error"));process.exitCode=1;}
