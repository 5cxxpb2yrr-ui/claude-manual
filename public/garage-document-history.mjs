// Reversible at-rest compaction of covered, inactive pre-baseline journal batches.
// Do not touch live records, pending batches, checkpoint, resolution history,
// baseline coverage, backup snapshots, or sequence counters.
import {createLocalDocumentVault} from "./garage-document-vault.mjs";
import {BASELINE_COVERAGE_KEY,JOURNAL_PREFIX,decodeJournalSlot} from "./garage-sync-journal.mjs";
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("Journal compaction aborted."));});
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const size=v=>new TextEncoder().encode(JSON.stringify(v)).byteLength;
function marker(row){
 if(!row)return null;
 const v=row.value;
 if(row.key!==BASELINE_COVERAGE_KEY||v?.version!==1||!/^[a-f0-9]{64}$/.test(v.sourceSnapshotId||"")||!Number.isSafeInteger(v.throughSequence)||v.throughSequence<0||!Array.isArray(v.coveredIds)||new Set(v.coveredIds).size!==v.coveredIds.length||v.coveredIds.some(id=>typeof id!=="string"||!id))throw Error("Invalid baseline coverage. No journal changes made.");
 return v;
}
function covered(row,key,coverage){
 const slot=decodeJournalSlot(key,row);
 if(slot.envelope||!slot.batch||!coverage.coveredIds.includes(slot.batch.id)||slot.batch.sequence>coverage.throughSequence)throw Error("Journal record is not covered by the adopted baseline.");
 return slot.batch;
}
async function readMeta(db,key){
 const tx=db.transaction("meta","readonly"),end=done(tx);
 const value=await request(tx.objectStore("meta").get(key));await end;return value;
}
async function replaceCovered(db,original,next,coverage){
 const tx=db.transaction("meta","readwrite"),end=done(tx),m=tx.objectStore("meta");let failure;
 const c=m.get(BASELINE_COVERAGE_KEY),r=m.get(original.key);
 r.onsuccess=()=>{try{
  if(!equal(marker(c.result),coverage)||!equal(r.result,original))throw Error("Journal changed during verification. Retry.");
  covered(r.result,original.key,coverage);
  m.put(next);
 }catch(e){failure=e;tx.abort();}};
 try{await end;}catch(e){throw failure||e;}
}
export async function maintainCoveredDocuments(db,{restore=false,maxChanged=10}={}){
 if(!db||!Number.isSafeInteger(maxChanged)||maxChanged<1||maxChanged>25)throw Error("Invalid journal maintenance request.");
 const coverage=marker(await readMeta(db,BASELINE_COVERAGE_KEY));
 const report={changed:0,checked:0,logicalBytes:0,more:false,restore,complete:true,error:""};
 if(!coverage)return report;
 const vault=createLocalDocumentVault(db);
 for(const id of coverage.coveredIds){
  try{
   const key=JOURNAL_PREFIX+id,row=await readMeta(db,key),batch=covered(row,key,coverage);
   report.checked++;
   // Unknown and replacement-collection operations remain inline. Only known
   // record operations have the reversible document representation.
   const docs=(batch.operations||[]).filter(op=>op.collection==="sourceDocuments"&&["create","update","delete"].includes(op.kind)).flatMap(op=>[op.before,op.after]).filter(r=>r?.source);
   const relevant=docs.some(d=>restore?d.source.syncFileRef===1:typeof d.source.base64==="string");
   if(!relevant)continue;
   if(report.changed>=maxChanged){report.more=true;break;}
   const full=await vault.hydrateBatch(batch);
   const nextBatch=restore?full:await vault.prepareBatch(full);
   const verified=await vault.hydrateBatch(nextBatch);
   if(!equal(full,verified))throw Error("Original journal evidence could not be reconstructed.");
   if(equal(batch,nextBatch))continue;
   const next={key,value:nextBatch};
   // Each physical row is replaced atomically only after independent file
   // persistence and checksum verification. Earlier completed rows are safe.
   await replaceCovered(db,row,next,coverage);
   report.changed++;report.logicalBytes+=size(row)-size(next);
  }catch(e){report.complete=false;report.error=e.message||"Covered journal verification failed.";break;}
 }
 return report;
}
