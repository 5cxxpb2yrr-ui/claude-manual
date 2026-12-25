// Stage a freshly reviewed replacement journal batch only. The committed
// local records and checkpoint are never written by this transaction.
import {stageLiveDocumentState,verifiedTransactionState} from "./garage-live-document-adapter.mjs";
import {scanJournal,JOURNAL_PREFIX} from "./garage-sync-journal.mjs";
import {CHECKPOINT_KEY} from "./garage-sync-storage.mjs";
const SEQUENCE="sync-journal-sequence-v1";
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export async function stageUnjournaledRecovery(db,{reviewed,snapshot,confirmed}={}){
 if(confirmed!==true||reviewed?.status!=="unjournaled-recovery-candidate"||!snapshot?.checkpoint)return {status:"review-required",code:"explicit-review-required"};
 const staged=await stageLiveDocumentState(db);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta"],"readwrite"),state=tx.objectStore("state"),meta=tx.objectStore("meta");
  let result={status:"review-required",code:"saved-state-changed"},failure;
  tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(failure||tx.error||Error("Recovery transaction aborted"));
  const current=state.get("current"),checkpoint=meta.get(CHECKPOINT_KEY),counter=meta.get(SEQUENCE);
  const abort=e=>{failure=e;tx.abort();};
  scanJournal(meta,slots=>{try{
   const local=verifiedTransactionState(staged,current.result?.value),last=counter.result?.value??0,batch=reviewed.batch;
   if(!same(local,snapshot.localState)||!same(checkpoint.result?.value,snapshot.checkpoint)||slots.some(slot=>slot.batch)||!Number.isSafeInteger(last)||batch.sequence!==last+1||slots.some(slot=>slot.key===JOURNAL_PREFIX+batch.id||slot.history.some(h=>h.batch.id===batch.id)))return;
   meta.add({key:JOURNAL_PREFIX+batch.id,value:batch});meta.put({key:SEQUENCE,value:batch.sequence});
   result={status:"unjournaled-recovery-staged",revision:reviewed.expectedRevision,batchId:batch.id,operations:batch.operations.length};
  }catch(e){abort(e);}},abort);
 });
}
export async function nextRecoverySequence(db){
 return new Promise((resolve,reject)=>{const tx=db.transaction("meta","readonly"),req=tx.objectStore("meta").get(SEQUENCE);tx.oncomplete=()=>{const last=req.result?.value??0;Number.isSafeInteger(last)&&last>=0&&last<Number.MAX_SAFE_INTEGER?resolve(last+1):reject(Error("Invalid journal sequence"));};tx.onabort=()=>reject(tx.error||Error("Journal sequence unavailable"));});
}
