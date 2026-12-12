import {readRevision} from "../garage-sync-persistence.mjs";
import {createDocumentCodec} from "../public/garage-sync-document-codec.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {serveGarageBackup} from "../garage-backup-gateway.mjs";
import {initializeRevision} from "../garage-sync-persistence.mjs";
import {validateSyncState} from "../garage-sync-validator.mjs";
import {createHash} from "node:crypto";
const user="a".repeat(64),other="b".repeat(64),device="12345678-1234-4234-8234-123456789abc",id="87654321-4321-4321-8321-abcdef123456";
const origin="https://motornote-preview.phillipstg.workers.dev",base=origin+"/api/garage-backup/sync/";
const state={vehicles:[{id:"v",name:"Car"}],inventory:[],inventoryLedger:[]};
const operation={version:1,id,sequence:1,reason:"Edit",createdAt:"2026-12-10T21:55:00Z",reviewRequired:false,operations:[{collection:"vehicles",kind:"update",recordId:"v",before:{id:"v",name:"Car"},after:{id:"v",name:"Scion"}}]};
const body=JSON.stringify(operation),checksum=createHash("sha256").update(body).digest("hex");
function harness(){
 const data=new Map([["devices/v1/"+user+"/"+device,{}]]);let n=0;
 const bucket={async get(k){return data.get(k)||null;},async put(k,bytes,{onlyIf}){
 const old=data.get(k);if(onlyIf.etagDoesNotMatch==="*"&&old)return null;if(onlyIf.etagMatches&&old?.etag!==onlyIf.etagMatches)return null;
 const b=bytes.slice(),etag=String(++n);data.set(k,{etag,size:b.length,text:async()=>new TextDecoder().decode(b),arrayBuffer:async()=>b.buffer.slice(0)});return {etag};
 }};
 const env={GARAGE_BACKUPS:bucket,GARAGE_SYNC_STAGING:"enabled",GARAGE_SYNC_REVISIONS:"enabled"};
 const call=(path,input,principal=user,extra={})=>serveGarageBackup(new Request(base+path,{method:input===undefined?"GET":"POST",...(input===undefined?{}:{body:typeof input==="string"?input:JSON.stringify(input)}),headers:{"x-backup-device-id":device,origin,"content-type":"application/json","x-sync-sha256":checksum,...extra}}),env,{identify:async()=>principal});
 return {call,bucket,env};
}
const commit={id,checksum,baseRevision:0};
test("revision endpoints remain opt-in, isolated, and same-origin",async()=>{
 const h=harness();delete h.env.GARAGE_SYNC_REVISIONS;assert.equal((await h.call("revisions")).status,503);h.env.GARAGE_SYNC_REVISIONS="enabled";
 assert.equal((await h.call("revisions",undefined,other)).status,403);
 assert.equal((await h.call("commit",commit,user,{origin:"https://other.test"})).status,403);
 assert.equal((await h.call("commit",commit)).status,404);
});
test("staged data is acknowledged only after explicit baseline and durable commit",async()=>{
 const h=harness();assert.equal((await h.call("batches",body)).status,201);
 assert.equal((await h.call("commit",commit)).status,409);
 assert.equal((await (await h.call("revisions")).json()).initialized,false);
 await initializeRevision(h.bucket,user,state,validateSyncState);
 assert.equal((await h.call("commit",{...commit,checksum:"0".repeat(64)})).status,409);
 const first=await (await h.call("commit",commit)).json();assert.equal(first.applied,true);assert.equal(first.status,"committed");
 const retry=await (await h.call("commit",commit)).json();assert.equal(retry.status,"duplicate");assert.equal(retry.applied,true);
 assert.equal((await (await h.call("revisions")).json()).revision,1);
});
test("server validation rejects unjournaled or negative inventory and duplicate records",()=>{
 assert.deepEqual(validateSyncState(state),[]);
 assert.ok(validateSyncState({...state,inventory:[{id:"p",quantity:1}]}).length);
 assert.ok(validateSyncState({...state,inventory:[{id:"p",quantity:-1}]}).length);
 assert.ok(validateSyncState({...state,vehicles:[{id:"v"},{id:"v"}]}).length);
});

