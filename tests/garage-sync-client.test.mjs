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


test("prepend journal replay proves the exact local layout without rewriting server replay rules",()=>{
 const start={...state,logs:[{id:"old",serviceType:"Old service"}]},cp={...checkpoint,current:{...checkpoint.current,state:start}};
 const fresh={id:"new",serviceType:"New service"},b={version:1,id:"prepend",sequence:1,reason:"Service recorded",reviewRequired:false,operations:[{kind:"create",collection:"logs",recordId:"new",after:fresh},{kind:"order",collection:"logs",before:["old"],after:["new","old"]}]};
 const localState={...start,logs:[fresh,...start.logs]},input={checkpoint:cp,localState,pending:[b],page:page([]),deviceId:"phone",validateState:()=>[]};
 const before=JSON.stringify(input),r=planClientPull(input);assert.equal(r.status,"candidate");assert.deepEqual(r.pending,[b]);assert.equal(r.localState.logs.length,2);assert.equal(JSON.stringify(input),before);
 const changed=planClientPull({...input,localState:{...localState,logs:[{...fresh,serviceType:"Unjournaled edit"},...start.logs]}});assert.equal(changed.conflict.code,"local-state-diverged");assert.deepEqual(changed.conflict.differences,[{field:"logs",kind:"collection",localCount:2,replayedCount:2,localOnly:0,replayOnly:0,changed:1,orderDiffers:false}]);
 const reordered=planClientPull({...input,localState:{...localState,logs:[fresh,{id:"untracked",serviceType:"Private record"}]}});assert.equal(reordered.conflict.code,"local-state-diverged");assert.equal(reordered.conflict.differences[0].localOnly,1);assert.equal(reordered.conflict.differences[0].replayOnly,1);assert.ok(!JSON.stringify(reordered).includes("Private record"));
 const acknowledged=planClientPull({...input,page:page([entry(b,"phone")])});assert.equal(acknowledged.status,"candidate");assert.deepEqual(acknowledged.acknowledged,["prepend"]);assert.deepEqual(acknowledged.checkpoint.current.state.logs.map(x=>x.id),["old","new"]);
});


test("stale local journal reports the first batch and changed field names without record contents",()=>{
 const stale={...own,sequence:6,operations:[{...own.operations[0],before:{id:"a",name:"Earlier private name",notes:"PRIVATE-CONTENT"}}]};
 const input={checkpoint,localState:local,pending:[stale],page:page([]),deviceId:"phone",validateState:()=>[]},before=JSON.stringify(input);
 const result=planClientPull(input);assert.equal(result.status,"review-required");assert.equal(result.conflict.code,"local-journal-conflict");assert.equal(result.conflict.reason,"stale-record");assert.deepEqual(result.conflict.diagnostic,{sequence:6,revision:0,collection:"vehicles",recordId:"a",operation:"update",fields:["name","notes"],recordPresent:true,protected:false});assert.equal(JSON.stringify(input),before);assert.ok(!JSON.stringify(result).includes("PRIVATE-CONTENT"));
});


test("inventory quantity conflict reports only stock balances and never accepts a different numeric count",()=>{
 const start={...state,inventory:[{id:"p",quantity:2,description:"PRIVATE-CONTENT"}],inventoryLedger:[{id:"l",itemId:"p",after:{onHand:2,reserved:0}}]},cp={...checkpoint,current:{...checkpoint.current,state:start}};
 const op={kind:"update",collection:"inventory",recordId:"p",before:{...start.inventory[0],quantity:3},after:{...start.inventory[0],quantity:1}};
 const pending=[{...own,operations:[op]}],localState={...start,inventory:[op.after]},input={checkpoint:cp,localState,pending,page:page([]),deviceId:"phone",validateState:()=>[]};
 const before=JSON.stringify(input),result=planClientPull(input);assert.equal(result.conflict.reason,"stale-record");assert.equal(result.conflict.diagnostic.quantityEvidence.replayed.value,2);assert.equal(result.conflict.diagnostic.quantityEvidence.expected.value,3);assert.equal(result.conflict.diagnostic.quantityEvidence.operationAfter.value,1);assert.equal(result.conflict.diagnostic.quantityEvidence.saved.value,1);assert.equal(result.conflict.diagnostic.quantityEvidence.savedLedger.onHand.value,2);assert.ok(!JSON.stringify(result).includes("PRIVATE-CONTENT"));assert.equal(JSON.stringify(input),before);
});

