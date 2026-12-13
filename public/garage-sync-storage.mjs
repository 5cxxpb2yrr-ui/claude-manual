import {stageLiveDocumentState,verifiedTransactionState} from "./garage-live-document-adapter.mjs";
// Explicit atomic application of a verified delta. Not called by normal app startup.
import {planClientPull} from "./garage-sync-client.mjs";
import {scanJournal,acknowledgedSlot} from "./garage-sync-journal.mjs";
export const CHECKPOINT_KEY="sync-checkpoint-v1";
export async function applyClientDelta(db,{page,deviceId,validateState}={}){
 if(!db||typeof validateState!=="function"){throw Error("Synchronization database or validator unavailable");}
 const staged=await stageLiveDocumentState(db);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta"],"readwrite"),state=tx.objectStore("state"),meta=tx.objectStore("meta");
  let failure,result;
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(failure||tx.error||Error("Synchronization transaction aborted"));
  const current=state.get("current"),checkpoint=meta.get(CHECKPOINT_KEY);
  scanJournal(meta,slots=>{
   const pending=slots.flatMap(slot=>slot.batch?[slot.batch]:[]);
   // The read/write transaction serializes this read against normal journaled saves.
   result=planClientPull({checkpoint:checkpoint.result?.value,localState:verifiedTransactionState(staged,current.result?.value),pending,page,deviceId,validateState});
   if(result.status!=="candidate")return;
   const prior=Date.parse(current.result?.value?.savedAt||"")||0;
   state.put({key:"current",value:{...result.localState,savedAt:new Date(Math.max(Date.now(),prior+1)).toISOString()}});
   meta.put({key:CHECKPOINT_KEY,value:result.checkpoint});
   for(const id of result.acknowledged){
    const slot=slots.find(s=>s.batch?.id===id);
    if(!slot)throw Error("Acknowledged journal slot missing");
    if(slot.envelope)meta.put(acknowledgedSlot(slot));else meta.delete(slot.key);
   }
   // Never reset the local sequence counter or create a journal entry for remote edits.
   result={status:"applied",revision:result.checkpoint.current.revision,acknowledged:result.acknowledged,pendingCount:result.pending.length,hasMore:result.hasMore,through:result.through};
  },e=>{failure=e;tx.abort();});
 });
}
