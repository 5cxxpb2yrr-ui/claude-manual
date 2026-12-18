import test from "node:test";
import assert from "node:assert/strict";
import {reviewSyncPage,describeConflicts} from "../public/garage-sync-review.mjs";
import {planClientPull} from "../public/garage-sync-client.mjs";
import {validateSyncState} from "../public/garage-sync-validator.mjs";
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


test("stale inventory review traces saved-only ledger entries to pending batches without mutating state",()=>{
 const item={id:"p",quantity:1},received={id:"receive",itemId:"p",type:"receive",before:{onHand:0},after:{onHand:1}},used={id:"consume",itemId:"p",type:"consume",before:{onHand:1},after:{onHand:0},notes:"PRIVATE-NOTE"},assigned={id:"assign",itemId:"p",type:"assign",before:{onHand:0},after:{onHand:0}};
 const base={...state,inventory:[item],inventoryLedger:[received]},cp={sourceSnapshotId,current:{revision:10,state:base,tombstones:[],applied:[]}},saved={...base,inventory:[{id:"p",quantity:0,assignedVehicleId:"v"}],inventoryLedger:[received,used,assigned]};
 const batch={version:1,id:"assign-batch",sequence:11,reviewRequired:false,reason:"Assign",operations:[{kind:"update",collection:"inventory",recordId:"p",before:{id:"p",quantity:0},after:saved.inventory[0]},{kind:"create",collection:"inventoryLedger",recordId:"assign",after:assigned}]};
 const input={checkpoint:cp,localState:saved,pending:[batch],page:{status:"delta",sourceSnapshotId,after:10,through:10,serverRevision:10,next:10,hasMore:false,entries:[]},deviceId:"phone"},original=JSON.stringify(input);
 const result=reviewSyncPage(input);assert.equal(result.code,"local-journal-conflict");const evidence=result.diagnostic.quantityEvidence;assert.deepEqual(evidence.entryDetails.map(e=>[e.id,e.status,e.pendingSources.map(s=>s.sequence)]),[["consume","Saved only",[]],["assign","Saved only",[11]]]);assert.equal(evidence.entryDetails[0].saved.before.value,1);assert.equal(evidence.entryDetails[0].saved.after.value,0);assert.ok(!JSON.stringify(result).includes("PRIVATE-NOTE"));assert.equal(JSON.stringify(input),original);
});

const opening={id:"opening",itemId:"p",type:"receive",before:{onHand:0},after:{onHand:1}};
const movement={id:"use",itemId:"p",type:"consume",before:{onHand:1},after:{onHand:0},notes:"PRIVATE-EVIDENCE"};
const assignRow={id:"assign",itemId:"p",type:"assign",before:{onHand:0},after:{onHand:0}};
const stock={id:"p",quantity:1}, depleted={id:"p",quantity:0}, assignedStock={...depleted,assignedVehicleId:"v"};
const inv=(before,after)=>({kind:"update",collection:"inventory",recordId:"p",before,after});
const createRow=after=>({kind:"create",collection:"inventoryLedger",recordId:after.id,after});
const stockBatch=(id,sequence,...operations)=>({version:1,id,sequence,reviewRequired:false,reason:"Edit stock",operations});
const useBatch=stockBatch("use-batch",9,inv(stock,depleted),createRow(movement));
const assignBatch=stockBatch("assign-batch",11,inv(depleted,assignedStock),createRow(assignRow));
const sourceState={...state,inventory:[stock],inventoryLedger:[opening]};
const stockCheckpoint={sourceSnapshotId,current:{revision:8,state:sourceState,tombstones:[],applied:[]}};
const savedStock={...sourceState,inventory:[assignedStock],inventoryLedger:[opening,assignRow,movement]};
const pageFor=(after,entries=[])=>({status:"delta",sourceSnapshotId,after,through:after+entries.length,serverRevision:after+entries.length,next:after+entries.length,hasMore:false,entries});
const reviewStock=(pending,applied=[])=>reviewSyncPage({checkpoint:{...stockCheckpoint,current:{...stockCheckpoint.current,applied}},localState:savedStock,pending,page:pageFor(8),deviceId:"phone"});

