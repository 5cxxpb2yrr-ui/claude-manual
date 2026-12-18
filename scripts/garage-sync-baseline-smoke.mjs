import assert from "node:assert/strict";
export async function verifyBaselineAdoption(page){
 const r=await page.evaluate(async()=>{
  const {adoptConfirmedBaseline}=await import("/garage-sync-local-baseline.mjs");
  const {readReviewSnapshot}=await import("/garage-sync-review.mjs");
  const {BASELINE_COVERAGE_KEY}=await import("/garage-sync-journal.mjs");
  const {CHECKPOINT_KEY}=await import("/garage-sync-storage.mjs");
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("aborted"));});
  const name="motornote-baseline-fixture-"+crypto.randomUUID(),open=indexedDB.open(name,1);
  open.onupgradeneeded=()=>{open.result.createObjectStore("state",{keyPath:"key"});open.result.createObjectStore("meta",{keyPath:"key"});};
  let db=await request(open);
  const state={schemaVersion:9,vehicles:[{id:"v",name:"Car"}],inventory:[],inventoryLedger:[],savedAt:"2026-12-10T10:00:00Z"};
  const bytes=new TextEncoder().encode(JSON.stringify(state)),snapshotId=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  const prior={version:1,id:"prior",sequence:2,reason:"Edit",reviewRequired:false,operations:[{kind:"update",collection:"vehicles",recordId:"v",before:{id:"v",name:"Old"},after:state.vehicles[0]}]};
  const args={bytes,snapshotId,receipt:{status:"initialized",snapshotId,revision:0},confirmation:"ADOPT MATCHING BASELINE",validateState:()=>[]};
  const seed=async local=>{const t=db.transaction(["state","meta"],"readwrite"),end=done(t);t.objectStore("state").put({key:"current",value:local});t.objectStore("meta").put({key:"sync-journal-v1:prior",value:prior});t.objectStore("meta").put({key:"sync-journal-sequence-v1",value:2});await end;};
  const read=async key=>{const t=db.transaction("meta","readonly"),end=done(t),r=await request(t.objectStore("meta").get(key));await end;return r?.value;};
  try{
   await seed({...state,vehicles:[{id:"v",name:"Other"}]});
   const mismatch=await adoptConfirmedBaseline(db,args),unchanged=!(await read(CHECKPOINT_KEY))&&!(await read(BASELINE_COVERAGE_KEY));
   await seed({...state,savedAt:"2026-12-10T11:00:00Z"});
   let checksumRejected=false;try{await adoptConfirmedBaseline(db,{...args,bytes:new TextEncoder().encode("{}")});}catch(e){checksumRejected=e.message.includes("checksum");}
   const applied=await adoptConfirmedBaseline(db,args);db.close();db=await request(indexedDB.open(name,1));
   const review=await readReviewSnapshot(db),covered=await read(BASELINE_COVERAGE_KEY),retained=await read("sync-journal-v1:prior");
   const duplicate=await adoptConfirmedBaseline(db,args);
   const t=db.transaction("meta","readwrite"),end=done(t);t.objectStore("meta").put({key:"sync-journal-v1:later",value:{...prior,id:"later",sequence:3}});t.objectStore("meta").put({key:"sync-journal-sequence-v1",value:3});await end;
   const later=await readReviewSnapshot(db);
   return {mismatch,unchanged,checksumRejected,applied,covered,retained,prior,revision:review.checkpoint.current.revision,pending:review.pending.length,local:review.localState,duplicate,later:later.pending.map(b=>b.id)};
  }finally{db.close();await request(indexedDB.deleteDatabase(name));}
 });
 assert.equal(r.mismatch.code,"local-baseline-mismatch");assert.ok(r.unchanged&&r.checksumRejected);
 assert.equal(r.applied.status,"adopted");assert.equal(r.applied.coveredBatches,1);assert.deepEqual(r.retained,r.prior);
 assert.equal(r.covered.throughSequence,2);assert.equal(r.revision,0);assert.equal(r.pending,0);assert.equal(r.local.savedAt,"2026-12-10T11:00:00Z");
 assert.equal(r.duplicate.code,"checkpoint-already-exists");assert.deepEqual(r.later,["later"]);
}
