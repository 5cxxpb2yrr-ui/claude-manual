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
 assert.equal((await call(env,productionOrigin,"sync/baseline/confirm","POST")).status,400); // no registered device
 assert.equal((await call(env,productionOrigin,"sync/revisions")).status,400);
});
test("production OAuth callback stays on the production origin",async()=>{
 const r=await call({...env,GOOGLE_DRIVE_CLIENT_SECRET:"fixture".repeat(4),GOOGLE_DRIVE_ENCRYPTION_KEY:baseline},productionOrigin,"drive/connect","POST");
 assert.equal(r.status,303);
 assert.equal(new URL(r.headers.get("location")).searchParams.get("redirect_uri"),productionOrigin+"/api/garage-backup/drive/callback");
});

test("production permits only read-only confirmation of the migrated baseline",async()=>{
 const device="00000000-0000-4000-8000-000000000001",deviceKey="devices/v1/"+owner+"/"+device;
 const headKey="sync-revisions/v1/"+owner+"/head.json";
 const head={version:1,source:{snapshotId:baseline},current:{revision:2,applied:[{},{}],tombstones:[]},history:[{revision:1},{revision:2}]};
 let headReads=0,writes=0,missingAfterGate=false;
 const store={get:async key=>{
  if(key===deviceKey)return {};
  if(key.startsWith("devices/"))return null;
  assert.equal(key,headKey);headReads++;
  if(missingAfterGate&&headReads>1)return null;
  return {text:async()=>JSON.stringify(head)};
 },put:async()=>{writes++;throw Error("Production confirmation must not write");}};
 const vars={...env,GARAGE_PRODUCTION_BACKUPS:store};
 const confirm=(payload={snapshotId:baseline,confirmation:"INITIALIZE FROM THIS BACKUP"},overrides={})=>serveGarageBackup(new Request(productionOrigin+"/api/garage-backup/sync/baseline/confirm",{
  method:"POST",headers:{origin:productionOrigin,"content-type":"application/json","x-backup-device-id":device,...overrides},body:JSON.stringify(payload)
 }),vars,{identify:async()=>owner});
 const valid=await confirm();assert.equal(valid.status,200);
 assert.deepEqual(await valid.json(),{status:"already-initialized",snapshotId:baseline,revision:2});
 assert.equal((await confirm({snapshotId:"c".repeat(64),confirmation:"INITIALIZE FROM THIS BACKUP"})).status,409);
 assert.equal((await confirm({snapshotId:baseline,confirmation:""})).status,400);
 assert.equal((await confirm(undefined,{origin:previewOrigin})).status,403);
 assert.equal((await confirm(undefined,{"sec-fetch-site":"cross-site"})).status,403);
 assert.equal((await confirm(undefined,{"x-backup-device-id":"00000000-0000-4000-8000-000000000002"})).status,403);
 headReads=0;missingAfterGate=true;
 assert.equal((await confirm()).status,503);
 assert.equal(writes,0);
});
