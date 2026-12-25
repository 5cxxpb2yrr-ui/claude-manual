// Review-only reconstruction of missing journal operations from the exact
// synchronized checkpoint and committed local records. No automatic restore.
import {planReconciliation} from "./garage-sync-reconcile.mjs";
import {planClientPull,comparableSyncState} from "./garage-sync-client.mjs";
import {createDocumentCodec} from "./garage-sync-document-codec.mjs";
import {attachmentDescriptors,attachmentIssues} from "./garage-sync-attachment-state.mjs";
import {describeAttachmentBytes} from "./garage-sync-attachments.mjs";
import {validateSyncState} from "./garage-sync-validator.mjs";
const fields=["logs","projects","inventory","inventoryLedger","maintenancePlans","sourceDocuments"];
const HASH=/^[a-f0-9]{64}$/;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(canonical(x))))),b=>b.toString(16).padStart(2,"0")).join("");
const records=({savedAt,createdAt,snapshotReason,...state})=>state;
export const recoveryFingerprint=state=>digest(records(state));
const fail=code=>({status:"review-required",code});
const validate=state=>[...validateSyncState(state),...attachmentIssues(state)];
const id=r=>String(r.id);
export async function planUnjournaledRecovery({checkpoint,localState,pending,page,deviceId,expectedRevision,expectedSourceFingerprint,expectedLocalFingerprint,sequence,batchId,readAttachment,createdAt="2026-12-25T00:00:00Z"}={}){
 try{
  if(!checkpoint?.current||!HASH.test(checkpoint.sourceSnapshotId||"")||checkpoint.current.revision!==expectedRevision||!localState||!Array.isArray(pending)||pending.length||!deviceId||!Number.isSafeInteger(sequence)||sequence<1||!batchId)return fail("checkpoint-or-journal-not-ready");
  if(page?.status!=="delta"||page.sourceSnapshotId!==checkpoint.sourceSnapshotId||page.after!==expectedRevision||page.through!==expectedRevision||page.next!==expectedRevision||page.serverRevision!==expectedRevision||page.hasMore!==false||!Array.isArray(page.entries)||page.entries.length)return fail("server-revision-changed");
  const before=checkpoint.current.state;
  if(!HASH.test(expectedSourceFingerprint||"")||!HASH.test(expectedLocalFingerprint||"")||await recoveryFingerprint(before)!==expectedSourceFingerprint||await recoveryFingerprint(localState)!==expectedLocalFingerprint)return fail("record-fingerprint-differs");
  if(validate(before).length||validate(localState).length)return fail("state-or-attachment-integrity");
  const a=comparableSyncState(before),b=comparableSyncState(localState);
  for(const key of new Set([...Object.keys(a),...Object.keys(b)]))if(!fields.includes(key)&&!eq(a[key],b[key]))return fail("unapproved-collection-or-setting");
  const operations=[],summary=[];
  for(const collection of fields){
   const old=a[collection]||[],next=b[collection]||[];
   if(!Array.isArray(old)||!Array.isArray(next))return fail("invalid-collection");
   const map=new Map(old.map(row=>[id(row),row])),now=new Map(next.map(row=>[id(row),row]));
   if(map.size!==old.length||now.size!==next.length||[...map.keys()].some(key=>!now.has(key)))return fail("missing-server-record");
   const added=[],changed=[];
   for(const row of next){
    const previous=map.get(id(row));
    if(!previous){operations.push({kind:"create",collection,recordId:id(row),after:row});added.push({id:id(row),title:String(row.title||row.description||row.serviceType||row.name||row.source?.name||"New record").slice(0,160)});}
    else if(!eq(previous,row)){
     if(!["projects","inventory"].includes(collection))return fail("unapproved-update");
     const changedFields=[...new Set([...Object.keys(previous),...Object.keys(row)])].filter(k=>!eq(previous[k],row[k]));
     operations.push({kind:"update",collection,recordId:id(row),before:previous,after:row});
     changed.push({id:id(row),title:String(row.title||row.description||row.name||"Updated record").slice(0,160),fields:changedFields});
    }
   }
   const beforeIds=old.map(id),afterIds=next.map(id),newIds=afterIds.filter(key=>!map.has(key)),appendOrder=[...beforeIds,...newIds];
   if(!eq(afterIds.filter(key=>map.has(key)),beforeIds))return fail("existing-order-changed");
   const orderDiffers=!eq(appendOrder,afterIds);
   if(orderDiffers){if(collection==="inventoryLedger")return fail("ledger-order-changed");operations.push({kind:"order",collection,before:beforeIds,after:afterIds});}
   if(added.length||changed.length||orderDiffers)summary.push({collection,added,changed,orderDiffers});
  }
  if(!operations.length)return fail("no-recovery-needed");
  const batch={version:1,id:batchId,sequence,reason:"Reviewed unjournaled local records",reviewRequired:false,createdAt,operations};
  const server=planReconciliation(checkpoint.current,batch,{baseRevision:expectedRevision,deviceId,validateState:validate});
  if(server.status!=="candidate")return fail(server.conflict?.code||"candidate-replay-failed");
  const client=planClientPull({checkpoint,localState,pending:[batch],page,deviceId,validateState:validate});
  if(client.status!=="candidate")return fail(client.conflict?.code||"client-replay-failed");
  // Server replay may append additional records rather than retain their
  // display ordering. Every record's nested state must remain identical.
  for(const collection of fields){
   const exact=(v=>[...(v||[])].sort((x,y)=>id(x).localeCompare(id(y))));
   if(!eq(exact(server.next.state[collection]),exact(localState[collection])))return fail("record-replay-mismatch");
  }
  if(!eq(server.next.state.inventoryLedger,localState.inventoryLedger))return fail("ledger-replay-mismatch");
  // Read and hash originals locally, not uploaded during review. Simulate
  // the usual documentWire encoding to enforce real 1MiB staged-batch limit.
  const codec=createDocumentCodec({upload:async(_blob,d)=>d,download:async()=>{throw Error("No remote original needed");}});
  const wire=await codec.encodeBatch(batch);
  if(new TextEncoder().encode(JSON.stringify(wire)).length>1024*1024)return fail("batch-size-limit");
  const prior=new Set(attachmentDescriptors(before).map(x=>JSON.stringify(x)));
  for(const d of attachmentDescriptors(localState))if(!prior.has(JSON.stringify(d))){
   if(typeof readAttachment!=="function")return fail("attachment-review-unavailable");
   const blob=await readAttachment(d.id),bytes=await describeAttachmentBytes(blob);
   if(bytes.sha256!==d.sha256||bytes.size!==d.size)return fail("attachment-checksum-differs");
  }
  return {status:"unjournaled-recovery-candidate",expectedRevision,expectedSourceFingerprint,expectedLocalFingerprint,summary,batch,wireBytes:new TextEncoder().encode(JSON.stringify(wire)).length};
 }catch{return fail("recovery-review-failed");}
}
