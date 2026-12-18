import {stageLiveDocumentState,verifiedTransactionState} from "./garage-live-document-adapter.mjs";
// Atomic explicit resolution. The original journal batch is archived, never overwritten.
import {planExplicitResolution,planDeletedInventoryRecovery} from "./garage-sync-resolution.mjs";
import {CHECKPOINT_KEY} from "./garage-sync-storage.mjs";
import {scanJournal,resolvedSlot} from "./garage-sync-journal.mjs";
const PREFIX="sync-journal-v1:",SEQUENCE="sync-journal-sequence-v1";
export const RESOLUTION_PREFIX="sync-resolution-history-v1:";
export async function applyExplicitResolution(db,{page,deviceId,decision,validateState}={}){
 if(!db||typeof validateState!=="function"){throw Error("Resolution database or validator unavailable");}
 const staged=await stageLiveDocumentState(db);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta"],"readwrite"),s=tx.objectStore("state"),m=tx.objectStore("meta");
  let result,failure;let slots=[];
  tx.oncomplete=()=>resolve(result);
  // Pending requests can emit AbortError before the transaction abort event.
  // Settle only at transaction completion/abort, preserving the original cause.
  tx.onabort=()=>reject(failure||tx.error||Error("Resolution transaction aborted"));
  const current=s.get("current"),checkpoint=m.get(CHECKPOINT_KEY),counter=m.get(SEQUENCE);
  const abort=e=>{if(failure)return;failure=e;tx.abort();};
  scanJournal(m,found=>{slots=found;finishResolution();},abort);
  function finishResolution(){try{
   const pending=slots.flatMap(slot=>slot.batch?[slot.batch]:[]);
   const last=counter.result?.value;
   if(!Number.isSafeInteger(last)||last<0||last>=Number.MAX_SAFE_INTEGER||pending.some(b=>!Number.isSafeInteger(b.sequence)||b.sequence>last))throw Error("Invalid journal sequence");
   // Recompute against current transaction state, not a cached UI candidate.
   const now=new Date().toISOString(),choice={...decision,sequence:last+1,createdAt:now};
   result=planExplicitResolution({checkpoint:checkpoint.result?.value,localState:verifiedTransactionState(staged,current.result?.value),pending,page,deviceId,validateState},choice);
   if(result.status!=="resolution-candidate")return;
   // Serialize request completion within this transaction. In particular, never
   // abort with an unobserved add/delete still queued behind a synchronous error.
   const candidate=result,steps=[];
   for(const original of candidate.superseded){
    const slot=slots.find(x=>x.batch?.id===original.batch.id);
    const replacement=candidate.pending[0]??null;
    if(!slot||replacement&&slots.some(x=>x.batch?.id===replacement.id||x.history.some(h=>h.batch.id===replacement.id)||x.envelope?.acknowledgedId===replacement.id))throw Error("Invalid replacement journal identity");
    const archive={...original,resolvedAt:now,deviceId,replacementId:replacement?.id??null};
    const row=resolvedSlot(slot,archive,replacement);
    steps.push(()=>m.put(row));
   }
   if(candidate.pending.length)steps.push(()=>m.put({key:SEQUENCE,value:last+1}));
   const prior=Date.parse(current.result?.value?.savedAt||"")||0;
   steps.push(()=>s.put({key:"current",value:{...candidate.localState,savedAt:new Date(Math.max(Date.now(),prior+1)).toISOString()}}));
   steps.push(()=>m.put({key:CHECKPOINT_KEY,value:candidate.checkpoint}));
   let writeIndex=0;
   const writeNext=()=>{try{
    if(writeIndex===steps.length){
     result={status:"resolved",revision:candidate.checkpoint.current.revision,choice:choice.choice,archivedIds:candidate.superseded.map(x=>x.batch.id),replacementId:candidate.pending[0]?.id??null};return;
    }
    const req=steps[writeIndex++]();
    req.onsuccess=writeNext;
    // Native request failures abort the transaction; do not suppress them.
   }catch(e){abort(e);}};
   writeNext();
  }catch(e){abort(e);}}

 });
}
// Metadata-only history; never expose the archived raw record in a summary.
export function readResolutionHistory(db){
 return new Promise((resolve,reject)=>{
  if(!db){reject(Error("Resolution history unavailable"));return;}
  const tx=db.transaction("meta","readonly"),store=tx.objectStore("meta"),recent=[];let count=0,failure;
  tx.oncomplete=()=>resolve({count,recent});
  tx.onabort=()=>reject(failure||tx.error||Error("Resolution history read aborted"));
  tx.onerror=()=>reject(tx.error||Error("Resolution history read failed"));
  const add=v=>{
   if(!v||v.version!==1||!v.batch?.id||!["keep-local","keep-server","inventory-deletion-repair"].includes(v.decision)||!Number.isFinite(Date.parse(v.resolvedAt)))throw Error("Invalid resolution history");
   count++;recent.push({id:v.batch.id,decision:v.decision,recordId:v.recordId,revision:v.serverRevision,resolvedAt:v.resolvedAt,replacementId:v.replacementId});
   recent.sort((a,b)=>b.resolvedAt.localeCompare(a.resolvedAt));if(recent.length>20)recent.pop();
  };
  const abort=e=>{failure=e;tx.abort();};
  scanJournal(store,slots=>{
   for(const slot of slots)for(const entry of slot.history)add(entry);
   // Retain read compatibility with the earlier separate archive format.
   const cursor=store.openCursor(IDBKeyRange.bound(RESOLUTION_PREFIX,RESOLUTION_PREFIX+"\uffff"));
   cursor.onsuccess=()=>{try{
    const row=cursor.result;if(!row)return;
    const v=row.value?.value;
    if(row.key!==RESOLUTION_PREFIX+v?.batch?.id)throw Error("Invalid resolution history");
    add(v);row.continue();
   }catch(e){abort(e);}};
  },abort);
 });
}

