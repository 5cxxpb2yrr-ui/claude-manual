// Atomic explicit resolution. The original journal batch is archived, never overwritten.
import {planExplicitResolution} from "./garage-sync-resolution.mjs";
import {CHECKPOINT_KEY} from "./garage-sync-storage.mjs";
const PREFIX="sync-journal-v1:",SEQUENCE="sync-journal-sequence-v1";
export const RESOLUTION_PREFIX="sync-resolution-history-v1:";
export function applyExplicitResolution(db,{page,deviceId,decision,validateState}={}){
 return new Promise((resolve,reject)=>{
  if(!db||typeof validateState!=="function"){reject(Error("Resolution database or validator unavailable"));return;}
  const tx=db.transaction(["state","meta"],"readwrite"),s=tx.objectStore("state"),m=tx.objectStore("meta");
  let result,failure;const pending=[];
  tx.oncomplete=()=>resolve(result);
  // Pending requests can emit AbortError before the transaction abort event.
  // Settle only at transaction completion/abort, preserving the original cause.
  tx.onabort=()=>reject(failure||tx.error||Error("Resolution transaction aborted"));
  const current=s.get("current"),checkpoint=m.get(CHECKPOINT_KEY),counter=m.get(SEQUENCE);
  // Enumerate actual keys, then read each journal record by its exact key.
  // Do not rely on range cursor behavior or separately ordered bulk values.
  const keys=m.getAllKeys();
  const abort=e=>{if(failure)return;failure=e;tx.abort();};
  keys.onsuccess=()=>{try{
   const saved=checkpoint.result?.value;
   if(!saved||page?.after!==saved.current?.revision){
    result={status:"review-required",conflict:{code:"invalid-delta"}};return;
   }
   const identities=keys.result.filter(k=>typeof k==="string"&&k.startsWith(PREFIX));
   if(!identities.length){finishResolution();return;}
   let index=0;
   const readNext=()=>{
    if(index===identities.length){finishResolution();return;}
    const key=identities[index++],req=m.get(key);
    req.onsuccess=()=>{try{
     const row=req.result,id=row?.value?.id;
     if(!row||typeof id!=="string"||!id||key!==PREFIX+id||row.key!==key)throw Error("Invalid journal identity in exact read ("+(!row?"missing-row":row.key!==key?"stored-key-mismatch":"batch-id-mismatch")+")");
     pending.push(row.value);readNext();
    }catch(e){abort(e);}};
   };
   readNext();
  }catch(e){abort(e);}};
  function finishResolution(){try{
   const last=counter.result?.value;
   if(!Number.isSafeInteger(last)||last<0||last>=Number.MAX_SAFE_INTEGER||pending.some(b=>!Number.isSafeInteger(b.sequence)||b.sequence>last))throw Error("Invalid journal sequence");
   // Recompute against current transaction state, not a cached UI candidate.
   const now=new Date().toISOString(),choice={...decision,sequence:last+1,createdAt:now};
   result=planExplicitResolution({checkpoint:checkpoint.result?.value,localState:current.result?.value,pending,page,deviceId,validateState},choice);
   if(result.status!=="resolution-candidate")return;
   // Serialize request completion within this transaction. In particular, never
   // abort with an unobserved add/delete still queued behind a synchronous error.
   const candidate=result,steps=[];
   for(const original of candidate.superseded){
    const key=RESOLUTION_PREFIX+original.batch.id;
    steps.push(()=>m.add({key,value:{...original,resolvedAt:now,deviceId,replacementId:candidate.pending[0]?.id??null}}));
    steps.push(()=>m.delete(PREFIX+original.batch.id));
   }
   for(const batch of candidate.pending)steps.push(()=>m.add({key:PREFIX+batch.id,value:batch}));
   if(candidate.pending.length)steps.push(()=>m.put({key:SEQUENCE,value:last+1}));
   steps.push(()=>s.put({key:"current",value:candidate.localState}));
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
  const cursor=store.openCursor(IDBKeyRange.bound(RESOLUTION_PREFIX,RESOLUTION_PREFIX+"\uffff"));
  cursor.onsuccess=()=>{try{
   const row=cursor.result;if(!row)return;
   const v=row.value?.value;
   if(!v||v.version!==1||row.key!==RESOLUTION_PREFIX+v.batch?.id||!["keep-local","keep-server"].includes(v.decision)||!Number.isFinite(Date.parse(v.resolvedAt)))throw Error("Invalid resolution history");
   count++;recent.push({id:v.batch.id,decision:v.decision,recordId:v.recordId,revision:v.serverRevision,resolvedAt:v.resolvedAt,replacementId:v.replacementId});
   recent.sort((a,b)=>b.resolvedAt.localeCompare(a.resolvedAt));if(recent.length>20)recent.pop();row.continue();
  }catch(e){failure=e;tx.abort();}};
 });
}
