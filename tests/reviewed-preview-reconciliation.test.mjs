import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stageReviewedCandidate,draftReconciliation,requireReviewedFresh,candidateMetadata,verifyUndeployedCandidate,verifyReconciledPublication,dedicatedPreviewConfig,verifyDedicatedAccess,dedicatedHost,dedicatedName} from "../scripts/prepare-reviewed-preview-reconciliation.mjs";
import {verifyActiveState} from "../scripts/prepare-active-production-release.mjs";
const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8").replace(/^\s*\/\/.*$/gm,""));
const id=n=>n.repeat(8)+"-"+n.repeat(4)+"-"+n.repeat(4)+"-"+n.repeat(4)+"-"+n.repeat(12);
const sha=n=>n.repeat(40),issuer="https://fixture.cloudflareaccess.com",aud=n=>n.repeat(64),text=(name,value)=>({name,type:"plain_text",text:value});
const secrets=["GARAGE_BASELINE_SHA256","GOOGLE_DRIVE_CLIENT_SECRET","GOOGLE_DRIVE_ENCRYPTION_KEY"].map(name=>({name,type:"secret_text"}));
const assets={name:"ASSETS",type:"assets"},manuals={name:"MANUALS",type:"r2_bucket",bucket_name:"motornote-manual-site"};
const prod=[assets,manuals,{name:"GARAGE_PRODUCTION_BACKUPS",type:"r2_bucket",bucket_name:"motornote-backups"},...secrets,...Object.entries({FACTORY_ACCESS_AUD:aud("a"),FACTORY_ACCESS_ISSUER:issuer,FACTORY_ACCESS_DIAGNOSTICS:"false",GARAGE_RELEASE:"production",GARAGE_MIN_REVISION:"96",GARAGE_SYNC_STAGING:"enabled",GARAGE_SYNC_REVISIONS:"enabled",GARAGE_SYNC_ATTACHMENTS:"enabled"}).map(([k,v])=>text(k,v))];
const prev=[assets,manuals,...secrets,...Object.entries({FACTORY_ACCESS_AUD:aud("b"),FACTORY_ACCESS_ISSUER:issuer,FACTORY_ACCESS_DIAGNOSTICS:"true",FACTORY_BUILD_ID:sha("c")}).map(([k,v])=>text(k,v))];
const runtime={compatibility_date:"2026-11-01",usage_model:"standard",assets:{not_found_handling:"single-page-application",raw_run_worker_first:config.assets.run_worker_first}};
const version=(id,bindings)=>({id,resources:{bindings,script_runtime:runtime}});
const settings=bindings=>({bindings,compatibility_date:"2026-11-01",usage_model:"standard"}),deployment=(d,v)=>({deployments:[{id:d,versions:[{version_id:v,percentage:100}]}]});
const fixture=()=>structuredClone({config,reviewed:{workerId:"f".repeat(32),activeVersion:id("1"),activeDeployment:id("2"),previewVersion:id("3"),previewBuild:sha("c"),previewIssuer:issuer,previewAudience:aud("b"),mainSha:sha("d")},read:{worker:{id:"f".repeat(32),name:"claude-manual"},active:version(id("1"),prod),preview:version(id("3"),prev),latest:{items:[{id:id("3")}]},deployment:deployment(id("2"),id("1")),settings:settings(prev),subdomain:{enabled:true,previews_enabled:true}}});
test("ordinary code-only guard remains closed; exact reviewed separate proof explicitly inherits from active",()=>{
 const f=fixture();assert.throws(()=>verifyActiveState({...f.read,version:f.read.active}));
 const {proof,digest}=draftReconciliation(f);assert.equal(requireReviewedFresh(f,digest).reviewed.activeVersion,id("1"));
 const meta=candidateMetadata(proof,f.config,"synthetic-completion-token");
 assert.equal(meta.bindings.length,14);assert.deepEqual(meta.bindings.filter(b=>b.type==="inherit").map(b=>b.version_id),[id("1"),id("1"),id("1")]);
 assert.equal(meta.bindings.some(b=>b.name==="FACTORY_BUILD_ID"),false);assert.equal(JSON.stringify(meta).includes(id("3")),false);assert.equal(meta.compatibility_date,"2026-11-01");assert.deepEqual(meta.assets.config.run_worker_first,config.assets.run_worker_first);
});
test("changed head, route, latest, active config, preview binding, runtime, or reviewed digest fails before any upload",()=>{
 const mutations=[f=>f.read.deployment.deployments[0].versions[0].percentage=90,f=>f.read.latest.items[0].id=id("4"),f=>f.read.active.id=id("4"),f=>f.read.subdomain.previews_enabled=false,f=>f.read.preview.resources.bindings.push({name:"GARAGE_PRODUCTION_BACKUPS",type:"r2_bucket",bucket_name:"motornote-backups"}),f=>f.read.settings.bindings.find(b=>b.name==="FACTORY_BUILD_ID").text=sha("e"),f=>f.read.active.resources.bindings.find(b=>b.name==="GARAGE_MIN_REVISION").text="0",f=>f.read.preview.resources.script_runtime.usage_model="bad",f=>f.reviewed.previewAudience=aud("a")];
 for(const mutate of mutations){const f=fixture();mutate(f);assert.throws(()=>draftReconciliation(f));}
 const f=fixture(),original=draftReconciliation(f);f.reviewed.mainSha=sha("e");assert.throws(()=>requireReviewedFresh(f,original.digest));assert.throws(()=>requireReviewedFresh(f,"bad"));
});
test("undeployed candidate must preserve exact production config and old active deployment; postflight requires previews off",()=>{
 const {proof}=draftReconciliation(fixture()),v=id("4"),read={candidate:version(v,prod),latest:{items:[{id:v},{id:id("3")}]},deployment:deployment(id("2"),id("1")),settings:settings(prod),subdomain:{enabled:true,previews_enabled:true}};
 assert.equal(verifyUndeployedCandidate(proof,read),v);
 for(const mutate of [x=>x.candidate.resources.bindings.pop(),x=>x.latest.items[1].id=id("9"),x=>x.deployment.deployments[0].versions[0].version_id=v,x=>x.subdomain.previews_enabled=false,x=>x.settings.bindings.push(text("FACTORY_BUILD_ID",sha("f")))]){const changed=structuredClone(read);mutate(changed);assert.throws(()=>verifyUndeployedCandidate(proof,changed));}
 const published={version:version(v,prod),latest:{items:[{id:v}]},deployment:deployment(id("5"),v),settings:settings(prod),subdomain:{enabled:true,previews_enabled:false}};
 assert.equal(verifyReconciledPublication(proof,published,v),v);published.subdomain.previews_enabled=true;assert.throws(()=>verifyReconciledPublication(proof,published,v));
});
test("dedicated preview is a new exact origin with manual only; no inherited prod secrets or extra previews",()=>{
 const c=dedicatedPreviewConfig({...config,vars:{PRIVATE:"never-inherit"},secrets:{token:"never-inherit"}},{build:sha("c"),issuer,audience:aud("b")});
 assert.equal(c.name,dedicatedName);assert.notEqual(c.name,config.name);assert.equal(c.preview_urls,false);assert.equal(c.keep_vars,false);assert.deepEqual(c.r2_buckets,[{binding:"MANUALS",bucket_name:"motornote-manual-site"}]);assert.equal(JSON.stringify(c).includes("never-inherit"),false);assert.equal(c.previews,undefined);assert.equal(c.secrets,undefined);
 const ownerEmail="fixture@example.test",serviceTokenId=id("6"),audience=aud("b"),app={domain:dedicatedHost,aud:audience,type:"self_hosted",destinations:[{type:"public",uri:dedicatedHost}]},policies=[{decision:"allow",include:[{email:{email:ownerEmail}}]},{decision:"non_identity",include:[{service_token:{token_id:serviceTokenId}}]}];
 assert.equal(verifyDedicatedAccess(app,policies,{ownerEmail,serviceTokenId,audience}),true);
 for(const mutate of [p=>p.push({decision:"bypass"}),p=>p[0].include.push({everyone:{}}),p=>p[1].include[0].service_token.token_id=id("7")]){const x=structuredClone(policies);mutate(x);assert.throws(()=>verifyDedicatedAccess(app,x,{ownerEmail,serviceTokenId,audience}));}
 assert.throws(()=>verifyDedicatedAccess({...app,domain:"*.workers.dev"},policies,{ownerEmail,serviceTokenId,audience}));
});