// Repair the journal, and only when explicitly reviewed, restore missing documents.
// The checkpoint and all other live records remain unchanged.
export async function applyDeletedInventoryRecovery(db,{page,deviceId,reviewed,newId,validateState,verifiedDocuments=[]}={}){
 if(!reviewed||!db||typeof validateState!=="function")throw Error("Explicit inventory deletion review required.");
 const staged=await stageLiveDocumentState(db);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta"],"readwrite"),state=tx.objectStore("state"),meta=tx.objectStore("meta");
  let result,failure;
  tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(failure||tx.error||Error("Inventory recovery transaction aborted."));
  const current=state.get("current"),checkpoint=meta.get(CHECKPOINT_KEY),counter=meta.get(SEQUENCE);
  const abort=e=>{failure=e;tx.abort();};
  scanJournal(meta,slots=>{try{
   const pending=slots.flatMap(slot=>slot.batch?[slot.batch]:[]),last=counter.result?.value,now=new Date().toISOString(),localState=verifiedTransactionState(staged,current.result?.value),cp=checkpoint.result?.value;
   const ids=rows=>JSON.stringify(rows.map(b=>b.id).sort());
   if(localState?.savedAt!==reviewed.savedAt||cp?.sourceSnapshotId!==reviewed.sourceSnapshotId||ids(pending)!==JSON.stringify(reviewed.pendingIds)){result={status:"review-required",conflict:{code:"inventory-recovery-review-changed"}};return;}
   if(!Number.isSafeInteger(last)||last<Math.max(0,...pending.map(b=>b.sequence))||last>=Number.MAX_SAFE_INTEGER||slots.some(x=>x.batch?.id===newId||x.history.some(a=>a.batch.id===newId)||x.envelope?.acknowledgedId===newId))throw Error("Invalid recovery journal identity.");
   const plan=planDeletedInventoryRecovery({checkpoint:cp,localState,pending,page,deviceId,validateState},{...reviewed,confirmed:true,newId,sequence:last+1,createdAt:now});
   if(plan.status!=="deleted-inventory-recovery-candidate"){result=plan;return;}
   if(ids(plan.superseded)!==JSON.stringify(reviewed.batchIds)||JSON.stringify(plan.additional||[])!==JSON.stringify(reviewed.additional||[])){result={status:"review-required",conflict:{code:"inventory-recovery-review-changed"}};return;}
   const docs=plan.restoredDocuments||[];
   if(JSON.stringify(docs)!==JSON.stringify(verifiedDocuments)||docs.length&&(!reviewed.restoreMissingDocuments||!reviewed.documentFingerprint||staged.raw.sourceDocuments!==undefined)){result={status:"review-required",conflict:{code:"recovery-document-review-changed"}};return;}
   const replacement=plan.pending.find(b=>b.id===newId);
   if(!replacement)throw Error("Replacement journal unavailable.");
   const rows=plan.superseded.map((batch,index)=>{
    const slot=slots.find(x=>x.batch?.id===batch.id),next=index===0?replacement:null;
    if(!slot)throw Error("Original recovery batch unavailable.");
    return resolvedSlot(slot,{version:1,batch,decision:"inventory-deletion-repair",sourceSnapshotId:cp.sourceSnapshotId,serverRevision:reviewed.expectedRevision,recordId:reviewed.recordId,resolvedAt:now,deviceId,replacementId:next?.id??null},next);
   });
   for(const row of rows)meta.put(row);
   meta.put({key:SEQUENCE,value:last+1});
   if(docs.length)state.put({key:"current",value:{...staged.raw,sourceDocuments:docs,savedAt:new Date(Math.max(Date.now(),(Date.parse(staged.raw.savedAt)||0)+1)).toISOString()}});
   result={status:"inventory-recovery-saved",restoredDocumentCount:docs.length,replacementId:newId,archivedIds:plan.superseded.map(b=>b.id)};
  }catch(e){abort(e);}},abort);
 });
}
