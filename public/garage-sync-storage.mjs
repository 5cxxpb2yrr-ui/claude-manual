// Explicit atomic application of a verified delta. Not called by normal app startup.
import {planClientPull} from "./garage-sync-client.mjs";
export const CHECKPOINT_KEY="sync-checkpoint-v1";
const PREFIX="sync-journal-v1:";
export function applyClientDelta(db,{page,deviceId,validateState}={}){
 return new Promise((resolve,reject)=>{
  if(!db||typeof validateState!=="function"){reject(Error("Synchronization database or validator unavailable"));return;}
  const tx=db.transaction(["state","meta"],"readwrite"),state=tx.objectStore("state"),meta=tx.objectStore("meta");
  let failure,result;
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(failure||tx.error||Error("Synchronization transaction aborted"));
  tx.onerror=()=>reject(tx.error||Error("Synchronization transaction failed"));
  const current=state.get("current"),checkpoint=meta.get(CHECKPOINT_KEY),pending=[];
  const cursor=meta.openCursor(IDBKeyRange.bound(PREFIX,PREFIX+"\uffff"));
  cursor.onsuccess=()=>{try{
   const row=cursor.result;
   if(row){
    if(row.key!==PREFIX+row.value?.value?.id||row.value?.key!==row.key)throw Error("Invalid local journal identity");
    pending.push(row.value.value);row.continue();return;
   }
   // The read/write transaction serializes this read against normal journaled saves.
   result=planClientPull({checkpoint:checkpoint.result?.value,localState:current.result?.value,pending,page,deviceId,validateState});
   if(result.status!=="candidate")return;
   state.put({key:"current",value:result.localState});
   meta.put({key:CHECKPOINT_KEY,value:result.checkpoint});
   for(const id of result.acknowledged)meta.delete(PREFIX+id);
   // Never reset the local sequence counter or create a journal entry for remote edits.
   result={status:"applied",revision:result.checkpoint.current.revision,acknowledged:result.acknowledged,pendingCount:result.pending.length,hasMore:result.hasMore,through:result.through};
  }catch(e){failure=e;tx.abort();}};
 });
}
