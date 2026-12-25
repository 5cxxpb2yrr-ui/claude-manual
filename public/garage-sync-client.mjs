// Pure client reconciliation. No IndexedDB writes, network requests, or journal deletion.
import {planReconciliation} from "./garage-sync-reconcile.mjs";
const copy=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
// The app omits sourceDocuments when empty. Compare only this optional,
// empty collection semantically; every nonempty collection and record stays exact.
export const comparableSyncState=state=>{const s={...state};delete s.savedAt;if(Array.isArray(s.sourceDocuments)&&s.sourceDocuments.length===0)delete s.sourceDocuments;return s;};
const comparable=comparableSyncState;
// Display ordering is not identity for these three record collections.
// Apply only to saved-local versus reconstructed-local comparison, never
// to operation receipts, checkpoint adoption, ledger or nested arrays.
const UNORDERED_LOCAL_COLLECTIONS=["projects","sourceDocuments","maintenancePlans"];
function sameLocalReplay(a,b){
 const left=comparable(a),right=comparable(b);
 for(const key of UNORDERED_LOCAL_COLLECTIONS){
  const l=left[key],r=right[key];if(l===undefined&&r===undefined)continue;
  if(!Array.isArray(l)||!Array.isArray(r)||l.length!==r.length)return false;
  const index=rows=>{const seen=new Map();for(const row of rows){if(!row||!["string","number"].includes(typeof row.id)||!String(row.id).trim()||seen.has(String(row.id)))return null;seen.set(String(row.id),row);}return seen;};
  const lm=index(l),rm=index(r);if(!lm||!rm||[...lm].some(([id,row])=>!rm.has(id)||!equal(row,rm.get(id))))return false;
  delete left[key];delete right[key];
 }
 return equal(left,right);
}
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const hash=/^[a-f0-9]{64}$/;
export function planClientPull({checkpoint,localState,pending,page,deviceId,validateState}={}){
 const fail=(code,detail={})=>({status:"review-required",conflict:{code,...detail}});
 if(!checkpoint||!hash.test(checkpoint.sourceSnapshotId||"")||!checkpoint.current||!valid(checkpoint.current.revision)||!localState||!Array.isArray(pending)||typeof deviceId!=="string"||!deviceId||typeof validateState!=="function")return fail("invalid-client-baseline");
 if(!page||page.status!=="delta"||page.sourceSnapshotId!==checkpoint.sourceSnapshotId||page.after!==checkpoint.current.revision||!valid(page.through)||!valid(page.serverRevision)||page.serverRevision<page.through||!valid(page.next)||page.next<page.after||page.next>page.through||page.hasMore!==(page.next<page.through)||!Array.isArray(page.entries)||page.entries.length>25||page.entries.length!==page.next-page.after||(page.hasMore&&!page.entries.length))return fail("invalid-delta");
 try{
  const queue=[...pending].sort((a,b)=>a.sequence-b.sequence),ids=new Set(),sequences=new Set();
  for(const batch of queue){
   if(!batch||!valid(batch.sequence)||batch.sequence<1||typeof batch.id!=="string"||!batch.id||ids.has(batch.id)||sequences.has(batch.sequence))return fail("invalid-journal");
   ids.add(batch.id);sequences.add(batch.sequence);
   if(batch.reviewRequired!==false||batch.reason==="Backup recovery")return fail("local-restore-review",{id:batch.id});
  }
  // Reconstruct the local state from its last confirmed checkpoint. Unjournaled
  // differences (including nonportable attachments) must never be overwritten.
  const replay=(start,batches,restoreLocalOrder=false)=>{
   let current=copy(start);
   for(const batch of batches){
    const result=planReconciliation(current,batch,{baseRevision:current.revision,deviceId,validateState});
    if(result.status!=="candidate"){
     const conflict=result.conflict||{code:"unexpected-local-receipt"};
     const op=batch.operations.find(o=>o.collection===conflict.collection&&o.recordId===conflict.recordId);
     const actual=op&&Array.isArray(current.state[op.collection])?current.state[op.collection].find(row=>String(row?.id)===op.recordId):undefined;
     const expected=op?.before;
     const fields=actual&&expected?[...new Set([...Object.keys(actual),...Object.keys(expected)])].filter(k=>!equal(actual[k],expected[k])).slice(0,24):[];
     const diagnostic={sequence:batch.sequence,revision:current.revision,collection:conflict.collection??null,recordId:conflict.recordId??null,operation:op?.kind??null,fields,recordPresent:!!actual,protected:["inventory","inventoryLedger","sourceDocuments"].includes(conflict.collection)};
     if(conflict.collection==="inventory"&&fields.includes("quantity")&&op){
      const saved=(localState.inventory||[]).find(row=>String(row?.id)===op.recordId);
      const safeQuantity=value=>typeof value==="number"&&Number.isFinite(value)&&value>=0?{value,type:"number"}:typeof value==="string"&&value.length<=32&&/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)&&Number.isFinite(Number(value))?{value,type:"text"}:{value:null,type:value==null?"missing":"invalid"};
      const ledgerEvidence=state=>{const rows=(state.inventoryLedger||[]).filter(row=>String(row?.itemId)===op.recordId);const last=rows.at(-1);return {entries:rows.length,onHand:safeQuantity(last?.after?.onHand),reserved:safeQuantity(last?.after?.reserved)};};
      const replayedRows=(current.state.inventoryLedger||[]).filter(row=>String(row?.itemId)===op.recordId),savedRows=(localState.inventoryLedger||[]).filter(row=>String(row?.itemId)===op.recordId);
      const replayedById=new Map(replayedRows.map(row=>[String(row.id),row])),savedById=new Map(savedRows.map(row=>[String(row.id),row]));
      const safeText=value=>typeof value==="string"||typeof value==="number"?String(value).slice(0,160):"";
      const trace=new Map();
      const collect=(operations,kind,position)=>{
       for(const o of operations||[]){
        if(o.collection!=="inventoryLedger"||o.kind!=="create")continue;
        const sources=trace.get(o.recordId)||[];
        sources.push({kind,position,payload:o.after});
        trace.set(o.recordId,sources);
       }
      };
      for(const b of queue)collect(b.operations,"pending",b.sequence);
      for(const a of checkpoint.current.applied)collect(a.batch?.operations,"checkpoint",a.revision);
      const allIds=[...new Set([...savedById.keys(),...replayedById.keys()])];
      const changesStock=row=>{
       const before=safeQuantity(row?.before?.onHand).value,after=safeQuantity(row?.after?.onHand).value;
       return before!==null&&after!==null&&Number(before)!==Number(after);
      };
      const stockDelta=id=>Number(changesStock(savedById.get(id))||changesStock(replayedById.get(id)));
      const different=allIds.filter(id=>!equal(savedById.get(id),replayedById.get(id))).sort((a,b)=>stockDelta(b)-stockDelta(a));
      const rowSummary=row=>row?{type:safeText(row.type),timestamp:safeText(row.timestamp),before:safeQuantity(row.before?.onHand),after:safeQuantity(row.after?.onHand)}:null;
      const entryDetails=different.slice(0,30).map(id=>{
       const savedRow=savedById.get(id),replayedRow=replayedById.get(id),reference=savedRow??replayedRow;
       const sources=trace.get(id)||[];
       const summarize=(kind,format)=>sources.filter(s=>s.kind===kind).slice(0,10).map(s=>({
        ...format(s.position),
        exactPayload:equal(s.payload,reference)
       }));
       const pendingSources=summarize("pending",sequence=>({sequence,stage:sequence<batch.sequence?"Before conflict":sequence===batch.sequence?"Blocked batch":"After conflict"}));
       const checkpointSources=summarize("checkpoint",revision=>({revision}));
       return {id:safeText(id),status:!replayedRow?"Saved only":!savedRow?"Replay only":"Different values",stockChanging:!!stockDelta(id),
        saved:rowSummary(savedRow),replayed:rowSummary(replayedRow),pendingSources,checkpointSources,
        otherSources:Math.max(0,sources.length-pendingSources.length-checkpointSources.length)};
      });
      diagnostic.quantityEvidence={replayed:safeQuantity(actual?.quantity),expected:safeQuantity(expected?.quantity),operationAfter:safeQuantity(op.after?.quantity),saved:safeQuantity(saved?.quantity),replayedLedger:ledgerEvidence(current.state),savedLedger:ledgerEvidence(localState),entryDetails,otherEntryDifferences:Math.max(0,different.length-entryDetails.length)};
     }
     return {conflict,id:batch.id,diagnostic};
    }
    if(restoreLocalOrder){
     // Reproduce the original local list layout only when the journal proves
     // its complete before/after membership. Do not reinterpret server history.
     for(const op of batch.operations.filter(o=>o.kind==="order")){
      const before=current.state[op.collection]||[],after=result.next.state[op.collection]||[];
      const byId=new Map(after.map(row=>[String(row.id),row]));
      if(!equal(before.map(row=>String(row.id)),op.before)||byId.size!==after.length||op.after.length!==after.length||op.after.some(id=>!byId.has(id)))return {conflict:{code:"local-order-unverified"},id:batch.id};
      result.next.state[op.collection]=op.after.map(id=>byId.get(id));
     }
    }
    current=result.next;
   }
   return {current};
  };
  const original=replay(checkpoint.current,queue);
  if(!original.current)return fail("local-journal-conflict",{id:original.id,reason:original.conflict.code,diagnostic:original.diagnostic});
  if(!sameLocalReplay(original.current.state,localState)){
   const ordered=replay(checkpoint.current,queue,true);
   // Strict full-state comparison still applies. A missing or altered record,
   // attachment, setting, or unexplained order cannot be silently accepted.
   if(!ordered.current||!sameLocalReplay(ordered.current.state,localState)){
    const expected=comparable(ordered.current?.state||original.current.state),actual=comparable(localState);
    const differences=[...new Set([...Object.keys(expected),...Object.keys(actual)])].filter(k=>!equal(expected[k],actual[k])).slice(0,20).map(k=>{
     if(!Array.isArray(expected[k])||!Array.isArray(actual[k]))return {field:k,kind:"setting"};
     const a=new Map(expected[k].map(row=>[String(row?.id),row])),b=new Map(actual[k].map(row=>[String(row?.id),row]));
     return {field:k,kind:"collection",localCount:actual[k].length,replayedCount:expected[k].length,localOnly:[...b.keys()].filter(id=>!a.has(id)).length,replayOnly:[...a.keys()].filter(id=>!b.has(id)).length,changed:[...a.keys()].filter(id=>b.has(id)&&!equal(a.get(id),b.get(id))).length,orderDiffers:!equal([...a.keys()],[...b.keys()])};
    });
    return fail("local-state-diverged",{differences});
   }
  }
  let remote=copy(checkpoint.current);const acknowledged=[];
  for(const entry of page.entries){
   if(!entry||entry.revision!==remote.revision+1||entry.id!==entry.batch?.id||!valid(entry.baseRevision)||entry.baseRevision>remote.revision||typeof entry.deviceId!=="string"||!entry.deviceId)return fail("invalid-delta-entry");
   if(entry.deviceId===deviceId){
    const own=queue.find(b=>b.id===entry.id);
    if(!own||!equal(own,entry.batch))return fail("unmatched-own-receipt",{id:entry.id});
    acknowledged.push(entry.id);
   }
   const result=planReconciliation(remote,entry.batch,{baseRevision:entry.baseRevision,deviceId:entry.deviceId,validateState});
   if(result.status!=="candidate"||result.revision!==entry.revision)return fail("remote-replay-conflict",{revision:entry.revision,reason:result.conflict?.code});
   remote=result.next;
  }
  const remaining=queue.filter(b=>!acknowledged.includes(b.id)),merged=replay(remote,remaining);
  if(!merged.current)return fail("pending-local-conflict",{id:merged.id,reason:merged.conflict.code});
  return {status:"candidate",checkpoint:{sourceSnapshotId:checkpoint.sourceSnapshotId,current:remote},localState:{...merged.current.state,...(localState.savedAt!==undefined?{savedAt:localState.savedAt}:{})},acknowledged,pending:copy(remaining),hasMore:page.hasMore,through:page.through};
 }catch{return fail("client-reconciliation-failed");}
}
