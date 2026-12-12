import assert from "node:assert/strict";
export async function verifyAtomicSync(page){
 const result=await page.evaluate(async()=>{
  const {applyClientDelta,CHECKPOINT_KEY}=await import("/garage-sync-storage.mjs");
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const done=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error("aborted"));});
  const name="motornote-sync-atomic-fixture-"+crypto.randomUUID(),open=indexedDB.open(name,1);
  open.onupgradeneeded=()=>{open.result.createObjectStore("state",{keyPath:"key"});open.result.createObjectStore("meta",{keyPath:"key"});};
  let db=await request(open);
  const sourceSnapshotId="a".repeat(64),baseline={vehicles:[{id:"a",name:"A"},{id:"b",name:"B"}],inventory:[],inventoryLedger:[]};
  const own={version:1,id:"own",sequence:1,reason:"Edit",reviewRequired:false,operations:[{kind:"update",collection:"vehicles",recordId:"a",before:{id:"a",name:"A"},after:{id:"a",name:"Local"}}]};
  const remote={version:1,id:"remote",sequence:1,reason:"Edit",reviewRequired:false,operations:[{kind:"update",collection:"vehicles",recordId:"b",before:{id:"b",name:"B"},after:{id:"b",name:"Remote"}}]};
  const checkpoint={sourceSnapshotId,current:{revision:0,state:baseline,tombstones:[],applied:[]}};
  const local={...baseline,vehicles:[{id:"a",name:"Local"},{id:"b",name:"B"}]};
  const pageData={status:"delta",sourceSnapshotId,after:0,through:2,serverRevision:2,next:2,hasMore:false,entries:[{id:"own",revision:1,baseRevision:0,deviceId:"phone",batch:own},{id:"remote",revision:2,baseRevision:0,deviceId:"tablet",batch:remote}]};
  const snapshot=async()=>{const t=db.transaction(["state","meta"],"readonly"),s=t.objectStore("state"),m=t.objectStore("meta"),completion=done(t);const rows=await Promise.all([request(s.get("current")),request(m.get(CHECKPOINT_KEY)),request(m.get("sync-journal-v1:own")),request(m.get("sync-journal-sequence-v1"))]);await completion;return rows;};
  const apply=p=>applyClientDelta(db,{page:p,deviceId:"phone",validateState:()=>[]});
  try{
   const tx=db.transaction(["state","meta"],"readwrite"),completion=done(tx),s=tx.objectStore("state"),m=tx.objectStore("meta");
   s.put({key:"current",value:local});m.put({key:CHECKPOINT_KEY,value:checkpoint});m.put({key:"sync-journal-v1:own",value:own});m.put({key:"sync-journal-sequence-v1",value:1});await completion;
   const before=await snapshot();
   const conflict=await apply({...pageData,sourceSnapshotId:"b".repeat(64)});
   const unchangedAfterConflict=JSON.stringify(before)===JSON.stringify(await snapshot());
   const original=IDBObjectStore.prototype.put;let aborted=false;
   IDBObjectStore.prototype.put=function(row,...rest){if(row?.key===CHECKPOINT_KEY)throw Error("Injected checkpoint write failure");return original.call(this,row,...rest);};
   try{await apply(pageData);}catch{aborted=true;}finally{IDBObjectStore.prototype.put=original;}
   const unchangedAfterAbort=JSON.stringify(before)===JSON.stringify(await snapshot());
   const applied=await apply(pageData);db.close();db=await request(indexedDB.open(name,1));
   const after=await snapshot(),retry=await apply(pageData);
   return {conflict:conflict.status,unchangedAfterConflict,aborted,unchangedAfterAbort,applied,revision:after[1].value.current.revision,names:after[0].value.vehicles.map(v=>v.name),journalRemoved:after[2]===undefined,sequence:after[3].value,retry:retry.status};
  }finally{db.close();await request(indexedDB.deleteDatabase(name));}
 });
 assert.equal(result.conflict,"review-required");assert.equal(result.unchangedAfterConflict,true);
 assert.equal(result.aborted,true);assert.equal(result.unchangedAfterAbort,true);
 assert.equal(result.applied.status,"applied");assert.deepEqual(result.applied.acknowledged,["own"]);
 assert.equal(result.revision,2);assert.deepEqual(result.names,["Local","Remote"]);assert.equal(result.journalRemoved,true);assert.equal(result.sequence,1);assert.equal(result.retry,"review-required");
}
