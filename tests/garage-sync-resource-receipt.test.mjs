import test from "node:test";
import assert from "node:assert/strict";
import {readDelta} from "../garage-sync-delta.mjs";
import {planReconciliation} from "../public/garage-sync-reconcile.mjs";
import {createStoredDocumentCodec} from "../garage-sync-document-store.mjs";
import {persistRevision} from "../garage-sync-persistence.mjs";
const owner="a".repeat(64),baseline="b".repeat(64),device="fixture",key="sync-revisions/v1/"+owner+"/head.json";
function fixture(){
 const applied=[],history=[];
 for(let i=1;i<=40;i++){
  const id="receipt-"+i,batch={version:1,id,sequence:i,reason:"Saved fixture",reviewRequired:false,createdAt:"2026-12-25T00:00:00Z",operations:[{kind:"create",collection:"logs",recordId:"l"+i,after:{id:"l"+i,notes:"x".repeat(40000)}}]};
  applied.push({revision:i,deviceId:device,id,baseRevision:i-1,batch});history.push({revision:i,deviceId:device,batchId:id,baseRevision:i-1});
 }
 const state={vehicles:[{id:"v",name:"Fixture"}],inventory:[],inventoryLedger:[],logs:applied.map(r=>r.batch.operations[0].after),vendorOrders:[{id:"large-order",legacyReceipt:"x".repeat(6500000)}]};
 let bytes=new TextEncoder().encode(JSON.stringify({version:1,source:{snapshotId:baseline},current:{revision:40,state,tombstones:[],applied},history})),etag="legacy",meta={},gets=0,heads=0;
 const bucket={head:async k=>{assert.equal(k,key);heads++;return {etag,size:bytes.length,customMetadata:meta};},get:async k=>{assert.equal(k,key);gets++;return {etag,size:bytes.length,text:async()=>new TextDecoder().decode(bytes),arrayBuffer:async()=>bytes.buffer.slice(0)};},put:async(k,value,options)=>{assert.equal(k,key);if(options.onlyIf.etagMatches!==etag)return null;bytes=Uint8Array.from(value);etag="next-"+(gets+heads);meta=options.customMetadata;return {etag};}};
 const batch={version:1,id:"next",sequence:41,reason:"Add log",reviewRequired:false,createdAt:"2026-12-25T00:00:00Z",operations:[{kind:"create",collection:"logs",recordId:"l41",after:{id:"l41"}}]};
 return {bucket,batch,gets:()=>gets,heads:()=>heads,metadata:()=>meta,corruptMetadata:()=>{meta={...meta,syncAppliedCount:"bad"};},size:()=>bytes.length,read:()=>JSON.parse(new TextDecoder().decode(bytes))};
}
test("legacy 40-receipt large head fallback, native CAS metadata and exact stored contiguous receipt",async()=>{
 const f=fixture();assert.ok(f.size()>8*1024*1024);
 const legacy=await readDelta(f.bucket,owner,{after:40,documentWire:true});assert.equal(legacy.status,"delta");assert.equal(f.gets(),1);
 const commit=await persistRevision(f.bucket,owner,f.batch,{deviceId:device,baseRevision:40,validateState:()=>[],returnReceiptPage:true});
 assert.equal(commit.status,"committed");assert.equal(commit.revision,41);
 const page=await readDelta(f.bucket,owner,{after:40,documentWire:true});assert.deepEqual(commit.receiptPage,page);
 assert.deepEqual(f.metadata(),{syncHeadMetadata:"1",syncRevision:"41",syncSourceSnapshotId:baseline,syncHistoryCount:"41",syncAppliedCount:"41"});
 const before=f.gets(),empty=await readDelta(f.bucket,owner,{after:41,documentWire:true});assert.deepEqual(empty,{status:"delta",sourceSnapshotId:baseline,after:41,through:41,serverRevision:41,next:41,hasMore:false,entries:[],documentWire:1});assert.equal(f.gets(),before,"empty delta does not read large body");
 f.corruptMetadata();assert.equal((await readDelta(f.bucket,owner,{after:41})).status,"delta");assert.equal(f.gets(),before+1);
 const duplicate=await persistRevision(f.bucket,owner,f.batch,{deviceId:device,baseRevision:40,validateState:()=>[],returnReceiptPage:true});assert.equal(duplicate.status,"duplicate");assert.equal(duplicate.receiptPage,undefined);
 const stale={...f.batch,id:"stale",sequence:42,operations:[{kind:"create",collection:"logs",recordId:"l42",after:{id:"l42"}}]};
 const concurrent=await persistRevision(f.bucket,owner,stale,{deviceId:device,baseRevision:40,validateState:()=>[],returnReceiptPage:true});assert.equal(concurrent.status,"committed");assert.equal(concurrent.receiptPage,undefined);
});