test("mock transport stages a version only, rechecks exact proof after assets, and does not publish",async()=>{
 const f=fixture(),{digest}=draftReconciliation(f),calls=[],v=id("4"),transport={
  async readOnlyState(){calls.push("read");return structuredClone(f.read);},
  async stageAssets(){calls.push("assets");return "fixture-jwt";},
  async postVersion(meta){calls.push("postVersion");assert.equal(meta.bindings.filter(b=>b.type==="inherit").length,3);return {id:v};},
  async readOnlyCandidate(){calls.push("candidate");return {candidate:version(v,prod),latest:{items:[{id:v},{id:id("3")}]},deployment:deployment(id("2"),id("1")),settings:settings(prod),subdomain:{enabled:true,previews_enabled:true}};}
 };
 assert.deepEqual(await stageReviewedCandidate({config,reviewed:f.reviewed,approvedDigest:digest,transport}),{candidate:v,retainedActive:id("1"),digest});
 assert.deepEqual(calls,["read","assets","read","postVersion","candidate"]);
 calls.length=0;transport.stageAssets=async()=>{calls.push("assets");f.read.latest.items[0].id=id("9");return "fixture-jwt";};
 await assert.rejects(stageReviewedCandidate({config,reviewed:f.reviewed,approvedDigest:digest,transport}),/reviewed-versions-changed/);
 assert.deepEqual(calls,["read","assets","read"]);
});
