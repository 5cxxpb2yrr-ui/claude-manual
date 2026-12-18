// Stable physical journal slots. Original operation evidence survives resolution and acknowledgement.
export const JOURNAL_PREFIX="sync-journal-v1:";
export const HISTORY_PREFIX="sync-resolution-history-v1:";
export const BASELINE_COVERAGE_KEY="sync-baseline-coverage-v1";
const validBatch=b=>b?.version===1&&typeof b.id==="string"&&!!b.id&&Number.isSafeInteger(b.sequence)&&b.sequence>0&&Array.isArray(b.operations);
export function decodeJournalSlot(key,row){
 const fail=()=>{throw Error("Invalid journal identity or resolution chain");};
 if(typeof key!=="string"||!key.startsWith(JOURNAL_PREFIX)||row?.key!==key)return fail();
 const v=row.value;
 if(validBatch(v)&&key===JOURNAL_PREFIX+v.id)return {key,batch:v,history:[],envelope:null};
 if(v?.version!==2||v.kind!=="resolved-journal-slot"||!Array.isArray(v.history)||!v.history.length)return fail();
 let next=key.slice(JOURNAL_PREFIX.length);const ids=new Set();
 for(const h of v.history){
  if(!validBatch(h?.batch)||h.batch.id!==next||ids.has(next)||!["keep-local","keep-server","inventory-deletion-repair"].includes(h.decision)||!Number.isFinite(Date.parse(h.resolvedAt)))return fail();
  ids.add(next);next=h.replacementId;
  if(h.decision==="keep-server"?next!==null:h.decision==="inventory-deletion-repair"&&next===null?false:typeof next!=="string"||!next||ids.has(next))return fail();
 }
 if(v.batch===null){
  if(next===null?v.acknowledgedId!==null:v.acknowledgedId!==next)return fail();
 }else if(!validBatch(v.batch)||v.batch.id!==next||v.acknowledgedId!==null)return fail();
 return {key,batch:v.batch,history:v.history,envelope:v};
}
export function resolvedSlot(slot,archive,replacement){
 if(!slot.batch||archive.batch.id!==slot.batch.id||archive.replacementId!==(replacement?.id??null))throw Error("Invalid resolution slot transition");
 const row={key:slot.key,value:{version:2,kind:"resolved-journal-slot",history:[...slot.history,archive],batch:replacement??null,acknowledgedId:null}};
 decodeJournalSlot(row.key,row);return row;
}
export function acknowledgedSlot(slot){
 if(!slot.envelope||!slot.batch)throw Error("Invalid acknowledgement slot");
 const row={key:slot.key,value:{...slot.envelope,batch:null,acknowledgedId:slot.batch.id}};
 decodeJournalSlot(row.key,row);return row;
}
// All consumers use the same exact-key validation; never silently skip missing records.
function scanRawJournal(store,onDone,onError){
 const req=store.getAllKeys();
 req.onsuccess=()=>{try{
  const keys=req.result.filter(k=>typeof k==="string"&&k.startsWith(JOURNAL_PREFIX)),slots=[],ids=new Set();
  let index=0;
  const next=()=>{try{
   if(index===keys.length){onDone(slots);return;}
   const key=keys[index++],r=store.get(key);
   r.onsuccess=()=>{try{
    const slot=decodeJournalSlot(key,r.result);
    for(const id of [...slot.history.map(h=>h.batch.id),...(slot.batch?[slot.batch.id]:[]),...(slot.envelope?.acknowledgedId?[slot.envelope.acknowledgedId]:[])]){
     if(ids.has(id))throw Error("Duplicate journal operation identity");ids.add(id);
    }
    slots.push(slot);next();
   }catch(e){onError(e);}};
  }catch(e){onError(e);}};
  next();
 }catch(e){onError(e);}};
}

// A confirmed baseline includes the exact local state at adoption. Earlier
// journal records stay physically intact but are no longer transferable.
export function scanJournal(store,onDone,onError){
 const marker=store.get(BASELINE_COVERAGE_KEY);
 marker.onsuccess=()=>{try{
  const value=marker.result?.value;
  if(marker.result&&(!value||value.version!==1||!/^[a-f0-9]{64}$/.test(value.sourceSnapshotId||"")||!Number.isSafeInteger(value.throughSequence)||value.throughSequence<0||!Array.isArray(value.coveredIds)||new Set(value.coveredIds).size!==value.coveredIds.length))throw Error("Invalid baseline journal coverage");
  scanRawJournal(store,slots=>{
   if(!value){onDone(slots);return;}
   const covered=new Set(value.coveredIds);
   const found=new Set();
   const active=slots.map(slot=>{
    if(!slot.envelope&&slot.batch&&slot.batch.sequence<=value.throughSequence){
     if(!covered.has(slot.batch.id))throw Error("Unverified pre-baseline operation");
     found.add(slot.batch.id);
     return {...slot,covered:true,batch:null};
    }
    return slot;
   });
   if(found.size!==covered.size)throw Error("Baseline journal coverage missing");
   onDone(active);
  },onError);
 }catch(e){onError(e);}};
}
