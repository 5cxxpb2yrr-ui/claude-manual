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


test("deleted inventory recovery preserves saved history and proves complete replay",async()=>{
 const {planDeletedInventoryRecovery}=await import("../public/garage-sync-resolution.mjs");
 const {validateSyncState}=await import("../public/garage-sync-validator.mjs");
 const sid="a".repeat(64),item={id:"p",description:"Washer fluid",quantity:1,reservedQuantity:0,unitCost:4};
 const movement=(id,type,before,after,present)=>({id,itemId:"p",type,before:{onHand:before,reserved:0},after:{onHand:after,reserved:0},delta:{onHand:after-before,reserved:0},present});
 const opened=movement("m1","opening-balance",0,1,true),adjust=movement("m2","stock-adjustment",1,0,true),assigned=movement("m3","consumable-assignment",0,0,true),removed=movement("m4","stock-removed",0,0,false);
 const base={vehicles:[{id:"v",name:"Car"}],inventory:[item],inventoryLedger:[opened]},zero={...item,quantity:0},assignment={...zero,assignedVehicleId:"v"};
 const saved={...base,inventory:[],inventoryLedger:[opened,adjust,assigned,removed]};
 const batch=(id,sequence,operations)=>({version:1,id,sequence,reviewRequired:false,reason:"Inventory edit",operations});
 const pending=[batch("assign",11,[{kind:"update",collection:"inventory",recordId:"p",before:zero,after:assignment},{kind:"create",collection:"inventoryLedger",recordId:"m3",after:assigned}]),batch("delete",12,[{kind:"delete",collection:"inventory",recordId:"p",before:assignment},{kind:"create",collection:"inventoryLedger",recordId:"m4",after:removed}])];
 const input={checkpoint:{sourceSnapshotId:sid,current:{revision:10,state:base,tombstones:[],applied:[]}},localState:saved,pending,page:{status:"delta",sourceSnapshotId:sid,after:10,next:10,through:10,serverRevision:10,hasMore:false,entries:[]},deviceId:"phone",validateState:validateSyncState};
 const decision={confirmed:true,recordId:"p",expectedMovementId:"m2",expectedSequence:11,expectedRevision:10,newId:"11111111-1111-4111-8111-111111111111",sequence:13,createdAt:"2026-12-16T12:00:00Z"};
 const original=JSON.stringify(input),result=planDeletedInventoryRecovery(input,decision);
 assert.equal(result.status,"deleted-inventory-recovery-candidate");assert.deepEqual(result.localState,saved);assert.deepEqual(result.superseded,pending);assert.equal(result.pending.length,1);assert.equal(JSON.stringify(input),original);
 assert.equal(planDeletedInventoryRecovery(input,{...decision,confirmed:false}).status,"review-required");
 assert.equal(planDeletedInventoryRecovery({...input,localState:{...saved,vehicles:[{id:"v",name:"Unrelated change"}]}},decision).status,"review-required");
});