test("reviewed immutable backup initializes exactly once and keeps source provenance",async()=>{
 const h=harness();
 const full={schemaVersion:9,maintenanceSetupVersion:1,vehicles:[{id:"v",name:"Car"}],logs:[],projects:[],inventory:[],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[]};
 const save=async s=>{const b=new TextEncoder().encode(JSON.stringify(s)),id=createHash("sha256").update(b).digest("hex");await h.bucket.put("v1/"+user+"/"+id,b,{onlyIf:{etagDoesNotMatch:"*"}});return id;};
 const snapshotId=await save(full),otherId=await save({...full,vehicles:[{id:"v",name:"Other"}]});
 const review=await h.call("baseline/review?snapshotId="+snapshotId);assert.equal(review.status,200);
 const report=await review.json();assert.equal(report.report.counts.vehicles,1);assert.equal(report.state,undefined);
 assert.equal((await (await h.call("revisions")).json()).initialized,false);
 assert.equal((await h.call("baseline/confirm",{snapshotId})).status,400);
 const confirmed={snapshotId,confirmation:"INITIALIZE FROM THIS BACKUP"};
 assert.equal((await h.call("baseline/confirm",confirmed,user,{origin:"https://other.test"})).status,403);
 assert.equal((await h.call("baseline/confirm",confirmed,other)).status,403);
 assert.equal((await h.call("baseline/confirm",confirmed)).status,201);
 assert.equal((await h.call("baseline/confirm",confirmed)).status,200);
 assert.equal((await h.call("baseline/confirm",{...confirmed,snapshotId:otherId})).status,409);
 assert.equal((await (await h.call("revisions")).json()).revision,0);
 assert.equal((await h.call("batches",body)).status,201);
 assert.equal((await h.call("commit",commit)).status,200);
 assert.equal((await h.call("baseline/confirm",confirmed)).status,200);
});

test("incremental pull is ordered, bounded, device-isolated and pins its target across new commits",async()=>{
 const h=harness();
 assert.equal((await h.call("delta?after=0")).status,409);
 await initializeRevision(h.bucket,user,{...state,vehicles:[{id:"v",name:"Car"},{id:"w",name:"Truck"}]},validateSyncState);
 const send=async(op,baseRevision=0)=>{const raw=JSON.stringify(op),sum=createHash("sha256").update(raw).digest("hex");assert.equal((await h.call("batches",raw,user,{"x-sync-sha256":sum})).status,201);assert.equal((await h.call("commit",{id:op.id,checksum:sum,baseRevision})).status,200);};
 await send(operation);
 const second={...operation,id:"87654321-4321-4321-8321-abcdef123457",sequence:2,operations:[{kind:"delete",collection:"vehicles",recordId:"w",before:{id:"w",name:"Truck"}}]};
 await send(second);
 assert.equal((await h.call("delta?after=0",undefined,other)).status,403);
 assert.equal((await h.call("delta?after=3")).status,400);
 assert.equal((await h.call("delta?after=0&limit=26")).status,400);
 assert.equal((await h.call("delta?after=0&through=1.5")).status,400);
 const first=await (await h.call("delta?after=0&limit=1")).json();
 assert.equal(first.through,2);assert.equal(first.next,1);assert.equal(first.hasMore,true);assert.deepEqual(first.entries[0].batch,operation);
 await send({...operation,id:"87654321-4321-4321-8321-abcdef123458",sequence:3,operations:[{kind:"create",collection:"vehicles",recordId:"x",after:{id:"x",name:"New"}}]},2);
 const next=await (await h.call("delta?after=1&through=2&limit=1")).json();
 assert.equal(next.serverRevision,3);assert.equal(next.next,2);assert.equal(next.hasMore,false);assert.deepEqual(next.entries[0].batch,second);
 const tail=await (await h.call("delta?after=2")).json();assert.equal(tail.entries[0].revision,3);
 const empty=await (await h.call("delta?after=3")).json();assert.deepEqual(empty.entries,[]);assert.equal(empty.next,3);
});

 test("baseline review accepts real vehicle reminder storage on the Worker",async()=>{
 const h=harness(),vehicles=[{id:"v",name:"Car",motorNoteRemindersV1:[]}];
 const full={schemaVersion:9,maintenanceSetupVersion:2,vehicles,logs:[],projects:[],inventory:[],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[]};
 const bytes=new TextEncoder().encode(JSON.stringify(full)),snapshotId=createHash("sha256").update(bytes).digest("hex");
 await h.bucket.put("v1/"+user+"/"+snapshotId,bytes,{onlyIf:{etagDoesNotMatch:"*"}});
 const review=await h.call("baseline/review?snapshotId="+snapshotId);assert.equal(review.status,200);assert.equal((await review.json()).report.reminderCount,0);
 const confirm=await h.call("baseline/confirm",{snapshotId,confirmation:"INITIALIZE FROM THIS BACKUP"});assert.equal(confirm.status,201);
 });

