import test from "node:test";
import assert from "node:assert/strict";
import {reviewSyncPage,describeConflicts} from "../public/garage-sync-review.mjs";
const sourceSnapshotId="a".repeat(64),state={vehicles:[{id:"v",name:"Car"}],inventory:[],inventoryLedger:[]};
const checkpoint={sourceSnapshotId,current:{revision:0,state,tombstones:[],applied:[]}};
const make=(id,name)=>({version:1,id,sequence:1,reviewRequired:false,reason:"Edit",operations:[{kind:"update",collection:"vehicles",recordId:"v",before:state.vehicles[0],after:{id:"v",name}}]});
const own=make("own","Local"),remote=make("remote","Server"),localState={...state,vehicles:[{id:"v",name:"Local"}]};
const page={status:"delta",sourceSnapshotId,after:0,through:1,serverRevision:1,next:1,hasMore:false,entries:[{revision:1,id:"remote",baseRevision:0,deviceId:"tablet",batch:remote}]};
test("conflict review shows local and remote values and never mutates source",()=>{
 const input={checkpoint,localState,pending:[own],page,deviceId:"phone"},before=JSON.stringify(input);
 const result=reviewSyncPage(input);assert.equal(result.status,"review-required");assert.equal(result.code,"pending-local-conflict");assert.deepEqual(result.rows[0].fields,[{name:"name",local:"Local",server:"Server"}]);assert.equal(JSON.stringify(input),before);
});
test("inventory conflicts are protected and attachment content is never included in display",()=>{
 const op={kind:"update",collection:"inventory",recordId:"p",after:{id:"p",quantity:1,attachments:[{data:"PRIVATE"}]}};
 const rows=describeConflicts({localState:{inventory:[{id:"p",quantity:2}]},pending:[{operations:[op]}],page:{entries:[{revision:1,deviceId:"tablet",batch:{operations:[op]}}]},deviceId:"phone"});
 assert.equal(rows[0].protected,true);assert.equal(rows[0].otherChanges,1);assert.ok(!JSON.stringify(rows).includes("PRIVATE"));
});
test("compatible page is advisory only",()=>{
 const result=reviewSyncPage({checkpoint,localState:state,pending:[],page,deviceId:"phone"});assert.equal(result.status,"compatible");assert.equal(result.revision,1);assert.deepEqual(result.rows,[]);
});


test("local divergence review exposes collection counts without exposing saved record contents",()=>{
 const result=reviewSyncPage({checkpoint,localState:{...localState,logs:[{id:"private",notes:"PRIVATE-CONTENT"}]},pending:[own],page,deviceId:"phone"});assert.equal(result.code,"local-state-diverged");assert.equal(result.differences[0].field,"logs");assert.ok(!JSON.stringify(result.differences).includes("PRIVATE-CONTENT"));
});


test("review exposes stale local journal diagnostics without a writable candidate",()=>{
 const stale={...own,sequence:3,operations:[{...own.operations[0],before:{id:"v",name:"Private old name"}}]};const result=reviewSyncPage({checkpoint,localState,pending:[stale],page,deviceId:"phone"});assert.equal(result.code,"local-journal-conflict");assert.equal(result.reason,"stale-record");assert.equal(result.diagnostic.sequence,3);assert.equal(result.diagnostic.recordId,"v");assert.deepEqual(result.diagnostic.fields,["name"]);assert.ok(!JSON.stringify(result.diagnostic).includes("Private old name"));
});