test("deleted inventory recovery inserts missing ledger history without reordering existing entries",async()=>{
 const {planDeletedInventoryRecovery:recover}=await import("../public/garage-sync-resolution.mjs");
 const {planReconciliation}=await import("../public/garage-sync-reconcile.mjs");
 const {validateSyncState}=await import("../public/garage-sync-validator.mjs");
 const item={id:"p",description:"Washer fluid",quantity:1,reservedQuantity:0,unitCost:4},other={id:"q",description:"Other stock",quantity:2,reservedQuantity:0,unitCost:1};
 const movement=(id,itemId,type,before,after,present)=>({id,itemId,type,before:{onHand:before,reserved:0},after:{onHand:after,reserved:0},delta:{onHand:after-before,reserved:0},present});
 const first=movement("m1","p","opening-balance",0,1,true),adjust=movement("m2","p","stock-adjustment",1,0,true),unrelated=movement("q1","q","opening-balance",0,2,true),assigned=movement("m3","p","consumable-assignment",0,0,true),removed=movement("m4","p","stock-removed",0,0,false);
 const base={vehicles:[{id:"v",name:"Car"}],inventory:[item,other],inventoryLedger:[first,unrelated]},zero={...item,quantity:0},assignment={...zero,assignedVehicleId:"v"};
 const saved={...base,inventory:[other],inventoryLedger:[first,adjust,unrelated,assigned,removed]};
 const batch=(id,sequence,operations)=>({version:1,id,sequence,reviewRequired:false,reason:"Inventory edit",operations});
 const pending=[batch("assign",11,[{kind:"update",collection:"inventory",recordId:"p",before:zero,after:assignment},{kind:"create",collection:"inventoryLedger",recordId:"m3",after:assigned}]),batch("delete",12,[{kind:"delete",collection:"inventory",recordId:"p",before:assignment},{kind:"create",collection:"inventoryLedger",recordId:"m4",after:removed}])];
 const checkpoint={sourceSnapshotId,current:{revision:10,state:base,tombstones:[],applied:[]}},page={status:"delta",sourceSnapshotId,after:10,next:10,through:10,serverRevision:10,hasMore:false,entries:[]};
 const input={checkpoint,localState:saved,pending,page,deviceId:"phone",validateState:validateSyncState};
 const decision={confirmed:true,recordId:"p",expectedMovementId:"m2",expectedSequence:11,expectedRevision:10,newId:choice.newId,sequence:13,createdAt:choice.createdAt};
 const original=JSON.stringify(input),result=recover(input,decision);
 assert.equal(result.status,"deleted-inventory-recovery-candidate");assert.deepEqual(result.localState,saved);assert.equal(JSON.stringify(input),original);
 const replacement=result.pending[0],opts={baseRevision:10,deviceId:"phone",validateState:validateSyncState};
 assert.deepEqual(planReconciliation(checkpoint.current,replacement,opts).next.state,saved);
 const malicious=structuredClone(replacement);malicious.operations.at(-1).after=["q1","m1","m2","m3","m4"];assert.equal(planReconciliation(checkpoint.current,malicious,opts).status,"review-required");
 const mismatch=recover({...input,localState:{...saved,vehicles:[{id:"v",name:"Changed"}]}},decision);
 assert.equal(mismatch.conflict.code,"full-state-replay-mismatch");assert.equal(mismatch.conflict.replayCode,"local-state-diverged");assert.equal(mismatch.conflict.differences[0].field,"vehicles");
});