test("document-heavy portable backup above legacy 8 MiB limit initializes and synchronizes without dropping source bytes",async()=>{
 const h=harness(),raw=Buffer.alloc(7*1024*1024,65),sha256=createHash("sha256").update(raw).digest("hex"),text="Document-heavy fixture",textHash=createHash("sha256").update(text).digest("hex");
 const full={schemaVersion:9,maintenanceSetupVersion:2,vehicles:[{id:"v",name:"Car"}],logs:[],projects:[],inventory:[],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[],sourceDocuments:[{id:"document-"+sha256,textHash,text,kind:"invoice",links:[{kind:"part",id:"fixture",label:"Part"}],source:{sha256,name:"fixture.pdf",type:"application/pdf",size:raw.length,base64:raw.toString("base64")}}]};
 const bytes=new TextEncoder().encode(JSON.stringify(full)),snapshotId=createHash("sha256").update(bytes).digest("hex");assert.ok(bytes.length>8*1024*1024&&bytes.length<16*1024*1024);
 await h.bucket.put("v1/"+user+"/"+snapshotId,bytes,{onlyIf:{etagDoesNotMatch:"*"}});
 const review=await h.call("baseline/review?snapshotId="+snapshotId);assert.equal(review.status,200);const report=await review.json();assert.equal(report.report.backupBytes,bytes.length);assert.ok(report.report.normalizedBytes>8*1024*1024);
 const confirm=await h.call("baseline/confirm",{snapshotId,confirmation:"INITIALIZE FROM THIS BACKUP"});assert.equal(confirm.status,201);
 assert.equal((await h.call("batches",body)).status,201);assert.equal((await h.call("commit",commit)).status,200);
 const revision=await h.bucket.get("sync-revisions/v1/"+user+"/head.json");const saved=JSON.parse(await revision.text());assert.equal(saved.current.revision,1);assert.equal(saved.current.state.sourceDocuments[0].source.syncFileRef,1);assert.equal(saved.current.state.sourceDocuments[0].source.base64,undefined);assert.ok(revision.size<1024*1024);assert.equal((await readRevision(h.bucket,user)).current.state.sourceDocuments[0].source.base64,full.sourceDocuments[0].source.base64);
 const delta=await (await h.call("delta?after=0")).json();assert.equal(delta.next,1);assert.deepEqual(delta.entries[0].batch,operation);
 const stored=await h.bucket.get("v1/"+user+"/"+snapshotId);assert.equal(createHash("sha256").update(Buffer.from(await stored.arrayBuffer())).digest("hex"),snapshotId);
});

test("large source document uploads once, stages small metadata, and returns verified delta references",async()=>{
 const h=harness();h.env.GARAGE_SYNC_ATTACHMENTS="enabled";await initializeRevision(h.bucket,user,state,validateSyncState);
 const raw=Buffer.alloc(2*1024*1024,77),sha256=createHash("sha256").update(raw).digest("hex"),source={sha256,size:raw.length,type:"application/pdf",name:"fixture.pdf",base64:raw.toString("base64")};
 const doc={id:"document-"+sha256,text:"Fixture",textHash:createHash("sha256").update("Fixture").digest("hex"),kind:"invoice",links:[{kind:"part",id:"fixture",label:"Part"}],source};
 const op={...operation,operations:[{kind:"create",collection:"sourceDocuments",recordId:doc.id,after:doc}]};
 const binary=(method,principal=user)=>serveGarageBackup(new Request(base+"attachments/"+sha256,{method,headers:{origin,"x-backup-device-id":device,...(method==="POST"?{"content-type":"application/octet-stream","x-sync-sha256":sha256}:{})},...(method==="POST"?{body:raw}:{})}),h.env,{identify:async()=>principal});
 const codec=createDocumentCodec({upload:async()=>({sha256,size:raw.length}),download:async()=>{const response=await binary("GET");assert.equal(response.status,200);return response.arrayBuffer();}});
 const wire=await codec.encodeBatch(op),payload=JSON.stringify(wire),sum=createHash("sha256").update(payload).digest("hex");assert.ok(payload.length<4096);
 assert.equal((await h.call("batches",payload,user,{"x-sync-sha256":sum})).status,201);
 assert.equal((await h.call("commit",{id,checksum:sum,baseRevision:0})).status,409);
 assert.equal((await (await h.call("revisions")).json()).revision,0);
 assert.equal((await binary("POST")).status,201);assert.equal((await binary("POST")).status,200);assert.equal((await binary("GET",other)).status,403);
 assert.equal((await h.call("commit",{id,checksum:sum,baseRevision:0})).status,200);
 assert.equal((await h.call("commit",{id,checksum:sum,baseRevision:0})).status,200);
 const delta=await (await h.call("delta?after=0&documentWire=1")).json();assert.equal(delta.documentWire,1);assert.ok(JSON.stringify(delta).length<4096);
 const receiver=createDocumentCodec({download:async()=>{const response=await binary("GET");return response.arrayBuffer();}});
 assert.deepEqual(await receiver.decodeBatch(delta.entries[0].batch),op);
 assert.equal((await readRevision(h.bucket,user)).current.state.sourceDocuments[0].source.base64,source.base64);
 const head=await h.bucket.get("sync-revisions/v1/"+user+"/head.json");assert.ok(head.size<8192);
 const invalid=createDocumentCodec({download:async()=>new Uint8Array(raw.length)});await assert.rejects(invalid.decodeBatch(delta.entries[0].batch),/checksum/);
});
