import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {productionCandidate,rehearseRelease} from "../garage-production-release.mjs";
import {serveGarageBackup} from "../garage-backup-gateway.mjs";
import {productionOrigin,previewOrigin} from "../garage-environment.mjs";

const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8").replace(/^\s*\/\/.*$/gm,""));
const baseline="a".repeat(64),owner="b".repeat(64);
const audit={status:"server-copy-verified",revision:2,receipts:2,requiredDestinationObjects:4,verifiedDestinationObjects:4,baseline};
const candidate=productionCandidate(config,audit);
const bucket={get:async key=>{
 assert.equal(key,"sync-revisions/v1/"+owner+"/head.json");
 return {text:async()=>JSON.stringify({version:1,source:{snapshotId:baseline},current:{revision:2,applied:[{},{}],tombstones:[]},history:[{revision:1},{revision:2}]})};
}};
const env={...candidate.vars,GARAGE_PRODUCTION_BACKUPS:bucket};
const call=(vars,origin=productionOrigin,path="status",method="GET")=>serveGarageBackup(
 new Request(origin+"/api/garage-backup/"+path,{method,headers:{origin}}),vars,{identify:async()=>owner});

test("candidate requires verified complete copy and keeps live config unmodified",()=>{
 for(const change of [{status:"review-needed-before-copy"},{verifiedDestinationObjects:3},{receipts:1},{baseline:""}])
  assert.throws(()=>productionCandidate(config,{...audit,...change}));
 assert.equal(config.r2_buckets.length,1);
 assert.equal(candidate.r2_buckets[1].bucket_name,"motornote-backups");
});
test("rehearsal refuses missing device journals before accessing data",async()=>{
 const source={list:async()=>({objects:["one","two"].map(id=>({key:"devices/v1/"+owner+"/"+id}))})};
 assert.equal((await rehearseRelease({source,owner,deviceChecks:[{id:"one"}]})).code,"incomplete-device-evidence");
});
test("production requires exact origin, dedicated binding and migrated owner history",async()=>{
 for(const vars of [{},{...env,GARAGE_BACKUPS:bucket},{...env,GARAGE_MIN_REVISION:"3"},{...env,GARAGE_BASELINE_SHA256:owner},{...env,GARAGE_PRODUCTION_BACKUPS:{get:async()=>null}}])
  assert.equal((await call(vars)).status,503);
 for(const origin of [previewOrigin,productionOrigin+":8443","https://alias-claude-manual.phillipstg.workers.dev"])
  assert.equal((await call(env,origin)).status,503);
 assert.equal((await (await call(env)).json()).environment,"production");
 assert.equal((await call(env,productionOrigin,"sync/baseline/confirm","POST")).status,409);
 assert.equal((await call(env,productionOrigin,"sync/revisions")).status,400);
});
test("production OAuth callback stays on the production origin",async()=>{
 const r=await call({...env,GOOGLE_DRIVE_CLIENT_SECRET:"fixture".repeat(4),GOOGLE_DRIVE_ENCRYPTION_KEY:baseline},productionOrigin,"drive/connect","POST");
 assert.equal(r.status,303);
 assert.equal(new URL(r.headers.get("location")).searchParams.get("redirect_uri"),productionOrigin+"/api/garage-backup/drive/callback");
});
