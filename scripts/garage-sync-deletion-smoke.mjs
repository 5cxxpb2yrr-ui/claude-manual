import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {planReconciliation} from "../public/garage-sync-reconcile.mjs";
import {validateSyncState} from "../public/garage-sync-validator.mjs";

export async function verifyInventoryDeletionRecovery(page,origin){
 const phone="11111111-1111-4111-8111-111111111111",tablet="22222222-2222-4222-8222-222222222222",sid="a".repeat(64);
 const stamp="2026-12-16T12:00:00.000Z",item={id:"fixture-washer",description:"Fixture washer fluid",quantity:1,reservedQuantity:0,unitCost:4};
 const movement=(id,type,before,after,present)=>({id,itemId:item.id,type,before:{onHand:before,reserved:0},after:{onHand:after,reserved:0},delta:{onHand:after-before,reserved:0},present});
 const m1=movement("m1","opening-balance",0,1,true),m2=movement("m2","stock-adjustment",1,0,true),m3=movement("m3","consumable-assignment",0,0,true),m4=movement("m4","stock-removed",0,0,false);
 const zero={...item,quantity:0},assigned={...zero,assignedVehicleId:"v"};
 const create=row=>({kind:"create",collection:"inventoryLedger",recordId:row.id,after:row});
 const batch=(id,sequence,operations)=>({version:1,id,sequence,createdAt:stamp,reason:"Fixture edit",reviewRequired:false,operations});
 // Create a normal saved state through the app's serializers, then seed only
 // the two disposable test databases. All network traffic is intercepted.
 const clean=await page.evaluate(()=>JSON.parse(JSON.stringify(window.Alpine.$data(document.querySelector("[x-data='garageApp()']")).getPersistableState())));
 const v={id:"v",name:"Fixture Scion",mileage:20},change={...v,mileage:21};
 const base={...clean,vehicles:[v],inventory:[item],inventoryLedger:[m1],savedAt:stamp},saved={...base,vehicles:[change],inventory:[],inventoryLedger:[m1,m2,m3,m4]};
 const pending=[
  batch("fixture-assignment",11,[{kind:"update",collection:"inventory",recordId:item.id,before:zero,after:assigned},create(m3)]),
  batch("fixture-deletion",12,[{kind:"delete",collection:"inventory",recordId:item.id,before:assigned},create(m4)]),
  batch("fixture-unrelated",13,[{kind:"update",collection:"vehicles",recordId:v.id,before:v,after:change}])
 ];
 const checkpoint={sourceSnapshotId:sid,current:{revision:10,state:base,tombstones:[],applied:[]}};
 let server=checkpoint.current,backup=null,allowBackup=false,backupCalls=0;const staged=new Map(),committed=[];
 const pattern=origin+"/api/garage-backup/**";
 await page.route(pattern,async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname.split("/api/garage-backup/")[1],device=req.headers()["x-backup-device-id"];
  const send=(json,status=200)=>route.fulfill({status,json});
  if(path==="snapshots"&&req.method()==="POST"){
   backupCalls++;
   if(!allowBackup)return send({error:"Fixture backup rejected"},503);
   const bytes=req.postDataBuffer(),id=createHash("sha256").update(bytes).digest("hex");
   assert.equal(id,req.headers()["x-backup-sha256"]);backup=JSON.parse(bytes);
   return send({id,bytes:bytes.length,verified:true,uploadedAt:stamp});
  }
  if(path==="sync/delta"){
   const after=Number(url.searchParams.get("after")),through=server.revision;
   return send({status:"delta",sourceSnapshotId:sid,after,through,serverRevision:through,next:through,hasMore:false,entries:server.applied.filter(a=>a.revision>after)});
  }
  if(path==="sync/batches"){
   const body=req.postData(),row=JSON.parse(body),checksum=createHash("sha256").update(body).digest("hex");
   assert.equal(checksum,req.headers()["x-sync-sha256"]);
   staged.set(row.id,{row,checksum});return send({id:row.id,checksum,staged:true,applied:false});
  }
  if(path==="sync/commit"){
   const {id,checksum,baseRevision}=req.postDataJSON(),{row,checksum:expect}=staged.get(id);
   assert.equal(checksum,expect);
   const plan=planReconciliation(server,row,{deviceId:device,baseRevision,validateState:validateSyncState});
   if(plan.status!=="candidate")return send(plan,409);
   server=plan.next;committed.push(id);
   return send({status:"committed",applied:true,id,checksum,revision:server.revision});
  }
  return send({error:"Unexpected fixture request "+path},404);
 });
 const take=async()=>page.evaluate(async()=>{
  const app=window.Alpine.$data(document.querySelector("[x-data='garageApp()']"));
  const {readReviewSnapshot}=await import("/garage-sync-review.mjs");
  const {readResolutionHistory}=await import("/garage-sync-resolution-storage.mjs");
  const input=await readReviewSnapshot(app.garageDB);
  return {...input,history:await readResolutionHistory(app.garageDB),status:JSON.parse(JSON.stringify(app.syncOutcome||null))};
 });
 const click=label=>page.getByRole("button",{name:label,exact:true}).click();
 let stage="seed";
 try{
  await page.evaluate(async({checkpoint,saved,pending,phone})=>{
   const app=window.Alpine.$data(document.querySelector("[x-data='garageApp()']"));
   const tx=app.garageDB.transaction(["state","meta"],"readwrite"),s=tx.objectStore("state"),m=tx.objectStore("meta");
   const done=new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=()=>j(tx.error);});
   s.put({key:"current",value:saved});m.put({key:"sync-checkpoint-v1",value:checkpoint});m.put({key:"sync-journal-sequence-v1",value:13});
   for(const value of pending)m.put({key:"sync-journal-v1:"+value.id,value});
   await done; app.backupDeviceId=phone;app.persistBackupDevice();
  },{checkpoint,saved,pending,phone});
  await page.reload();
  const open=async()=>page.evaluate(async(phone)=>{
   const app=window.Alpine.$data(document.querySelector("[x-data='garageApp()']"));
   await app.inventorySaveTail;app.syncJournalOpen=true;app.backupDeviceId=phone;
  },phone);
  await page.waitForFunction(()=>window.Alpine?.$data(document.querySelector("[x-data='garageApp()']"))?.lastSavedAt);
  await open();
  stage="review";
  await click("Check for conflicts");
  await click("Review deletion repair");
  await page.getByText("Exact saved-state replay verified",{exact:true}).waitFor();
  const before=await take(),confirm=page.getByRole("button",{name:"Confirm deletion repair",exact:true});
  assert.equal(await confirm.isEnabled(),false);
  stage="rejected backup";
  await click("Back up saved records");
  await page.getByLabel("Inventory deletion reconciliation").getByText("Fixture backup rejected",{exact:true}).waitFor();
  assert.equal(await confirm.isEnabled(),false);
  assert.deepEqual((await take()).pending,before.pending);
  stage="verified backup";
  allowBackup=true;await click("Back up saved records");
  await page.getByLabel("Inventory deletion reconciliation").getByText(/^R2 backup verified/).waitFor();
  assert.equal(backupCalls,2);assert.ok(backup);assert.deepEqual(backup.inventory,[]);assert.deepEqual(backup.inventoryLedger,[m1,m2,m3,m4]);
  stage="confirm";
  await confirm.click();
  await page.waitForFunction(()=>window.Alpine.$data(document.querySelector("[x-data='garageApp()']")).syncOutcome?.status==="inventory-recovery-saved");
  const repaired=await take();
  assert.deepEqual(repaired.localState,before.localState);assert.deepEqual(repaired.checkpoint,before.checkpoint);
  assert.deepEqual(repaired.pending.find(b=>b.id==="fixture-unrelated"),pending[2]);
  assert.equal(repaired.pending.length,2);assert.equal(repaired.history.count,2);
  const originalRows=await page.evaluate(async()=>{
   const app=window.Alpine.$data(document.querySelector("[x-data='garageApp()']"));
   const {decodeJournalSlot}=await import("/garage-sync-journal.mjs");
   const get=id=>new Promise((r,j)=>{const key="sync-journal-v1:"+id,q=app.garageDB.transaction("meta").objectStore("meta").get(key);q.onsuccess=()=>r(decodeJournalSlot(key,q.result).history[0]);q.onerror=()=>j(q.error);});
   return Promise.all(["fixture-assignment","fixture-deletion"].map(get));
  });
  assert.deepEqual(originalRows.map(r=>r.batch),pending.slice(0,2));
  assert.ok(originalRows.every(r=>r.decision==="inventory-deletion-repair"));
  stage="reload and sync";
  await page.reload();
  await page.waitForFunction(()=>window.Alpine?.$data(document.querySelector("[x-data='garageApp()']"))?.lastSavedAt);
  await open();
  assert.deepEqual((await take()).pending,repaired.pending);
  const sync=await page.evaluate(async({phone,tablet,checkpoint})=>{
   const app=window.Alpine.$data(document.querySelector("[x-data='garageApp()']"));
   const {createSyncSession}=await import("/garage-sync-session.mjs");
   const {readReviewSnapshot}=await import("/garage-sync-review.mjs");
   const {readResolutionHistory}=await import("/garage-sync-resolution-storage.mjs");
   const A=createSyncSession({db:app.garageDB,deviceId:phone});
   const first=await A.synchronize(),repeat=await A.synchronize();
   const db=await new Promise((r,j)=>{
    const q=indexedDB.open("motornote-deletion-recipient-"+crypto.randomUUID(),1);
    q.onupgradeneeded=()=>{for(const key of ["state","meta","attachments"])q.result.createObjectStore(key,{keyPath:key==="attachments"?"id":"key"});};
    q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error);
   });
   try{
    const tx=db.transaction(["state","meta"],"readwrite"),done=new Promise((r,j)=>{tx.oncomplete=r;tx.onabort=()=>j(tx.error);});
    tx.objectStore("state").put({key:"current",value:checkpoint.current.state});tx.objectStore("meta").put({key:"sync-checkpoint-v1",value:checkpoint});await done;
    const B=createSyncSession({db,deviceId:tablet});
    const second=await B.synchronize(),secondRepeat=await B.synchronize();
    return {first,repeat,second,secondRepeat,receiver:await readReviewSnapshot(db),sender:await readReviewSnapshot(app.garageDB),history:await readResolutionHistory(app.garageDB)};
   }finally{db.close();indexedDB.deleteDatabase(db.name);}
  },{phone,tablet,checkpoint});
  assert.equal(sync.first.status,"synchronized");assert.equal(sync.second.status,"synchronized");
  assert.equal(sync.repeat.sent,0);assert.equal(sync.secondRepeat.sent,0);
  assert.deepEqual(sync.receiver.localState.inventory,[]);assert.deepEqual(sync.receiver.localState.inventoryLedger,[m1,m2,m3,m4]);
  assert.deepEqual(sync.receiver.localState.vehicles,[change]);assert.deepEqual(sync.sender.pending,[]);
  assert.equal(sync.history.count,2);assert.deepEqual(committed,["fixture-unrelated",repaired.status.replacementId]);
 }catch(e){
  const message=await page.evaluate(()=>window.Alpine.$data(document.querySelector("[x-data='garageApp()']")).syncActionMessage).catch(()=>"");
  throw Error("Deletion recovery / "+stage+": "+e.message+(message?" ("+message+")":""),{cause:e});
 }
 finally{await page.unroute(pattern);}
}
