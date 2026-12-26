import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {parseActiveReleaseRef,normalizeBindings,activeConfig,verifyActiveState,verifyCandidate,verifyPublished,parseUploadRecord} from "../scripts/prepare-active-production-release.mjs";
const owner="5cxxpb2yrr-ui",repo=owner+"/claude-manual",sha="a".repeat(40),ref="production-release/"+sha;
const event={repository:repo,actor:owner,owner,eventName:"create",event:{ref_type:"branch",ref,repository:{full_name:repo}},sha,ref:"refs/heads/"+ref};
const oldId="12345678-1234-1234-1234-123456789abc",newId="22345678-1234-1234-1234-123456789abc",oldDeployment="32345678-1234-1234-1234-123456789abc",newDeployment="42345678-1234-1234-1234-123456789abc";
const bindings=[{name:"ASSETS",type:"assets"},...Object.entries({FACTORY_ACCESS_AUD:"a".repeat(64),FACTORY_ACCESS_DIAGNOSTICS:"false",FACTORY_ACCESS_ISSUER:"https://fixture.cloudflareaccess.com",GARAGE_MIN_REVISION:"96",GARAGE_RELEASE:"production",GARAGE_SYNC_ATTACHMENTS:"enabled",GARAGE_SYNC_REVISIONS:"enabled",GARAGE_SYNC_STAGING:"enabled"}).map(([name,text])=>({name,type:"plain_text",text})),...["GARAGE_BASELINE_SHA256","GOOGLE_DRIVE_CLIENT_SECRET","GOOGLE_DRIVE_ENCRYPTION_KEY"].map(name=>({name,type:"secret_text"})),{name:"MANUALS",type:"r2_bucket",bucket_name:"motornote-manual-site"},{name:"GARAGE_PRODUCTION_BACKUPS",type:"r2_bucket",bucket_name:"motornote-backups"}];
const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8").replace(/^\s*\/\/.*$/gm,""));
const runtime={compatibility_date:"2026-11-01",usage_model:"standard",assets:{not_found_handling:"single-page-application",raw_run_worker_first:config.assets.run_worker_first,serve_directly:true}};
const state=(id,dep)=>({settings:{bindings:structuredClone(bindings),compatibility_date:"2026-11-01",compatibility_flags:[],usage_model:"standard"},deployment:{deployments:[{id:dep,versions:[{version_id:id,percentage:100}]}]},latest:{items:[{id}]},subdomain:{enabled:true,previews_enabled:false},version:{id,resources:{bindings:structuredClone(bindings),script_runtime:structuredClone(runtime)}}});
test("exact main owner release branch only",()=>{
 assert.equal(parseActiveReleaseRef(event),sha);
 for(const patch of [{actor:"other"},{owner:"other"},{repository:"other/repo"},{eventName:"push"},{eventName:"workflow_dispatch"},{sha:"b".repeat(40)},{ref:"refs/heads/main"},{event:{...event.event,ref_type:"tag"}},{event:{...event.event,ref:"production-activate/"+sha+"/"+"b".repeat(16)}},{event:{...event.event,ref:"production-release/"+sha.toUpperCase()}},{event:{...event.event,ref:"production-release/"+sha+"/extra"}}])assert.throws(()=>parseActiveReleaseRef({...event,...patch}),/release-ref-rejected/);
});
test("active config preserves exact production bindings, no secrets file nor previews",()=>{
 const result=activeConfig(config,bindings);assert.equal(result.preview_urls,false);assert.equal(result.keep_vars,true);assert.equal(result.vars.GARAGE_MIN_REVISION,"96");assert.equal(result.vars.GARAGE_SYNC_STAGING,"enabled");assert.equal(result.r2_buckets.length,2);assert.equal(result.r2_buckets.find(b=>b.binding==="GARAGE_PRODUCTION_BACKUPS").bucket_name,"motornote-backups");assert.ok(!result.secrets&&!Object.hasOwn(result.vars,"GOOGLE_DRIVE_CLIENT_SECRET")&&!Object.hasOwn(result.vars,"GARAGE_BASELINE_SHA256"));
 for(const mutate of [b=>b.pop(),b=>b.push({...b[0]}),b=>b.find(x=>x.name==="GARAGE_RELEASE").text="disabled",b=>b.find(x=>x.name==="GARAGE_SYNC_ATTACHMENTS").text="disabled",b=>b.find(x=>x.name==="GARAGE_PRODUCTION_BACKUPS").bucket_name="motornote-backups-preview",b=>b.find(x=>x.name==="GOOGLE_DRIVE_ENCRYPTION_KEY").type="plain_text"]){const b=structuredClone(bindings);mutate(b);assert.throws(()=>normalizeBindings(b),/active-/);}
});
test("immutable version upload must inherit from immediately previous active version; no changed bindings, runtime or routes",()=>{
 const before=verifyActiveState(state(oldId,oldDeployment)),next=state(newId,newDeployment),candidate=next.version,latest={items:[{id:newId},{id:oldId}]},old=state(oldId,oldDeployment);
 assert.equal(verifyCandidate(before,candidate,newId,latest,old.deployment,old.subdomain),newId);
 verifyPublished(before,verifyActiveState(next),newId);
 for(const change of [{latest:{items:[{id:newId},{id:"52345678-1234-1234-1234-123456789abc"}]}},{deployment:next.deployment},{subdomain:{...old.subdomain,previews_enabled:true}},{candidate:{...candidate,resources:{...candidate.resources,script_runtime:{...runtime,assets:{}}}}},{candidate:{...candidate,resources:{...candidate.resources,bindings:bindings.filter(b=>b.name!=="GOOGLE_DRIVE_CLIENT_SECRET")}}}]){
  const v={candidate,latest,deployment:old.deployment,subdomain:old.subdomain,...change};assert.throws(()=>verifyCandidate(before,v.candidate,newId,v.latest,v.deployment,v.subdomain),/active-|candidate-/);
 }
 const changed=state(oldId,oldDeployment);changed.latest.items[0].id=newId;assert.throws(()=>verifyActiveState(changed),/active-version-settings-unverified/);
 assert.throws(()=>verifyPublished(before,before,newId),/published-settings-unverified/);
});
test("upload output exact and workflow never invokes activation or secret writes",()=>{
 assert.equal(parseUploadRecord(JSON.stringify({type:"version-upload",worker_name:"claude-manual",version_id:newId})),newId);
 assert.throws(()=>parseUploadRecord(JSON.stringify({type:"version-upload",worker_name:"other",version_id:newId})),/version-upload-receipt-invalid/);
 const w=readFileSync(new URL("../.github/workflows/deploy-cloudflare.yml",import.meta.url),"utf8"),step=w.slice(w.indexOf("  deploy-active:"),w.indexOf("  deploy-preview:"));
 assert.match(step,/production-release\//);assert.match(step,/github.actor == github.repository_owner/);assert.match(step,/needs: validate/);assert.match(step,/versions upload --dry-run/);assert.match(step,/versions deploy "\$VERSION@100%"/);assert.doesNotMatch(step,/GOOGLE_DRIVE_CLIENT_SECRET|GOOGLE_DRIVE_ENCRYPTION_KEY|--secrets-file|prepare-verified-production-activation|prepare-production-config|wrangler@4 deploy --config|triggers deploy/);
 assert.ok(step.indexOf(" preupload ")<step.indexOf(" versions upload --config "));assert.ok(step.indexOf(" candidate ")<step.indexOf(" versions deploy "));assert.ok(step.indexOf(" versions deploy ")<step.indexOf(" published "));
 const shell=step.slice(step.indexOf("          set -euo pipefail")).split("\n").filter(x=>x.trim()).map(l=>l.slice(10)).join("\n");
 assert.equal(spawnSync("bash",["-n"],{input:shell,encoding:"utf8"}).status,0);
});
