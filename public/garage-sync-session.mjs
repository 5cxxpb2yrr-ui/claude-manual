import {createDocumentCodec,decodeDocumentPage} from "./garage-sync-document-codec.mjs";
import {createAttachmentTransport} from "./garage-sync-attachments.mjs";
import {attachmentIssues} from "./garage-sync-attachment-state.mjs";
import {createAttachmentLifecycle} from "./garage-sync-attachment-lifecycle.mjs";
// Explicit synchronization session. No background writes or automatic conflict choices.
import {readReviewSnapshot} from "./garage-sync-review.mjs";
import {applyClientDelta} from "./garage-sync-storage.mjs";
import {planClientPull,comparableSyncState} from "./garage-sync-client.mjs";
import {verifyBaselineBytes,adoptConfirmedBaseline,adoptReviewedMain,captureMainArchive,verifyArchiveAfterPreparation} from "./garage-sync-local-baseline.mjs";
import {planExplicitResolution,planDeletedInventoryRecovery} from "./garage-sync-resolution.mjs";
import {applyExplicitResolution,applyDeletedInventoryRecovery} from "./garage-sync-resolution-storage.mjs";
import {validateSyncState} from "./garage-sync-validator.mjs";
import {verifyRecoveryDocuments} from "./garage-sync-recovery-documents.mjs";
const MAX=1024*1024,HASH=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),n=>n.toString(16).padStart(2,"0")).join("");
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const comparable=x=>JSON.stringify(canonical(comparableSyncState(x)));
export const sameSyncState=(a,b)=>!!a&&!!b&&comparable(a)===comparable(b);
const safeState=state=>[...validateSyncState(state),...attachmentIssues(state)];
const collections=["vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance","sourceDocuments"];
// Bounded local-only diagnostics. No original bytes or record payloads are exposed.
export function describeBaselineDifferences(local,server,revision){
 const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
 const groups=[];
 for(const collection of collections){
  const a=local?.[collection],b=server?.[collection];
  if(equal(a,b))continue;
  const rowsA=Array.isArray(a)?a:[],rowsB=Array.isArray(b)?b:[];
  const index=rows=>new Map(rows.map(row=>[String(row?.id),row]));
  const x=index(rowsA),y=index(rowsB);
  const onlyLocal=[...x.keys()].filter(k=>!y.has(k)),onlyServer=[...y.keys()].filter(k=>!x.has(k));
  const changed=[...x.keys()].filter(k=>y.has(k)&&!equal(x.get(k),y.get(k)));
  const details=changed.slice(0,8).map(id=>{const l=x.get(id),r=y.get(id);return {recordId:id,label:String(l?.name||l?.title||l?.description||id).slice(0,120),fields:[...new Set([...Object.keys(l||{}),...Object.keys(r||{})])].filter(k=>!equal(l?.[k],r?.[k])).slice(0,12)};});
  groups.push({collection,localCount:rowsA.length,serverCount:rowsB.length,onlyLocal:onlyLocal.length,onlyServer:onlyServer.length,changed:changed.length,orderDiffers:!equal([...x.keys()],[...y.keys()]),details});
 }
 const other=[...new Set([...Object.keys(local||{}),...Object.keys(server||{})])].filter(k=>k!=="savedAt"&&!collections.includes(k)&&!equal(local?.[k],server?.[k]));
 return {revision,groups,otherFields:other.slice(0,12)};
}
export function createSyncSession({db,deviceId,fetcher=fetch,validator=safeState}={}){
 if(!db||!uuid.test(deviceId||""))throw Error("Register this device before synchronization.");
 const lifecycle=createAttachmentLifecycle({db,deviceId,fetcher}),transport=createAttachmentTransport({deviceId,fetcher});
 // Bound the byte cache to one page or batch, not the entire synchronization session.
 const documentCodec=()=>createDocumentCodec(transport);
 const root="/api/garage-backup/",opts={credentials:"same-origin",redirect:"error",cache:"no-store"};
 const headers={"x-backup-device-id":deviceId};
 async function call(path,body,extra={}){
  const response=await fetcher(root+path,{...opts,headers:{...headers,...(body!==undefined?{"content-type":"application/json"}:{}),...extra},...(body!==undefined?{method:"POST",body:typeof body==="string"?body:JSON.stringify(body)}:{})});
  if(response.status===401||response.status===403){const e=Error("Synchronization authorization unavailable. Reopen the protected app and sign in again. Local changes retained.");e.code="authorization-required";throw e;}
  if(response.status===502||response.status===503||response.status===504){
   const operation=path.split("?")[0],ray=response.headers.get("cf-ray"),reference=ray&&/^[a-f0-9-]{1,64}$/i.test(ray)?" · Request "+ray:"";
   let status="";try{const v=await response.json();if(typeof v.status==="string"&&/^[a-z-]{1,64}$/.test(v.status))status=" · "+v.status;}catch{}
   const e=Error("Synchronization service unavailable (HTTP "+response.status+" · "+operation+status+reference+"). Local changes retained; retry checks verified receipts first.");
   e.code="server-unavailable";throw e;
  }
  let value;try{value=await response.json();}catch{throw Error("Synchronization server returned an unexpected response ("+response.status+"). Local changes retained.");}
  if(!response.ok)throw Error(value.error||value.status||"Synchronization request failed ("+response.status+")");
  return value;
 }
 const status=()=>call("sync/revisions");
 async function delta(after,through,pending){
  const page=await call("sync/delta?documentWire=1&after="+after+(through===undefined?"":"&through="+through));
  return page.documentWire===1?decodeDocumentPage(page,documentCodec(),{deviceId,pending,freshCodec:documentCodec}):page;
 }
 // Read-only reconstruction of a selected server revision. A restored
 // second device can match the current server even when revision zero differs.
 async function inspectBaseline(id,{targetRevision,persist=false,switchMain=false}={}){
  if(!HASH.test(id||""))throw Error("Select a verified backup.");
  const local=await readReviewSnapshot(db);
  if(local.checkpoint)throw Error("This device already has a synchronization checkpoint.");
  const remote=await status();
  if(remote.initialized&&remote.sourceSnapshotId!==id)throw Error("Select the existing server baseline, not a different backup.");
  if(switchMain&&!remote.initialized)throw Error("Verified Main is not initialized.");
  const serverReview=!remote.initialized?await call("sync/baseline/review?snapshotId="+id):null;
  const response=await fetcher(root+"snapshots/"+id,{...opts,headers});
  if(!response.ok||response.headers.get("x-backup-sha256")!==id)throw Error("Baseline backup download could not be verified.");
  const bytes=new Uint8Array(await response.arrayBuffer()),raw=await verifyBaselineBytes(bytes,id,state=>validator===safeState?validateSyncState(state):validator(state)),prepared=await lifecycle.prepareBaseline(raw,local.localState,{persist});
  if(validator(prepared.remote).length||!local.localState)throw Error("Local synchronization integrity validation failed. No records were replaced.");
  let current={revision:0,state:prepared.remote,tombstones:[],applied:[]};
  const matches=()=>comparable(prepared.local)===comparable(current.state);
  const target=targetRevision??(switchMain?remote.revision:matches()?0:remote.initialized?remote.revision:0);
  if(!Number.isSafeInteger(target)||target<0||target>(remote.initialized?remote.revision:0))throw Error("Reviewed server revision is unavailable. Review again.");
  for(let i=0;current.revision<target&&i<100;i++){
   const page=await delta(current.revision,target,[]);
   if(page.through!==target||page.next<=current.revision)throw Error("Server history changed or is incomplete. No records were replaced.");
   const plan=planClientPull({checkpoint:{sourceSnapshotId:id,current},localState:current.state,pending:[],page,deviceId:"baseline-replay",validateState:validator});
   if(plan.status!=="candidate")throw Error("Server history could not be verified: "+(plan.conflict?.code||plan.status));
   // First validate the complete page. Then inspect each earlier revision
   // only when searching for a match; confirmation always pins one revision.
   if(!switchMain&&targetRevision===undefined&&page.entries.length>1){
    for(const entry of page.entries.slice(0,-1)){
     const step={...page,after:current.revision,next:entry.revision,hasMore:entry.revision<page.through,entries:[entry]};
     const candidate=planClientPull({checkpoint:{sourceSnapshotId:id,current},localState:current.state,pending:[],page:step,deviceId:"baseline-replay",validateState:validator});
     if(candidate.status!=="candidate")throw Error("Intermediate server history could not be verified.");
     current=candidate.checkpoint.current;
     if(matches())break;
    }
    if(matches())break;
   }
   current=plan.checkpoint.current;
   if(!switchMain&&targetRevision===undefined&&matches())break;
  }
  if(current.revision!==target&&(switchMain||!matches()))throw Error("Server history exceeds the safe review limit. No records were replaced.");
  if(!switchMain&&!matches()){
   const difference=describeBaselineDifferences(prepared.local,current.state,current.revision);
   const error=Error("Local records differ from verified server revision "+current.revision+". Review "+(difference.groups.map(g=>g.collection).join(", ")||"additional metadata")+". No records were replaced.");
   error.baselineDifference=difference;throw error;
  }
  return {bytes,local,prepared,current,review:{snapshotId:id,serverInitialized:remote.initialized,matchingRevision:current.revision,counts:Object.fromEntries(["vehicles","logs","projects","inventory","vendorOrders","sourceDocuments"].map(k=>[k,(current.state[k]||[]).length])),historicalBatches:local.pending.length,backupBytes:bytes.byteLength,normalizedBytes:serverReview?.report?.normalizedBytes??null,revisionCapacityBytes:serverReview?.report?.revisionCapacityBytes??null}};
 }
 async function reviewBaseline(id){return (await inspectBaseline(id)).review;}
 async function confirmBaseline(id,confirmed,targetRevision){
  if(confirmed!==true)throw Error("Explicit baseline approval required.");
  const {bytes,local,prepared,current}=await inspectBaseline(id,{targetRevision,persist:true});
  const receipt=await call("sync/baseline/confirm",{snapshotId:id,confirmation:"INITIALIZE FROM THIS BACKUP"});
  return adoptConfirmedBaseline(db,{bytes,snapshotId:id,receipt,confirmation:"ADOPT MATCHING BASELINE",validateState:validator,prepare:async()=>({state:current.state,local:prepared.local,original:local.localState,current})});
 }

 const fingerprint=async value=>digest(new TextEncoder().encode(JSON.stringify(canonical(value))));
 async function reviewMainSwitch(){
  const remote=await status();if(!remote.initialized||!HASH.test(remote.sourceSnapshotId||"")||remote.revision<1)throw Error("Main has no verified revision.");
  const reviewed=await inspectBaseline(remote.sourceSnapshotId,{targetRevision:remote.revision,switchMain:true});
  const {local,current,prepared}=reviewed,archive=await captureMainArchive(db),latest=await status();
  if(latest.revision!==current.revision||latest.sourceSnapshotId!==remote.sourceSnapshotId)throw Error("Main changed during review. Review again.");
  const differences=describeBaselineDifferences(prepared.local,current.state,current.revision);
  for(const group of differences.groups){
   const ids=new Set((current.state[group.collection]||[]).map(x=>String(x.id)));
   group.localCandidates=(prepared.local[group.collection]||[]).filter(x=>!ids.has(String(x.id))).slice(0,50).map(x=>({label:String(x.title||x.description||x.name||x.serviceType||x.serviceName||"Local record").slice(0,120)}));
  }
  return {snapshotId:remote.sourceSnapshotId,revision:current.revision,archiveFingerprint:archive.fingerprint,localFingerprint:await fingerprint({local:local.localState,pending:local.pending}),serverFingerprint:await fingerprint(current),differences,pendingCount:local.pending.length};
 }
 async function confirmMainSwitch(reviewed,confirmed){
  if(confirmed!==true||!reviewed||!HASH.test(reviewed.snapshotId||"")||!HASH.test(reviewed.localFingerprint||"")||!HASH.test(reviewed.serverFingerprint||""))throw Error("Explicit Main switch approval required.");
  const {local,current}=await inspectBaseline(reviewed.snapshotId,{targetRevision:reviewed.revision,switchMain:true});
  if(await fingerprint({local:local.localState,pending:local.pending})!==reviewed.localFingerprint||await fingerprint(current)!==reviewed.serverFingerprint)throw Error("Local or Main records changed. Review again.");
  const archiveBefore=await captureMainArchive(db);if(archiveBefore.fingerprint!==reviewed.archiveFingerprint)throw Error("Local archived data changed. Review again.");
  await lifecycle.prepareIncoming(current.state);
  const archiveAfter=await captureMainArchive(db);verifyArchiveAfterPreparation(archiveBefore.rows,archiveAfter.rows);
  const latest=await status();
  if(latest.revision!==reviewed.revision||latest.sourceSnapshotId!==reviewed.snapshotId)throw Error("Main advanced. Review its latest revision first.");
  return adoptReviewedMain(db,{current,snapshotId:reviewed.snapshotId,expectedLocal:local.localState,expectedPending:local.pending,archiveBefore:archiveBefore.rows,archiveAfter:archiveAfter.rows,validateState:validator,confirmed:true});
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
   const committed=await call("sync/commit",{id:batch.id,checksum,baseRevision:incoming.revision,receiptPage:incoming.documentWire===true});
   if(committed.applied!==true||committed.id!==batch.id||committed.checksum!==checksum||!["committed","duplicate"].includes(committed.status))throw Error("Commit receipt mismatch. Retain local journal.");
   // A contiguous CAS can return the exact persisted receipt as a delta
   // page. The same independent decoder, planner and atomic writer used by
   // pull must still verify it. Legacy servers, duplicates and concurrent
   // commits fall back to the regular delta path; no blind acknowledgement.
   const receipt=committed.receiptPage;
   if(receipt!==undefined){
    if(committed.status!=="committed"||committed.revision!==incoming.revision+1||receipt?.documentWire!==1||
     receipt.status!=="delta"||receipt.sourceSnapshotId!==snapshot.checkpoint.sourceSnapshotId||receipt.after!==incoming.revision||
     receipt.through!==committed.revision||receipt.next!==committed.revision||receipt.serverRevision!==committed.revision||
     receipt.hasMore!==false||!Array.isArray(receipt.entries)||receipt.entries.length!==1||receipt.entries[0]?.id!==batch.id||
     receipt.entries[0]?.deviceId!==deviceId||receipt.entries[0]?.baseRevision!==incoming.revision)
     throw Error("Commit delta receipt mismatch. Local journal retained.");
    const decoded=await decodeDocumentPage(receipt,documentCodec(),{deviceId,pending:snapshot.pending,freshCodec:documentCodec});
    const latest=await readReviewSnapshot(db),verified=planClientPull({...latest,page:decoded,deviceId,validateState:validator});
    if(verified.status!=="candidate"||verified.acknowledged.length!==1||verified.acknowledged[0]!==batch.id)return {...verified,sent,pulled};
    await lifecycle.prepareIncoming(verified.localState);
    const applied=await applyClientDelta(db,{page:decoded,deviceId,validateState:validator});
    if(applied.status!=="applied")return {...applied,sent,pulled};
    pulled++;
   }
   // Yield between committed batches; no blind retry and no change to
   // receipt identity or the explicit synchronization action.
   sent++;await new Promise(resolve=>setTimeout(resolve,250));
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
 async function reviewDeletedInventory({recordId,expectedSequence,expectedMovementId,includeRemaining=false,restoreMissingDocuments=false}){
  const snapshot=await readReviewSnapshot(db);if(!snapshot.checkpoint)return {status:"baseline-required"};
  const page=await delta(snapshot.checkpoint.current.revision,undefined,snapshot.pending);
  const reviewed={recordId,expectedSequence,expectedMovementId,includeRemaining:includeRemaining===true,restoreMissingDocuments:restoreMissingDocuments===true,expectedRevision:page.next,sourceSnapshotId:snapshot.checkpoint.sourceSnapshotId,savedAt:snapshot.localState.savedAt,pendingIds:snapshot.pending.map(b=>b.id).sort()};
  const newId=crypto.randomUUID();
  const plan=planDeletedInventoryRecovery({...snapshot,page,deviceId,validateState:validator},{...reviewed,confirmed:true,newId,sequence:Math.max(0,...snapshot.pending.map(b=>b.sequence))+1,createdAt:new Date().toISOString()});
  if(plan.status!=="deleted-inventory-recovery-candidate")return {status:plan.status,conflict:plan.conflict};
  const replacement=plan.pending.find(b=>b.id===newId);
  const documentFingerprint=plan.restoredDocuments?.length?await verifyRecoveryDocuments(plan.restoredDocuments):null;
  return {status:plan.status,offer:{...reviewed,documentFingerprint,additional:plan.additional||[],batchIds:plan.superseded.map(b=>b.id).sort(),batchSequences:plan.superseded.map(b=>b.sequence).sort((a,b)=>a-b),ledgerIds:replacement.operations.filter(o=>o.collection==="inventoryLedger"&&o.kind==="create").map(o=>o.recordId)}};
 }
 async function recoverDeletedInventory(reviewed,confirmed){
  if(confirmed!==true||!reviewed)throw Error("Explicit inventory deletion approval required.");
  const snapshot=await readReviewSnapshot(db);if(!snapshot.checkpoint)throw Error("Synchronization baseline required.");
  const page=await delta(snapshot.checkpoint.current.revision,undefined,snapshot.pending);
  const newId=crypto.randomUUID();
  const plan=planDeletedInventoryRecovery({...snapshot,page,deviceId,validateState:validator},{...reviewed,confirmed:true,newId,sequence:Math.max(0,...snapshot.pending.map(b=>b.sequence))+1,createdAt:new Date().toISOString()});
  if(plan.status!=="deleted-inventory-recovery-candidate")return {status:plan.status,conflict:plan.conflict};
  const verifiedDocuments=plan.restoredDocuments||[];
  const fingerprint=verifiedDocuments.length?await verifyRecoveryDocuments(verifiedDocuments):null;
  if(fingerprint!==(reviewed.documentFingerprint??null))return {status:"review-required",conflict:{code:"recovery-document-review-changed"}};
  return applyDeletedInventoryRecovery(db,{page,deviceId,reviewed,newId,validateState:validator,verifiedDocuments});
 }
 return {status,reviewBaseline,confirmBaseline,reviewMainSwitch,confirmMainSwitch,synchronize,resolutionOffer,resolve,reviewDeletedInventory,recoverDeletedInventory};
}