test("only omitted and empty optional source-document collections compare equally",async()=>{
 const {comparableSyncState}=await import("../public/garage-sync-client.mjs");
 const {sameSyncState}=await import("../public/garage-sync-session.mjs");
 const base={vehicles:[],logs:[],inventory:[],inventoryLedger:[]};
 assert.deepEqual(comparableSyncState({...base,sourceDocuments:[]}),comparableSyncState(base));
 assert.equal(sameSyncState(base,{...base,sourceDocuments:[]}),true);
 for(const sourceDocuments of [null,{},[{id:"doc"}]])assert.equal(sameSyncState(base,{...base,sourceDocuments}),false);
 assert.equal(sameSyncState(base,{...base,vendorOrders:[]}),false);
 const cp={...checkpoint,current:{...checkpoint.current,state:{...state,sourceDocuments:[]}}};
 const candidate=planClientPull({checkpoint:cp,localState:state,pending:[],page:page([]),deviceId:"phone",validateState:()=>[]});assert.equal(candidate.status,"candidate");
 const nonempty={...cp,current:{...cp.current,state:{...state,sourceDocuments:[{id:"doc"}]}}};
 assert.equal(planClientPull({checkpoint:nonempty,localState:state,pending:[],page:page([]),deviceId:"phone",validateState:()=>[]}).conflict.code,"local-state-diverged");
});

test("Jarvis order-only local replay for projects, source documents and plans preserves pending receipts",()=>{
 const start={...state,projects:[{id:"p1",tasks:[{id:"a"},{id:"b"}]}],sourceDocuments:[{id:"d1",source:{base64:"QQ=="}}],maintenancePlans:[{id:"m1",tasks:[{id:"one"}]}],inventoryLedger:[{id:"l1"},{id:"l2"}]};
 const cp={...checkpoint,current:{...checkpoint.current,state:start}};
 const added={projects:{id:"p2"},sourceDocuments:{id:"d2",source:{base64:"Qg=="}},maintenancePlans:{id:"m2"}};
 const b={version:1,id:"jarvis",sequence:71,reason:"Saved changes",reviewRequired:false,operations:Object.entries(added).map(([collection,row])=>({kind:"create",collection,recordId:row.id,after:row}))};
 const localState={...start,...Object.fromEntries(Object.entries(added).map(([collection,row])=>[collection,[row,...start[collection]]]))};
 const input={checkpoint:cp,localState,pending:[b],page:page([]),deviceId:"phone",validateState:()=>[]};
 const before=JSON.stringify(input),result=planClientPull(input);assert.equal(result.status,"candidate");assert.deepEqual(result.pending,[b]);assert.equal(JSON.stringify(input),before);
 const acknowledged=planClientPull({...input,page:page([entry(b,"phone")])});assert.equal(acknowledged.status,"candidate");assert.deepEqual(acknowledged.acknowledged,["jarvis"]);assert.deepEqual(acknowledged.checkpoint.current.state.sourceDocuments,[start.sourceDocuments[0],added.sourceDocuments]);
 for(const changed of [
  {...localState,projects:[added.projects,{...start.projects[0],tasks:[...start.projects[0].tasks].reverse()}]},
  {...localState,sourceDocuments:[added.sourceDocuments]},
  {...localState,sourceDocuments:[{...added.sourceDocuments,source:{base64:"Qw=="}},start.sourceDocuments[0]]},
  {...localState,maintenancePlans:[added.maintenancePlans,added.maintenancePlans]},
  {...localState,inventoryLedger:[...start.inventoryLedger].reverse()}
 ])assert.equal(planClientPull({...input,localState:changed}).conflict.code,"local-state-diverged");
});