test("complete recovery preserves reordered logs, missing vendor order and legacy document collection",async()=>{
 const {planDeletedInventoryRecovery:recover}=await import("../public/garage-sync-resolution.mjs");
 const {validateSyncState}=await import("../public/garage-sync-validator.mjs");
 const {planReconciliation}=await import("../public/garage-sync-reconcile.mjs");
 const item={id:"p",description:"Washer fluid",quantity:1,reservedQuantity:0,unitCost:4},v={id:"v",name:"Car"},l1={id:"l1",vehicleId:"v"},l2={id:"l2",vehicleId:"v"},o1={id:"o1"},o2={id:"o2"};
 const mv=(id,type,before,after,present)=>({id,itemId:"p",type,before:{onHand:before,reserved:0},after:{onHand:after,reserved:0},delta:{onHand:after-before,reserved:0},present});
 const a=mv("m1","opening-balance",0,1,true),b=mv("m2","stock-adjustment",1,0,true),c=mv("m3","consumable-assignment",0,0,true),d=mv("m4","stock-removed",0,0,false),zero={...item,quantity:0},assigned={...zero,assignedVehicleId:"v"};
 const base={vehicles:[v],logs:[l1,l2],vendorOrders:[o1],inventory:[item],inventoryLedger:[a]},saved={...base,logs:[l2,l1],vendorOrders:[o1,o2],sourceDocuments:[],inventory:[],inventoryLedger:[a,b,c,d]};
 const batch=(id,sequence,operations)=>({version:1,id,sequence,reviewRequired:false,reason:"Inventory edit",operations});
 const pending=[batch("assign",11,[{kind:"update",collection:"inventory",recordId:"p",before:zero,after:assigned},{kind:"create",collection:"inventoryLedger",recordId:"m3",after:c}]),batch("delete",12,[{kind:"delete",collection:"inventory",recordId:"p",before:assigned},{kind:"create",collection:"inventoryLedger",recordId:"m4",after:d}])];
 const cp={sourceSnapshotId,current:{revision:10,state:base,tombstones:[],applied:[]}},page={status:"delta",sourceSnapshotId,after:10,next:10,through:10,serverRevision:10,hasMore:false,entries:[]};
 const input={checkpoint:cp,localState:saved,pending,page,deviceId:"phone",validateState:validateSyncState},decision={confirmed:true,recordId:"p",expectedMovementId:"m2",expectedSequence:11,expectedRevision:10,newId:choice.newId,sequence:13,createdAt:choice.createdAt};
 assert.equal(recover(input,decision).conflict.code,"full-state-replay-mismatch");
 const before=JSON.stringify(input),result=recover(input,{...decision,includeRemaining:true});
 assert.equal(result.status,"deleted-inventory-recovery-candidate");assert.deepEqual(result.localState,saved);assert.equal(JSON.stringify(input),before);assert.deepEqual(result.additional.map(x=>x.collection),["logs","vendorOrders","sourceDocuments"]);
 const replacement=result.pending[0];assert.equal(replacement.reason,"Reviewed additive database recovery");assert.deepEqual(planReconciliation(cp.current,replacement,{baseRevision:10,deviceId:"phone",validateState:validateSyncState}).next.state,saved);
 assert.equal(recover({...input,localState:{...saved,logs:[{...l2,notes:"changed"},l1]}},{...decision,includeRemaining:true}).status,"review-required");
 assert.equal(recover({...input,localState:{...saved,vendorOrders:[o2]}},{...decision,includeRemaining:true}).status,"review-required");
 assert.equal(planReconciliation({...cp.current,revision:11},replacement,{baseRevision:10,deviceId:"phone",validateState:validateSyncState}).status,"review-required");
 // Match the actual app serializer: saved empty collection is omitted,
 // whereas an earlier checkpoint can still carry an explicit empty array.
 const omitted={...saved};delete omitted.sourceDocuments;
 const legacy={...cp,current:{...cp.current,state:{...base,sourceDocuments:[]}}};
 const reverse=recover({...input,checkpoint:legacy,localState:omitted},{...decision,includeRemaining:true});
 assert.equal(reverse.status,"deleted-inventory-recovery-candidate");
 assert.equal(reverse.additional.find(x=>x.collection==="sourceDocuments").emptyEquivalent,true);
 assert.ok(!reverse.pending[0].operations.some(o=>o.collection==="sourceDocuments"));
 const {sourceDocuments:empty,...rest}=reverse.localState;assert.deepEqual(empty,[]);assert.deepEqual(rest,omitted);
 const doc={id:"document-"+"b".repeat(64),text:"Keep this document"};
 const withDocument={...legacy,current:{...legacy.current,state:{...legacy.current.state,sourceDocuments:[doc]}}};
 const protectedResult=recover({...input,checkpoint:withDocument,localState:omitted},{...decision,includeRemaining:true});
 assert.equal(protectedResult.conflict.code,"remaining-collection-review");
 assert.deepEqual(protectedResult.conflict.differences,[{field:"sourceDocuments",kind:"shape",savedShape:"Omitted",replayedShape:"1 records"}]);
 const restored=recover({...input,checkpoint:withDocument,localState:omitted},{...decision,includeRemaining:true,restoreMissingDocuments:true});
 assert.equal(restored.status,"deleted-inventory-recovery-candidate");
 assert.deepEqual(restored.restoredDocuments,[doc]);
 assert.deepEqual(restored.localState,{...omitted,sourceDocuments:[doc]});
 assert.ok(!restored.pending[0].operations.some(o=>o.collection==="sourceDocuments"));
 assert.equal(restored.additional.find(x=>x.collection==="sourceDocuments").restoredIds[0],doc.id);
 assert.equal(omitted.sourceDocuments,undefined);
});
test("restored originals require metadata, exact original bytes and matching checksums",async()=>{
 const {verifyRecoveryDocuments}=await import("../public/garage-sync-recovery-documents.mjs");
 const {createHash}=await import("node:crypto");
 const text="Fixture document",data="Synthetic original",hash=createHash("sha256").update(data).digest("hex"),textHash=createHash("sha256").update(text).digest("hex");
 const doc={id:"document-"+hash,text,textHash,links:[{kind:"purchase",id:"o1",label:"Fixture"}],source:{sha256:hash,size:Buffer.byteLength(data),type:"text/plain",name:"fixture.txt",base64:Buffer.from(data).toString("base64")}};
 assert.match(await verifyRecoveryDocuments([doc]),/^[a-f0-9]{64}$/);
 await assert.rejects(verifyRecoveryDocuments([{...doc,source:{...doc.source,base64:Buffer.from("X"+data.slice(1)).toString("base64")}}]));
 await assert.rejects(verifyRecoveryDocuments([{...doc,links:[]}]));
});
