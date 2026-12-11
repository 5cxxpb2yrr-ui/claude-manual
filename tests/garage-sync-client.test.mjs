import test from "node:test";
import assert from "node:assert/strict";
import {planClientPull} from "../public/garage-sync-client.mjs";
const snapshot="a".repeat(64),state={vehicles:[{id:"a",name:"A"},{id:"b",name:"B"}],inventory:[],inventoryLedger:[]};
const checkpoint={sourceSnapshotId:snapshot,current:{revision:0,state,tombstones:[],applied:[]}};
const batch=(id,recordId,name,sequence=1)=>({version:1,id,sequence,reason:"Edit",reviewRequired:false,operations:[{kind:"update",collection:"vehicles",recordId,before:{id:recordId,name:recordId.toUpperCase()},after:{id:recordId,name}}]});
const page=(entries,extra={})=>({status:"delta",sourceSnapshotId:snapshot,after:0,through:entries.length,serverRevision:entries.length,next:entries.length,hasMore:false,entries,...extra});
const entry=(b,deviceId="tablet",revision=1)=>({revision,deviceId,id:b.id,baseRevision:0,batch:b});
const local={...state,vehicles:[{id:"a",name:"Local"},{id:"b",name:"B"}]};
const own=batch("own","a","Local"),other=batch("other","b","Remote");
const run=(p,extra={})=>planClientPull({checkpoint,localState:local,pending:[own],page:p,deviceId:"phone",validateState:()=>[],...extra});
test("independent remote edit and local journal survive without mutating inputs",()=>{
 const p=page([entry(other)]),before=JSON.stringify({checkpoint,local,p,own});const r=run(p);
 assert.equal(r.status,"candidate");assert.deepEqual(r.localState.vehicles.map(v=>v.name),["Local","Remote"]);
 assert.deepEqual(r.checkpoint.current.state.vehicles.map(v=>v.name),["A","Remote"]);assert.equal(r.checkpoint.current.revision,1);
 assert.deepEqual(r.pending,[own]);assert.deepEqual(r.acknowledged,[]);assert.equal(JSON.stringify({checkpoint,local,p,own}),before);
});
test("same record conflicts and unjournaled differences never produce a writable candidate",()=>{
 assert.equal(run(page([entry(batch("x","a","Remote"))])).conflict.code,"pending-local-conflict");
 assert.equal(run(page([entry(other)]),{localState:{...local,extra:"untracked"}}).conflict.code,"local-state-diverged");
 assert.equal(run(page([entry(other)]),{pending:[{...own,reviewRequired:true}]}).conflict.code,"local-restore-review");
});
test("only exact own receipts become acknowledgment candidates",()=>{
 const result=run(page([entry(own,"phone"),entry(other,"tablet",2)]));
 assert.equal(result.status,"candidate");assert.deepEqual(result.acknowledged,["own"]);assert.deepEqual(result.pending,[]);assert.equal(result.checkpoint.current.revision,2);
 assert.equal(run(page([entry({...own,reason:"changed"},"phone")])).conflict.code,"unmatched-own-receipt");
});
test("foreign baseline, gaps, invalid cursors, failed validation and empty incomplete pages are rejected",()=>{
 assert.equal(run(page([entry(other)],{sourceSnapshotId:"b".repeat(64)})).conflict.code,"invalid-delta");
 assert.equal(run(page([entry(other,"tablet",2)])).conflict.code,"invalid-delta-entry");
 assert.equal(run(page([],{through:1,serverRevision:1,hasMore:true})).conflict.code,"invalid-delta");
 assert.equal(run(page([entry(other)]),{validateState:()=>["invalid"]}).conflict.code,"local-journal-conflict");
});