test("owned server planner matches deep-copy candidate on a >9MB head and preserves original rows",()=>{
 const f=fixture(), current=f.read().current, opts={deviceId:device,baseRevision:40,validateState:()=>[]};
 const a=performance.now(),normal=planReconciliation(current,f.batch,opts),b=performance.now(),fast=planReconciliation(current,f.batch,{...opts,ownedInput:true}),end=performance.now();
 assert.deepEqual(fast,normal);assert.equal(current.state.logs.length,40);assert.equal(current.applied.length,40);
 assert.equal(fast.next.state.vendorOrders,current.state.vendorOrders);
 assert.equal(fast.next.applied[0],current.applied[0]);
 assert.notEqual(fast.next.state.logs,current.state.logs);
 console.log("Synthetic large-head candidate planning ms", {deepCopy:b-a,owned:end-b});
});
test("large-head CAS retains every prior receipt and unchanged data",async()=>{
 const f=fixture(),prior=f.read();
 const result=await persistRevision(f.bucket,owner,f.batch,{deviceId:device,baseRevision:40,validateState:()=>[],compactUnchangedDocuments:true,returnReceiptPage:true});
 assert.equal(result.status,"committed");const next=f.read();
 assert.deepEqual(next.current.applied.slice(0,-1),prior.current.applied);
 assert.deepEqual(next.current.state.vendorOrders,prior.current.state.vendorOrders);
 assert.deepEqual(next.history.slice(0,-1),prior.history);
});
test("native R2 digest verifies exact immutable original, legacy fallback still hashes body",async()=>{
 const bytes=new TextEncoder().encode("original"),digest=await crypto.subtle.digest("SHA-256",bytes),sha=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
 const state={sourceDocuments:[{id:"document",source:{sha256:sha,size:bytes.length,type:"text/plain",name:"fixture",syncFileRef:1}}]};
 let checksum=digest,gets=0;
 const bucket={head:async()=>({size:bytes.length,checksums:checksum?{sha256:checksum}:{}}),get:async()=>{gets++;return {size:bytes.length,arrayBuffer:async()=>bytes.buffer};}};
 await createStoredDocumentCodec(bucket,owner).verifyCompactState(state);assert.equal(gets,0);
 checksum=new Uint8Array(32).buffer;
 await assert.rejects(createStoredDocumentCodec(bucket,owner).verifyCompactState(state),/integrity/);assert.equal(gets,0);
 checksum=null;await createStoredDocumentCodec(bucket,owner).verifyCompactState(state);assert.equal(gets,1);
});

test("compact wire verifies before and after originals, legacy inline stays on full path",async()=>{
 const bytes=new TextEncoder().encode("verified"),digest=await crypto.subtle.digest("SHA-256",bytes),sha=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
 const source={sha256:sha,size:bytes.length,type:"text/plain",name:"original",syncFileRef:1};
 let heads=0;const codec=createStoredDocumentCodec({head:async()=>{heads++;return {size:bytes.length,checksums:{sha256:digest}};}},owner);
 const batch={operations:[{kind:"update",collection:"sourceDocuments",before:{id:"doc",source},after:{id:"doc",source:{...source,name:"same original"}}}]};
 assert.equal(await codec.verifyCompactBatch(batch),true);assert.equal(heads,1);
 const legacy={operations:[{kind:"create",collection:"sourceDocuments",after:{id:"old",source:{sha256:sha,size:bytes.length,type:"text/plain",name:"old",base64:"dmVyaWZpZWQ="}}}]};
 assert.equal(await codec.verifyCompactBatch(legacy),false);assert.equal(heads,1);
 const invalid={operations:[{kind:"delete",collection:"sourceDocuments",before:{id:"bad",source:{...source,sha256:"f".repeat(64)}}}]};
 await assert.rejects(codec.verifyCompactBatch(invalid),/integrity/);
});
