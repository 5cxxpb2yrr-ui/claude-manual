import {createDocumentCodec,decodeDocumentPage} from "./garage-sync-document-codec.mjs";
import {createAttachmentTransport} from "./garage-sync-attachments.mjs";
import {attachmentIssues} from "./garage-sync-attachment-state.mjs";
import {createAttachmentLifecycle} from "./garage-sync-attachment-lifecycle.mjs";
// Explicit synchronization session. No background writes or automatic conflict choices.
import {readReviewSnapshot} from "./garage-sync-review.mjs";
import {applyClientDelta} from "./garage-sync-storage.mjs";
import {planClientPull} from "./garage-sync-client.mjs";
import {verifyBaselineBytes,adoptConfirmedBaseline} from "./garage-sync-local-baseline.mjs";
import {planExplicitResolution} from "./garage-sync-resolution.mjs";
import {applyExplicitResolution} from "./garage-sync-resolution-storage.mjs";
import {validateSyncState} from "./garage-sync-validator.mjs";
const MAX=1024*1024,HASH=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),n=>n.toString(16).padStart(2,"0")).join("");
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const comparable=x=>{const c={...x};delete c.savedAt;return JSON.stringify(canonical(c));};
export const sameSyncState=(a,b)=>!!a&&!!b&&comparable(a)===comparable(b);
const safeState=state=>[...validateSyncState(state),...attachmentIssues(state)];
export function createSyncSession({db,deviceId,fetcher=fetch,validator=safeState}={}){
 if(!db||!uuid.test(deviceId||""))throw Error("Register this device before synchronization.");
 const lifecycle=createAttachmentLifecycle({db,deviceId,fetcher}),transport=createAttachmentTransport({deviceId,fetcher});
 // Bound the byte cache to one page or batch, not the entire synchronization session.
 const documentCodec=()=>createDocumentCodec(transport);
 const root="/api/garage-backup/",opts={credentials:"same-origin",redirect:"error",cache:"no-store"};
 const headers={"x-backup-device-id":deviceId};
 async function call(path,body,extra={}){
  const response=await fetcher(root+path,{...opts,headers:{...headers,...(body!==undefined?{"content-type":"application/json"}:{}),...extra},...(body!==undefined?{method:"POST",body:typeof body==="string"?body:JSON.stringify(body)}:{})});
  const value=await response.json();
  if(!response.ok)throw Error(value.error||value.status||"Synchronization request failed ("+response.status+")");
  return value;
 }
 const status=()=>call("sync/revisions");
 async function delta(after,through,pending){
  const page=await call("sync/delta?documentWire=1&after="+after+(through===undefined?"":"&through="+through));
  return page.documentWire===1?decodeDocumentPage(page,documentCodec(),{deviceId,pending,freshCodec:documentCodec}):page;
 }
 async function reviewBaseline(id){
  if(!HASH.test(id||""))throw Error("Select a verified backup.");
  const local=await readReviewSnapshot(db);
  if(local.checkpoint)throw Error("This device already has a synchronization checkpoint.");
  const remote=await status();
  if(remote.initialized&&remote.sourceSnapshotId!==id)throw Error("Select the existing server baseline, not a different backup.");
  const serverReview=!remote.initialized?await call("sync/baseline/review?snapshotId="+id):null;
  const response=await fetcher(root+"snapshots/"+id,{...opts,headers});
  if(!response.ok||response.headers.get("x-backup-sha256")!==id)throw Error("Baseline backup download could not be verified.");
  const bytes=new Uint8Array(await response.arrayBuffer()),raw=await verifyBaselineBytes(bytes,id,state=>validator===safeState?validateSyncState(state):validator(state)),prepared=await lifecycle.prepareBaseline(raw,local.localState),state=prepared.remote;
  if(validator(state).length)throw Error("Local synchronization integrity validation failed. No records were replaced.");
  if(!local.localState||comparable(prepared.local)!==comparable(state)){
   const keys=[...new Set([...Object.keys(prepared.local||{}),...Object.keys(state)])].filter(k=>k!=="savedAt"&&JSON.stringify(canonical(prepared.local?.[k]))!==JSON.stringify(canonical(state[k])));
   const known=["schemaVersion","maintenanceSetupVersion","vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance","sourceDocuments"];
   throw Error("Local records differ from this backup. Review "+(keys.filter(k=>known.includes(k)).join(", ")||"additional metadata")+". No records were replaced.");
  }
  return {snapshotId:id,serverInitialized:remote.initialized,counts:Object.fromEntries(["vehicles","logs","projects","inventory","vendorOrders","sourceDocuments"].map(k=>[k,(state[k]||[]).length])),historicalBatches:local.pending.length,backupBytes:bytes.byteLength,normalizedBytes:serverReview?.report?.normalizedBytes??null,revisionCapacityBytes:serverReview?.report?.revisionCapacityBytes??null};
 }
 async function confirmBaseline(id,confirmed){
  if(confirmed!==true)throw Error("Explicit baseline approval required.");
  await reviewBaseline(id);
  const response=await fetcher(root+"snapshots/"+id,{...opts,headers});
  if(!response.ok||response.headers.get("x-backup-sha256")!==id)throw Error("Baseline backup unavailable.");
  const bytes=new Uint8Array(await response.arrayBuffer()),raw=await verifyBaselineBytes(bytes,id,state=>validator===safeState?validateSyncState(state):validator(state)),local=await readReviewSnapshot(db),prepared=await lifecycle.prepareBaseline(raw,local.localState,{persist:true});
  if(local.checkpoint||validator(prepared.remote).length||comparable(prepared.local)!==comparable(prepared.remote))throw Error("Local state changed; review again.");
  const receipt=await call("sync/baseline/confirm",{snapshotId:id,confirmation:"INITIALIZE FROM THIS BACKUP"});
  return adoptConfirmedBaseline(db,{bytes,snapshotId:id,receipt,confirmation:"ADOPT MATCHING BASELINE",validateState:validator,prepare:async raw=>{const normalized=await lifecycle.prepareBaseline(raw,local.localState);return {state:normalized.remote,local:normalized.local,original:local.localState};}});
 }
 async function pull(maxPages=100){
  let through,applied=0;
  for(let i=0;i<maxPages;i++){
   const snapshot=await readReviewSnapshot(db);
   if(!snapshot.checkpoint)return {status:"baseline-required",applied};
   if(validator(snapshot.localState).length||validator(snapshot.checkpoint.current.state).length)return {status:"review-required",conflict:{code:"state-or-attachment-review"},applied};
   const page=await delta(snapshot.checkpoint.current.revision,through,snapshot.pending);
   const plan=planClientPull({...snapshot,page,deviceId,validateState:validator});
   if(plan.status!=="candidate")return {...plan,applied};
   await lifecycle.prepareIncoming(plan.localState);
   if(page.entries.length){
    const result=await applyClientDelta(db,{page,deviceId,validateState:validator});
    if(result.status!=="applied")return {...result,applied};
    applied+=page.entries.length;
   }
   if(!page.hasMore)return {status:"pulled",applied,revision:page.next,documentWire:page.documentWire===1};
   through=page.through;
  }
  return {status:"more-work",applied};
 }
 async function synchronize({maxBatches=50,maxPages=100}={}){
  if(!Number.isSafeInteger(maxBatches)||maxBatches<1||maxBatches>50||!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>100)throw Error("Invalid synchronization limits");
  let sent=0,pulled=0;
  for(let i=0;i<maxBatches;i++){
   const incoming=await pull(maxPages);pulled+=incoming.applied||0;
   if(incoming.status!=="pulled")return {...incoming,sent,pulled};
   const snapshot=await readReviewSnapshot(db);
   if(!snapshot.checkpoint||snapshot.checkpoint.current.revision!==incoming.revision)return {status:"review-required",sent,pulled,conflict:{code:"local-checkpoint-changed"}};
   const batch=[...snapshot.pending].sort((a,b)=>a.sequence-b.sequence)[0];
   if(!batch)return {status:"synchronized",revision:incoming.revision,sent,pulled};
   const empty={status:"delta",sourceSnapshotId:snapshot.checkpoint.sourceSnapshotId,after:incoming.revision,through:incoming.revision,serverRevision:incoming.revision,next:incoming.revision,hasMore:false,entries:[]};
   const plan=planClientPull({...snapshot,page:empty,deviceId,validateState:validator});
   if(plan.status!=="candidate")return {...plan,sent,pulled};
   const wireBatch=incoming.documentWire?await documentCodec().encodeBatch(batch):batch;
   const body=JSON.stringify(wireBatch),bytes=new TextEncoder().encode(body);
   if(bytes.length>MAX)return {status:"review-required",sent,pulled,conflict:{code:"batch-size-limit"}};
   await lifecycle.uploadBatch(batch);
   const checksum=await digest(bytes),staged=await call("sync/batches",body,{"x-sync-sha256":checksum});
   if(staged.staged!==true||staged.applied!==false||staged.id!==batch.id||staged.checksum!==checksum)throw Error("Staged operation receipt mismatch.");
   const committed=await call("sync/commit",{id:batch.id,checksum,baseRevision:incoming.revision});
   if(committed.applied!==true||committed.id!==batch.id||committed.checksum!==checksum||!["committed","duplicate"].includes(committed.status))throw Error("Commit receipt mismatch. Retain local journal.");
   // Only a verified delta receipt may acknowledge the journal. A lost
   // response is recovered on the next pull rather than blindly resending.
   sent++;
  }
  const incoming=await pull(maxPages);return {...incoming,sent,pulled:pulled+(incoming.applied||0),status:incoming.status==="pulled"?"more-work":incoming.status};
 }
 async function resolutionOffer(){
  const snapshot=await readReviewSnapshot(db);if(!snapshot.checkpoint||snapshot.pending.length!==1)return null;
  const page=await delta(snapshot.checkpoint.current.revision,undefined,snapshot.pending),batch=snapshot.pending[0],op=batch.operations?.[0];
  if(!op||op.collection!=="vehicles"||op.kind!=="update")return null;
  const remote=planClientPull({checkpoint:snapshot.checkpoint,localState:snapshot.checkpoint.current.state,pending:[],page,deviceId,validateState:validator});
  if(remote.status!=="candidate")return null;
  const server=remote.checkpoint.current.state.vehicles.find(r=>String(r.id)===op.recordId);
  const offer={batchId:batch.id,recordId:op.recordId,expectedRevision:page.next,expectedLocalName:op.after?.name,expectedServerName:server?.name};
  const plan=planExplicitResolution({...snapshot,page,deviceId,validateState:validator},{...offer,choice:"keep-server",confirmed:true});
  return plan.status==="resolution-candidate"?offer:null;
 }
 async function resolve(offer,choice,confirmed){
  if(confirmed!==true||!offer)throw Error("Explicit conflict approval required.");
  const snapshot=await readReviewSnapshot(db);
  if(!snapshot.checkpoint)throw Error("Synchronization baseline required.");
  const page=await delta(snapshot.checkpoint.current.revision,undefined,snapshot.pending);
  const decision={...offer,choice,confirmed:true,newId:crypto.randomUUID()};
  const seq=Math.max(0,...snapshot.pending.map(b=>b.sequence))+1;
  const plan=planExplicitResolution({...snapshot,page,deviceId,validateState:validator},{...decision,sequence:seq,createdAt:new Date().toISOString()});
  if(plan.status==="resolution-candidate")await lifecycle.prepareIncoming(plan.localState);
  return applyExplicitResolution(db,{page,deviceId,validateState:validator,decision});
 }
 return {status,reviewBaseline,confirmBaseline,synchronize,resolutionOffer,resolve};
}
