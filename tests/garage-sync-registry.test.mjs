import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {serveGarageBackup} from "../garage-backup-gateway.mjs";
const owner="a".repeat(64),other="b".repeat(64),device="12345678-1234-4234-8234-123456789abc",id="87654321-4321-4321-8321-abcdef123456";
const origin="https://motornote-preview.phillipstg.workers.dev",base=origin+"/api/garage-backup/sync/batches";
const batch={version:1,id,sequence:1,reason:"Inventory change",createdAt:"2026-12-10T21:55:00Z",reviewRequired:false,operations:[{collection:"inventory",kind:"delete",recordId:"p",before:{id:"p",quantity:2}}]};
function harness(){
 const map=new Map();map.set("devices/v1/"+owner+"/"+device,{});
 let writes=0;
 const bucket={async get(k){return map.get(k)||null;},async put(k,bytes,opts){assert.equal(opts.onlyIf.etagDoesNotMatch,"*");assert.equal(opts.sha256,createHash("sha256").update(bytes).digest("hex"));if(map.has(k))return null;writes++;const data=bytes.slice();map.set(k,{key:k,size:data.length,customMetadata:opts.customMetadata,uploaded:new Date(),arrayBuffer:async()=>data.buffer.slice(0)});return {};},async list({prefix}){return {objects:[...map.entries()].filter(([k])=>k.startsWith(prefix)).map(([,v])=>v),truncated:false};}};
 const env={GARAGE_BACKUPS:bucket,GARAGE_SYNC_STAGING:"enabled"};
 const call=(r,user=owner)=>serveGarageBackup(r,env,{identify:async()=>user});
 return {call,env,map,writes:()=>writes};
}
function post(b=batch,headers={}){const body=JSON.stringify(b);return new Request(base,{method:"POST",body,headers:{origin,"content-type":"application/json","x-backup-device-id":device,"x-sync-sha256":createHash("sha256").update(body).digest("hex"),...headers}});}
function get(){return new Request(base,{headers:{"x-backup-device-id":device}});}
test("staging is disabled by default and rejects unauthorized or cross-origin uploads",async()=>{
 const h=harness();delete h.env.GARAGE_SYNC_STAGING;assert.equal((await h.call(post())).status,503);h.env.GARAGE_SYNC_STAGING="enabled";
 assert.equal((await h.call(post(),null)).status,403);assert.equal((await h.call(post(),other)).status,403);assert.equal((await h.call(post(batch,{origin:"https://other.test"}))).status,403);
 assert.equal((await h.call(post(batch,{"x-sync-sha256":"bad"}))).status,400);assert.equal(h.writes(),0);
});
test("immutable staging retains deletes, accepts exact retries and rejects changed operation IDs",async()=>{
 const h=harness(),first=await h.call(post());assert.equal(first.status,201);assert.equal((await first.json()).applied,false);
 assert.equal((await h.call(post())).status,200);assert.equal((await h.call(post({...batch,sequence:2}))).status,409);assert.equal(h.writes(),1);
 const list=await (await h.call(get())).json();assert.equal(list.items.length,1);assert.equal(list.items[0].id,id);assert.equal(list.applied,false);
 assert.equal((await h.call(get(),other)).status,403);
 const snapshots=await (await h.call(new Request(origin+"/api/garage-backup/snapshots"))).json();assert.deepEqual(snapshots.items,[]);
});
test("restore and malformed operations cannot enter staging",async()=>{
 const h=harness();for(const b of [{...batch,reviewRequired:true},{...batch,reason:"Backup recovery"},{...batch,operations:[{kind:"delete",collection:"inventory",recordId:"different",before:{id:"p"}}]},{...batch,sequence:0}])assert.equal((await h.call(post(b))).status,400);
 assert.equal(h.writes(),0);
});
