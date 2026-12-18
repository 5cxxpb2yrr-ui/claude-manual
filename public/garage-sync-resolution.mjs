// Deliberately narrow explicit resolution: a single journaled vehicle name edit.
// No database writes or network transfers; callers must archive the superseded batch
// atomically with any eventual checkpoint update.
import {planClientPull,comparableSyncState} from "./garage-sync-client.mjs";
import {planReconciliation} from "./garage-sync-reconcile.mjs";
const copy=x=>JSON.parse(JSON.stringify(x));
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const nameValid=x=>typeof x==="string"&&x.trim().length>0&&x.length<=200;
const exceptName=x=>{const row=copy(x);delete row.name;return row;};
export function planExplicitResolution(input,decision){
 const fail=code=>({status:"review-required",conflict:{code}});
 try{
  const {checkpoint,localState,pending,page,deviceId,validateState}=input;
  if(!decision||!["keep-local","keep-server"].includes(decision.choice)||decision.confirmed!==true)return fail("explicit-confirmation-required");
  if(!Array.isArray(pending)||pending.length!==1||!page||page.hasMore||page.next!==page.serverRevision||page.through!==page.next)return fail("complex-conflict-review");
  const original=pending[0],op=original.operations?.[0];
  if(original.reviewRequired!==false||original.operations?.length!==1||op?.kind!=="update"||op.collection!=="vehicles"||!op.before||!op.after||!nameValid(op.before.name)||!nameValid(op.after.name)||!equal(exceptName(op.before),exceptName(op.after)))return fail("protected-or-complex-change");
  if(decision.batchId!==original.id||decision.recordId!==op.recordId||decision.expectedRevision!==page.next||decision.expectedLocalName!==op.after.name)return fail("review-changed");
  const initial=planClientPull(input);
  if(initial.status!=="review-required"||initial.conflict.code!=="pending-local-conflict"||initial.conflict.id!==original.id)return fail("not-resolvable-conflict");
  const remote=planClientPull({checkpoint,localState:checkpoint.current.state,pending:[],page,deviceId,validateState});
  if(remote.status!=="candidate")return fail("remote-review-required");
  const serverRecord=remote.checkpoint.current.state.vehicles.find(r=>String(r.id)===op.recordId);
  if(!serverRecord||!nameValid(serverRecord.name)||serverRecord.name===op.after.name||serverRecord.name===op.before.name)return fail("not-resolvable-conflict");
  if(decision.expectedServerName!==serverRecord.name)return fail("review-changed");
  const archived={version:1,batch:copy(original),decision:decision.choice,sourceSnapshotId:checkpoint.sourceSnapshotId,serverRevision:page.next,recordId:op.recordId,serverRecord:copy(serverRecord)};
  if(decision.choice==="keep-server")return {status:"resolution-candidate",checkpoint:remote.checkpoint,localState:{...remote.localState,...(localState.savedAt!==undefined?{savedAt:localState.savedAt}:{})},pending:[],superseded:[archived]};
  if(!uuid.test(decision.newId||"")||decision.newId===original.id||remote.checkpoint.current.applied.some(x=>x.deviceId===deviceId&&x.id===decision.newId)||!Number.isSafeInteger(decision.sequence)||decision.sequence<=original.sequence||typeof decision.createdAt!=="string"||!Number.isFinite(Date.parse(decision.createdAt)))return fail("invalid-new-operation");
  const replacement={version:1,id:decision.newId,sequence:decision.sequence,createdAt:decision.createdAt,reason:"Explicit conflict resolution",reviewRequired:false,operations:[{kind:"update",collection:"vehicles",recordId:op.recordId,before:copy(serverRecord),after:{...copy(serverRecord),name:op.after.name}}]};
  const replay=planReconciliation(remote.checkpoint.current,replacement,{baseRevision:page.next,deviceId,validateState});
  if(replay.status!=="candidate")return fail("replacement-validation-failed");
  return {status:"resolution-candidate",checkpoint:remote.checkpoint,localState:{...replay.next.state,...(localState.savedAt!==undefined?{savedAt:localState.savedAt}:{})},pending:[replacement],superseded:[archived]};
 }catch{return fail("resolution-review-required");}
}


 // Narrow, pure recovery candidate for an intentionally deleted inventory item.
 // Never writes or changes the checkpoint. A later transactional caller must
 // archive every superseded original and retain the reviewed replacement.
 export function planDeletedInventoryRecovery(input,decision){
  const fail=code=>({status:"review-required",conflict:{code}});
  try{
   const {checkpoint,localState,pending,page,deviceId,validateState}=input;
   const id=decision?.recordId;
   if(decision?.confirmed!==true||typeof id!=="string"||!id||!uuid.test(decision.newId||"")||!Number.isSafeInteger(decision.sequence)||!Number.isFinite(Date.parse(decision.createdAt)))return fail("explicit-confirmation-required");
   if(!Array.isArray(pending)||!pending.length||decision.sequence<=Math.max(...pending.map(b=>b.sequence))||pending.some(b=>b.id===decision.newId)||checkpoint.current.applied.some(a=>a.id===decision.newId))return fail("invalid-new-operation");
   if(page?.entries?.length!==0||page.hasMore||page.next!==page.serverRevision||page.next!==checkpoint.current.revision||decision.expectedRevision!==page.next)return fail("remote-review-required");
   const initial=planClientPull(input),d=initial.conflict?.diagnostic;
   if(initial.conflict?.code!=="local-journal-conflict"||initial.conflict.reason!=="stale-record"||d?.collection!=="inventory"||d.recordId!==id||d.fields.length!==1||d.fields[0]!=="quantity"||d.sequence!==decision.expectedSequence)return fail("not-deleted-inventory-conflict");
   if(localState.inventory.some(r=>String(r.id)===id)||validateState(localState).length)return fail("saved-deletion-not-verified");
   const baseline=checkpoint.current.state,baseItem=baseline.inventory.find(r=>String(r.id)===id);
   if(!baseItem||baseItem.stockAllocations?.length||Number(baseItem.reservedQuantity||0)!==0)return fail("protected-stock-review");
   const savedLedger=localState.inventoryLedger.filter(r=>String(r.itemId)===id);
   if(savedLedger.at(-1)?.present!==false||savedLedger.at(-1)?.after?.onHand!==0||savedLedger.at(-1)?.after?.reserved!==0)return fail("missing-removal-evidence");
   const ledgerIds=new Set(savedLedger.map(r=>String(r.id)));
   const targetOnly=op=>{
    if(op.collection==="inventory")return op.kind==="order"?equal(op.before.filter(x=>x!==id),op.after.filter(x=>x!==id)):op.recordId===id&&["update","delete"].includes(op.kind);
    if(op.collection==="inventoryLedger")return op.kind==="order"?equal(op.before.filter(x=>!ledgerIds.has(x)),op.after.filter(x=>!ledgerIds.has(x))):op.kind==="create"&&ledgerIds.has(op.recordId)&&String(op.after?.itemId)===id&&equal(op.after,savedLedger.find(r=>String(r.id)===op.recordId));
    return false;
   };
   const touches=op=>op.kind==="order"?!equal(op.before,op.after)&&targetOnly(op):op.collection==="inventory"&&op.recordId===id||op.collection==="inventoryLedger"&&ledgerIds.has(op.recordId);
   const affected=[],retained=[];
   for(const batch of pending){
    if(batch.operations.some(touches)){
     if(!batch.operations.every(targetOnly))return fail("mixed-batch-review");
     affected.push(batch);
    }else retained.push(batch);
   }
   if(!affected.some(b=>b.sequence===d.sequence)||!affected.some(b=>b.operations.some(o=>o.collection==="inventory"&&o.kind==="delete"&&o.recordId===id)))return fail("missing-deletion-journal");
   let current=copy(checkpoint.current);
   for(const batch of [...retained].sort((x,y)=>x.sequence-y.sequence)){
    const step=planReconciliation(current,batch,{baseRevision:current.revision,deviceId,validateState});
    if(step.status!=="candidate")return fail("unrelated-journal-review");
    current=step.next;
   }
   const item=current.state.inventory.find(r=>String(r.id)===id);
   if(!equal(item,baseItem))return fail("protected-stock-review");
   const existing=new Map(current.state.inventoryLedger.map(r=>[String(r.id),r]));
   if(savedLedger.some(r=>existing.has(String(r.id))&&!equal(existing.get(String(r.id)),r)))return fail("immutable-ledger-review");
   const missing=savedLedger.filter(r=>!existing.has(String(r.id)));
   const knownIds=new Set(affected.flatMap(b=>b.operations.filter(o=>o.collection==="inventoryLedger"&&o.kind==="create").map(o=>o.recordId)));
   const unjournaled=missing.filter(r=>!knownIds.has(String(r.id)));
   if(unjournaled.length!==1||unjournaled[0].type!=="stock-adjustment"||unjournaled[0].before?.reserved!==0||unjournaled[0].after?.reserved!==0||unjournaled[0].before?.onHand!==Number(item.quantity)||unjournaled[0].after?.onHand!==0||unjournaled[0].present!==true||checkpoint.current.applied.some(a=>a.batch?.operations?.some(o=>o.collection==="inventoryLedger"&&o.recordId===String(unjournaled[0].id))))return fail("missing-adjustment-not-proven");
   if(decision.expectedMovementId!==String(unjournaled[0].id))return fail("review-changed");
   const replacement={version:1,id:decision.newId,sequence:decision.sequence,createdAt:decision.createdAt,reason:"Reviewed deleted inventory recovery",reviewRequired:false,operations:[{kind:"delete",collection:"inventory",recordId:id,before:copy(item)},...missing.map(row=>({kind:"create",collection:"inventoryLedger",recordId:String(row.id),after:copy(row)}))]};
   // Preserve interleaved ledger history: only insert the recovered rows into
   // their saved positions, never change the relative order of existing rows.
   const oldIds=current.state.inventoryLedger.map(r=>String(r.id)),savedIds=localState.inventoryLedger.map(r=>String(r.id)),missingIds=new Set(missing.map(r=>String(r.id)));
   const appended=[...oldIds,...missing.map(r=>String(r.id))];
   if(!equal(appended,savedIds)&&equal(savedIds.filter(id=>!missingIds.has(id)),oldIds)&&savedIds.length===appended.length&&new Set(savedIds).size===savedIds.length&&appended.every(id=>savedIds.includes(id))){
    replacement.operations.push({kind:"order",collection:"inventoryLedger",before:oldIds,after:savedIds});
   }
   const additional=[];let restoredDocuments=[],expectedState=localState;
   if(decision.includeRemaining===true){
    const provisional=planReconciliation(current,replacement,{baseRevision:current.revision,deviceId,validateState});
    if(provisional.status!=="candidate")return fail("inventory-recovery-preview-invalid");
    const replayed=provisional.next.state;
    for(const collection of ["logs","vendorOrders","sourceDocuments"]){
     const before=replayed[collection],after=localState[collection];
     if(equal(before,after))continue;
     // Older snapshots can contain an explicit empty array even when the
     // current serializer omits the field. This is not a document deletion.
     if(collection==="sourceDocuments"&&after===undefined&&Array.isArray(before)&&before.length===0){
      additional.push({collection,addedIds:[],recordCount:0,orderChanged:false,initialized:false,emptyEquivalent:true});continue;
     }
     // Restore only the documents already present in the verified replay.
     // No new document operations, guessed contents, or explicit deletions are allowed.
     if(collection==="sourceDocuments"&&after===undefined&&Array.isArray(before)&&before.length>0&&decision.restoreMissingDocuments===true){
      if(before.length>30||before.some(row=>!row?.id||current.tombstones.some(x=>x.collection==="sourceDocuments"&&x.recordId===String(row.id)))||new Set(before.map(row=>String(row.id))).size!==before.length)return fail("document-restoration-review");
      restoredDocuments=copy(before);
      expectedState={...localState,sourceDocuments:restoredDocuments};
      if(validateState(expectedState).length)return fail("document-restoration-invalid");
      additional.push({collection,addedIds:[],recordCount:before.length,orderChanged:false,initialized:false,restoredIds:before.map(row=>String(row.id)),restoredLabels:before.map(row=>String(row.source?.name||row.title||row.label||row.id).slice(0,120))});
      continue;
     }
     if(!Array.isArray(after)||(!Array.isArray(before)&&!(collection==="sourceDocuments"&&before===undefined))){
      const shape=value=>value===undefined?"Omitted":value===null?"Null":Array.isArray(value)?value.length+" records":typeof value;
      return {status:"review-required",conflict:{code:"remaining-collection-review",replayCode:"collection-representation-mismatch",differences:[{field:collection,kind:"shape",savedShape:shape(after),replayedShape:shape(before)}]}};
     }
     const previous=before??[],oldMap=new Map(previous.map(row=>[String(row.id),row])),newMap=new Map(after.map(row=>[String(row.id),row]));
     if(oldMap.size!==previous.length||newMap.size!==after.length||previous.some(row=>!equal(row,newMap.get(String(row.id)))))return fail("remaining-record-review");
     const added=after.filter(row=>!oldMap.has(String(row.id)));
     if(collection==="logs"&&added.length||collection==="vendorOrders"&&added.length>1||collection==="sourceDocuments"&&added.length>30)return fail("remaining-scope-review");
     for(const row of added){
      const recordId=String(row.id);
      if(current.applied.some(a=>a.batch?.operations?.some(o=>o.collection===collection&&o.recordId===recordId))||pending.some(b=>b.operations.some(o=>o.collection===collection&&o.recordId===recordId))||current.tombstones.some(x=>x.collection===collection&&x.recordId===recordId))return fail("remaining-record-history-review");
      replacement.operations.push({kind:"create",collection,recordId,after:copy(row)});
     }
     const beforeIds=previous.map(row=>String(row.id)),afterIds=after.map(row=>String(row.id));
     if(!equal(beforeIds,afterIds)||!Array.isArray(before))replacement.operations.push({kind:"order",collection,before:beforeIds,after:afterIds});
     additional.push({collection,addedIds:added.map(row=>String(row.id)),recordCount:after.length,orderChanged:!equal([...beforeIds,...added.map(row=>String(row.id))],afterIds),initialized:!Array.isArray(before)});
    }
    if(additional.length)replacement.reason="Reviewed additive database recovery";
   }
   const candidatePending=[...retained,replacement];
   const verified=planClientPull({...input,localState:expectedState,pending:candidatePending});
   const comparable=comparableSyncState;
   if(verified.status!=="candidate"||verified.acknowledged.length||!equal(comparable(verified.localState),comparable(expectedState))){
    const conflict=verified.conflict||{};
    return {status:"review-required",conflict:{code:"full-state-replay-mismatch",replayCode:conflict.code||"candidate-state-differs",replayReason:conflict.reason||"",differences:(conflict.differences||[]).slice(0,20),diagnostic:conflict.diagnostic?{sequence:conflict.diagnostic.sequence,collection:conflict.diagnostic.collection,fields:conflict.diagnostic.fields}:null}};
   }
   return {status:"deleted-inventory-recovery-candidate",recordId:id,movementId:decision.expectedMovementId,checkpoint:verified.checkpoint,localState:verified.localState,pending:candidatePending,superseded:affected.map(copy),additional,restoredDocuments};
  }catch{return fail("inventory-recovery-review-required");}
 }