test("read-only review puts stock movements first and separates exact receipts from reused IDs",()=>{
 const wrong={...movement,notes:"DIFFERENT-PRIVATE-EVIDENCE"};
 const later=stockBatch("later",12,createRow(wrong));
 const receipts=[{revision:7,batch:stockBatch("different",7,createRow(wrong))},{revision:8,batch:stockBatch("same",8,createRow({...movement,after:{onHand:0}}))}];
 // Receipt fixtures deliberately have a replay state lacking the movement.
 // Receipt evidence alone is not a reason to inject a ledger entry or adjust stock.
 const result=reviewStock([assignBatch,later],receipts);
 assert.equal(result.code,"local-journal-conflict");
 assert.equal(result.localState,undefined);
 const [entry,assignment]=result.diagnostic.quantityEvidence.entryDetails;
 assert.equal(entry.id,"use");assert.equal(entry.stockChanging,true);
 assert.deepEqual(entry.pendingSources,[{sequence:12,stage:"After conflict",exactPayload:false}]);
 assert.deepEqual(entry.checkpointSources,[{revision:7,exactPayload:false},{revision:8,exactPayload:true}]);
 assert.deepEqual(assignment.pendingSources,[{sequence:11,stage:"Blocked batch",exactPayload:true}]);
 assert.equal(assignment.stockChanging,false);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE-EVIDENCE/);
});

test("untraced stock movement stays unresolved; unchanged counts are not elevated",()=>{
 const result=reviewStock([assignBatch]);
 const evidence=result.diagnostic.quantityEvidence;
 assert.equal(evidence.replayed.value,1);assert.equal(evidence.saved.value,0);
 assert.deepEqual(evidence.entryDetails[0].pendingSources,[]);
 assert.deepEqual(evidence.entryDetails[0].checkpointSources,[]);
 assert.equal(result.code,"local-journal-conflict");
});

test("ordered receive, consume and assign replay exactly once across sender and recipient reload",()=>{
 const engine=globalThis.MotorNoteInventoryEngine;
 const full={id:"fluid",description:"Fixture washer fluid",quantity:1,reservedQuantity:0};
 const empty={...full,quantity:0};
 const assigned={...empty,assignedVehicleId:"v"};
 const initialLedger=engine.reconcile([],[full]);
 const usedLedger=engine.reconcile(initialLedger,[empty]);
 const finalLedger=engine.reconcile(usedLedger,[assigned],{reason:"Consumable assignment updated",reference:{action:"consumable-assignment",itemId:"fluid",vehicleId:"v"}});
 assert.equal(finalLedger.length,3);
 const initial={...state,inventory:[full],inventoryLedger:initialLedger};
 const stored={...state,inventory:[assigned],inventoryLedger:finalLedger};
 const cp={...stockCheckpoint,current:{...stockCheckpoint.current,state:initial}};
 const update=(before,after)=>({kind:"update",collection:"inventory",recordId:"fluid",before,after});
 const batches=[
  stockBatch("use",9,update(full,empty),createRow(usedLedger.at(-1))),
  stockBatch("assign",11,update(empty,assigned),createRow(finalLedger.at(-1)))
 ];
 const entries=batches.map((batch,i)=>({revision:9+i,baseRevision:8+i,id:batch.id,batch,deviceId:"phone"}));
 const page=pageFor(8,entries);
 const local=planClientPull({checkpoint:cp,localState:stored,pending:[...batches].reverse(),page,deviceId:"phone",validateState:validateSyncState});
 assert.equal(local.status,"candidate",JSON.stringify(local.conflict));
 assert.deepEqual(local.acknowledged,["use","assign"]);
 assert.deepEqual(local.pending,[]);
 const recipient=planClientPull({checkpoint:cp,localState:initial,pending:[],page,deviceId:"tablet",validateState:validateSyncState});
 assert.equal(recipient.status,"candidate");
 assert.deepEqual(recipient.localState,local.localState);
 assert.deepEqual(recipient.localState,stored);
 const reloaded=JSON.parse(JSON.stringify(recipient));
 const repeated=planClientPull({checkpoint:reloaded.checkpoint,localState:reloaded.localState,pending:[],page:pageFor(10),deviceId:"tablet",validateState:validateSyncState});
 assert.equal(repeated.status,"candidate");
 assert.deepEqual(repeated.localState,recipient.localState);
});
