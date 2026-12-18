import assert from "node:assert/strict";
export async function verifyAtomicResolution(page){
 const results=await page.evaluate(async()=>{
  const {applyExplicitResolution,readResolutionHistory,RESOLUTION_PREFIX}=await import("/garage-sync-resolution-storage.mjs");
  const {CHECKPOINT_KEY,applyClientDelta}=await import("/garage-sync-storage.mjs");
  const {readReviewSnapshot}=await import("/garage-sync-review.mjs");
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("aborted"));});
  const sourceSnapshotId="a".repeat(64),baseline={vehicles:[{id:"v",name:"Car",mileage:10}],inventory:[],inventoryLedger:[]};
  const op=(id,name,mileage)=>({version:1,id,sequence:1,reason:"Edit",reviewRequired:false,operations:[{kind:"update",collection:"vehicles",recordId:"v",before:baseline.vehicles[0],after:{id:"v",name,mileage}}]});
  const own=op("own","Local",10),remote=op("remote","Server",20);
  const checkpoint={sourceSnapshotId,current:{revision:0,state:baseline,tombstones:[],applied:[]}};
  const local={...baseline,vehicles:[own.operations[0].after]};
  const delta={status:"delta",sourceSnapshotId,after:0,through:1,serverRevision:1,next:1,hasMore:false,entries:[{id:"remote",revision:1,baseRevision:0,deviceId:"tablet",batch:remote}]};
  const out=[];
  for(const choice of ["keep-local","keep-server"]){
   const name="motornote-resolution-fixture-"+crypto.randomUUID(),open=indexedDB.open(name,1);
   open.onupgradeneeded=()=>{open.result.createObjectStore("state",{keyPath:"key"});open.result.createObjectStore("meta",{keyPath:"key"});};
   let db=await request(open);
   const newId=crypto.randomUUID(),decision={choice,confirmed:true,batchId:"own",recordId:"v",expectedRevision:1,expectedLocalName:"Local",expectedServerName:"Server",newId};
   const snapshot=async()=>{const t=db.transaction(["state","meta"],"readonly"),s=t.objectStore("state"),m=t.objectStore("meta"),end=done(t);const rows=await Promise.all([request(s.get("current")),request(m.get(CHECKPOINT_KEY)),request(m.get("sync-journal-v1:own")),request(m.get("sync-journal-v1:"+newId)),request(m.get(RESOLUTION_PREFIX+"own")),request(m.get("sync-journal-sequence-v1"))]);await end;return rows;};
   const apply=d=>applyExplicitResolution(db,{page:delta,deviceId:"phone",decision:d,validateState:()=>[]});
   let stage="seed";
   try{
    const t=db.transaction(["state","meta"],"readwrite"),s=t.objectStore("state"),m=t.objectStore("meta"),end=done(t);
    s.put({key:"current",value:local});m.put({key:CHECKPOINT_KEY,value:checkpoint});m.put({key:"sync-journal-v1:own",value:own});m.put({key:"sync-journal-sequence-v1",value:4});await end;
    // Ensure key/value validation still rejects inconsistent persisted journal rows.
    stage="malformed journal";
    const corrupt=db.transaction("meta","readwrite"),corruptDone=done(corrupt);
    corrupt.objectStore("meta").put({key:"sync-journal-v1:corrupt",value:{...own,id:"different"}});await corruptDone;
    const corruptedBefore=JSON.stringify(await snapshot());
    let invalidRejected=false,invalidOutcome="";
    try{const value=await apply(decision);invalidOutcome=JSON.stringify(value);}catch(e){invalidOutcome=String(e);invalidRejected=invalidOutcome.includes("Invalid journal identity");}
    if(!invalidRejected)throw Error("Malformed journal validation unexpected outcome: "+invalidOutcome);
    if(corruptedBefore!==JSON.stringify(await snapshot()))throw Error("Malformed journal validation changed persisted state");
    const verifyCorrupt=db.transaction("meta","readonly"),verifyDone=done(verifyCorrupt);
    const corruptRow=await request(verifyCorrupt.objectStore("meta").get("sync-journal-v1:corrupt"));await verifyDone;
    if(corruptRow?.value?.id!=="different")throw Error("Malformed journal evidence was not retained");
    const clean=db.transaction("meta","readwrite"),cleanDone=done(clean);clean.objectStore("meta").delete("sync-journal-v1:corrupt");await cleanDone;
    stage="stale decision after cleanup";
    const before=JSON.stringify(await snapshot()),stale=await apply({...decision,expectedServerName:"Outdated"});
    const staleUnchanged=before===JSON.stringify(await snapshot());
    stage="injected write failure";
    const put=IDBObjectStore.prototype.put;let aborted=false;
    IDBObjectStore.prototype.put=function(row,...rest){if(row?.key===CHECKPOINT_KEY)throw Error("Injected resolution checkpoint failure");return put.call(this,row,...rest);};
    let abortOutcome="";try{abortOutcome=JSON.stringify(await apply(decision));}catch(e){abortOutcome=String(e);aborted=abortOutcome.includes("Injected resolution checkpoint failure");}finally{IDBObjectStore.prototype.put=put;}
    if(!aborted)throw Error("Injected write failure unexpected outcome: "+abortOutcome);
    const rollbackUnchanged=before===JSON.stringify(await snapshot());
    if(!rollbackUnchanged)throw Error("Exact record rollback did not preserve the original state");
    const listKeys=async()=>{const t=db.transaction("meta","readonly"),end=done(t),keys=await request(t.objectStore("meta").getAllKeys());await end;return keys;};
    // Check the key index as well as individual records. If an engine reports
    // a phantom key after rollback, the resolver must refuse to proceed on it.
    stage="verify rollback key index";
    const expectedKeys=["sync-checkpoint-v1","sync-journal-sequence-v1","sync-journal-v1:own"].sort();
    const keysAfterAbort=(await listKeys()).sort();
    if(JSON.stringify(keysAfterAbort)!==JSON.stringify(expectedKeys))throw Error("Rollback key index mismatch: "+JSON.stringify(keysAfterAbort));
    db.close();db=await request(indexedDB.open(name,1));
    if(JSON.stringify((await listKeys()).sort())!==JSON.stringify(expectedKeys)||before!==JSON.stringify(await snapshot()))throw Error("Journal index or data remains inconsistent after reopen");
    stage="commit after rollback";
    const result=await apply(decision);db.close();db=await request(indexedDB.open(name,1));
    stage="reopen and history";
    const after=await snapshot(),history=await readResolutionHistory(db);
    stage="replay resolved decision";
    const retry=await apply(decision);
    const slot=after[2].value,review=await readReviewSnapshot(db),summary=await window.MotorNoteBackup.readJournalSummary(db);
    const stableKeys=JSON.stringify((await listKeys()).sort())===JSON.stringify(expectedKeys);
    let acknowledgedHistory=false;
    if(slot.batch){
     const pull={status:"delta",sourceSnapshotId,after:1,through:2,serverRevision:2,next:2,hasMore:false,entries:[{id:slot.batch.id,revision:2,baseRevision:1,deviceId:"phone",batch:slot.batch}]};
     const ack=await applyClientDelta(db,{page:pull,deviceId:"phone",validateState:()=>[]});
     const ackHistory=await readResolutionHistory(db),ackReview=await readReviewSnapshot(db),ackSummary=await window.MotorNoteBackup.readJournalSummary(db);
     acknowledgedHistory=ack.status==="applied"&&ackHistory.count===1&&ackReview.pending.length===0&&ackSummary.batches===0;
    }
    out.push({choice,stale:stale.status,staleUnchanged,aborted,rollbackUnchanged,result,name:after[0].value.vehicles[0].name,mileage:after[0].value.vehicles[0].mileage,revision:after[1].value.current.revision,stableKeys,oldGone:review.pending.every(b=>b.id!=="own"),replacement:slot.batch,archived:slot.history[0].batch,sequence:after[5].value,history,retry:retry.status,original:own,summaryCount:summary.batches,acknowledgedHistory});
   }catch(e){throw Error("Atomic resolution fixture "+choice+" / "+stage+": "+e.message);}finally{db.close();await request(indexedDB.deleteDatabase(name));}
  }
  return out;
 });
 for(const r of results){
  assert.equal(r.stale,"review-required");assert.ok(r.staleUnchanged&&r.aborted&&r.rollbackUnchanged);assert.equal(r.result.status,"resolved");
  assert.equal(r.name,r.choice==="keep-local"?"Local":"Server");assert.equal(r.mileage,20);assert.equal(r.revision,1);assert.ok(r.oldGone&&r.stableKeys);assert.equal(r.summaryCount,r.choice==="keep-local"?1:0);assert.deepEqual(r.archived,r.original);
  assert.equal(r.sequence,r.choice==="keep-local"?5:4);assert.equal(r.history.count,1);assert.equal(r.history.recent[0].decision,r.choice);assert.equal(r.retry,"review-required");
  if(r.choice==="keep-local"){assert.equal(r.replacement.sequence,5);assert.equal(r.replacement.operations[0].before.name,"Server");assert.equal(r.replacement.id,r.result.replacementId);assert.equal(r.acknowledgedHistory,true);}else assert.equal(r.replacement,null);
 }
}
