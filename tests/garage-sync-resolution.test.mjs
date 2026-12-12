import test from "node:test";
import assert from "node:assert/strict";
import {planExplicitResolution as plan} from "../public/garage-sync-resolution.mjs";
const sourceSnapshotId="a".repeat(64),state={vehicles:[{id:"v",name:"Car",mileage:10}],inventory:[],inventoryLedger:[]};
const checkpoint={sourceSnapshotId,current:{revision:0,state,tombstones:[],applied:[]}};
const batch=(id,after)=>({version:1,id,sequence:1,reason:"Edit",reviewRequired:false,operations:[{kind:"update",collection:"vehicles",recordId:"v",before:state.vehicles[0],after}]});
const own=batch("own",{id:"v",name:"Local",mileage:10}),other=batch("remote",{id:"v",name:"Server",mileage:20});
const localState={...state,vehicles:[own.operations[0].after]};
const page={status:"delta",sourceSnapshotId,after:0,through:1,serverRevision:1,next:1,hasMore:false,entries:[{revision:1,deviceId:"tablet",id:"remote",baseRevision:0,batch:other}]};
const input={checkpoint,localState,pending:[own],page,deviceId:"phone",validateState:()=>[]};
const choice={confirmed:true,choice:"keep-server",batchId:"own",recordId:"v",expectedRevision:1,expectedLocalName:"Local",expectedServerName:"Server",newId:"12345678-1234-4234-8234-123456789abc",sequence:2,createdAt:"2026-12-10T23:00:00Z"};
test("explicit server choice retains archived local evidence without mutation",()=>{
 const before=JSON.stringify(input),r=plan(input,choice);
 assert.equal(r.status,"resolution-candidate");assert.deepEqual(r.localState.vehicles,[{id:"v",name:"Server",mileage:20}]);assert.deepEqual(r.pending,[]);assert.deepEqual(r.superseded[0].batch,own);assert.equal(JSON.stringify(input),before);
});
test("explicit local choice rebases only the reviewed name and uses a fresh batch ID",()=>{
 const r=plan(input,{...choice,choice:"keep-local"});
 assert.equal(r.status,"resolution-candidate");assert.deepEqual(r.localState.vehicles,[{id:"v",name:"Local",mileage:20}]);assert.equal(r.checkpoint.current.revision,1);assert.equal(r.pending[0].id,choice.newId);assert.deepEqual(r.pending[0].operations[0].before,other.operations[0].after);assert.deepEqual(r.superseded[0].batch,own);
});
test("stale decisions, partial pages, unconfirmed choices and complex transactions fail closed",()=>{
 assert.equal(plan(input,{...choice,confirmed:false}).conflict.code,"explicit-confirmation-required");
 assert.equal(plan(input,{...choice,expectedServerName:"Stale"}).conflict.code,"review-changed");
 assert.equal(plan({...input,page:{...page,hasMore:true}},choice).conflict.code,"complex-conflict-review");
 assert.equal(plan({...input,pending:[{...own,operations:[{...own.operations[0],collection:"inventory"}]}]},choice).conflict.code,"protected-or-complex-change");
 assert.equal(plan({...input,pending:[{...own,operations:[...own.operations,{kind:"create",collection:"inventoryLedger"}]}]},choice).conflict.code,"protected-or-complex-change");
 assert.equal(plan(input,{...choice,choice:"keep-local",newId:"own"}).conflict.code,"invalid-new-operation");
});
