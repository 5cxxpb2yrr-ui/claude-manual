import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {planUnjournaledRecovery,recoveryFingerprint} from "../public/garage-sync-unjournaled.mjs";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex"),sid="a".repeat(64);
async function fixture(){
 const inv=[{id:"part",description:"Fixture",quantity:2,unitCost:1,reservedQuantity:0,unit:"each"}];
 const ledger=globalThis.MotorNoteInventoryEngine.reconcile([],inv,{reason:"Fixture",timestamp:"2026-12-20T00:00:00Z"});
 const before={schemaVersion:9,maintenanceSetupVersion:2,vehicles:[{id:"v",name:"Fixture"}],inventory:inv,inventoryLedger:ledger,logs:[{id:"old",vehicleId:"v"}],projects:[{id:"p",vehicleId:"v",title:"Old project"}],maintenancePlans:[],vendorOrders:[],toolInventory:[],archivedMaintenance:[]};
 const inventory=[{...inv[0],quantity:3},{id:"part2",description:"New part",quantity:1,unitCost:2,reservedQuantity:0,unit:"each"}],inventoryLedger=globalThis.MotorNoteInventoryEngine.reconcile(ledger,inventory,{reason:"Fixture addition",timestamp:"2026-12-25T00:00:00Z"});
 const bytes=Buffer.alloc(2*1024*1024,65),hash=sha(bytes),doc={id:"document-"+hash,textHash:sha("Fixture original"),text:"Fixture original",kind:"invoice",links:[{kind:"service",id:"new",label:"Fixture"}],source:{sha256:hash,size:bytes.length,type:"application/pdf",name:"fixture.pdf",base64:bytes.toString("base64")}};
 const localState={...before,inventory,inventoryLedger,logs:[{id:"new",vehicleId:"v"},...before.logs],projects:[{...before.projects[0],title:"Updated project"},{id:"p2",vehicleId:"v",title:"New project"}],maintenancePlans:[{id:"plan",vehicleId:"v",title:"Fixture"}],sourceDocuments:[doc]};
 return {checkpoint:{sourceSnapshotId:sid,current:{revision:26,state:before,tombstones:[],applied:[]}},localState,pending:[],page:{status:"delta",sourceSnapshotId:sid,after:26,through:26,next:26,serverRevision:26,hasMore:false,entries:[]},deviceId:"fixture",expectedRevision:26,expectedSourceFingerprint:await recoveryFingerprint(before),expectedLocalFingerprint:await recoveryFingerprint(localState),sequence:1,batchId:"reviewed-fixture"};
}
test("reconstruct additions, permitted updates, ledger and large original without writes",async()=>{
 const f=await fixture(),before=JSON.stringify(f);const p=await planUnjournaledRecovery(f);
 assert.equal(p.status,"unjournaled-recovery-candidate",JSON.stringify({status:p.status,code:p.code}));
 assert.ok(p.wireBytes<1024*1024);assert.ok(p.batch.operations.some(o=>o.collection==="sourceDocuments"&&o.after.source.base64.length>1024*1024));
 assert.ok(p.batch.operations.every(o=>o.kind!=="delete"));assert.ok(p.batch.operations.some(o=>o.collection==="inventoryLedger"&&o.kind==="create"));
 assert.equal(JSON.stringify(f),before);
});
test("refuse revision movement, pending journal, changed fingerprint, missing record, unsupported updates and original corruption",async()=>{
 const f=await fixture();
 for(const change of [{page:{...f.page,serverRevision:27}},{pending:[{}]},{expectedLocalFingerprint:"f".repeat(64)}])assert.equal((await planUnjournaledRecovery({...f,...change})).status,"review-required");
 for(const localState of [{...f.localState,logs:[f.localState.logs[0]]},{...f.localState,logs:[f.localState.logs[0],{...f.localState.logs[1],notes:"changed"}]},{...f.localState,sourceDocuments:[{...f.localState.sourceDocuments[0],source:{...f.localState.sourceDocuments[0].source,base64:"QkJC"+f.localState.sourceDocuments[0].source.base64.slice(4)}}]}])
  assert.equal((await planUnjournaledRecovery({...f,localState,expectedLocalFingerprint:await recoveryFingerprint(localState)})).status,"review-required");
});
