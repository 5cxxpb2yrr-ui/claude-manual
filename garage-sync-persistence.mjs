import {createStoredDocumentCodec} from "./garage-sync-document-store.mjs";
import {SYNC_REVISION_MAX_BYTES,sizeLabel} from "./public/garage-sync-limits.mjs";
// Preview-only persistence primitive; deliberately not wired to HTTP or client acknowledgement.
import {planReconciliation} from "./garage-sync-reconcile.mjs";
const keyFor=user=>{if(!/^[a-f0-9]{64}$/.test(user))throw Error("Invalid sync principal");return "sync-revisions/v1/"+user+"/head.json";};
const MAX=SYNC_REVISION_MAX_BYTES;
const HASH=/^[a-f0-9]{64}$/;
// Stored atomically with the authoritative head body by conditional R2 PUT.
// No state/receipt payload or storage schema change.
function revisionMetadata(value){
 const revision=value.current?.revision,baseline=value.source?.snapshotId;
 if(!Number.isSafeInteger(revision)||revision<0||!HASH.test(baseline||"")||value.history?.length!==revision||value.current?.applied?.length!==revision)return {};
 return {customMetadata:{syncHeadMetadata:"1",syncRevision:String(revision),syncSourceSnapshotId:baseline,syncHistoryCount:String(revision),syncAppliedCount:String(revision)}};
}
// Only empty-delta responses can use this authoritative head metadata.
// Legacy heads and any malformed metadata fall back to full verified reads.
export async function readRevisionHeadMetadata(bucket,user){
 if(typeof bucket.head!=="function")return null;
 const object=await bucket.head(keyFor(user));if(!object||typeof object.etag!=="string"||!object.etag||!Number.isSafeInteger(object.size)||object.size<1||object.size>MAX)return null;
 const m=object.customMetadata||{},revision=Number(m.syncRevision);
 if(m.syncHeadMetadata!=="1"||!Number.isSafeInteger(revision)||revision<0||String(revision)!==m.syncRevision||m.syncHistoryCount!==m.syncRevision||m.syncAppliedCount!==m.syncRevision||!HASH.test(m.syncSourceSnapshotId||""))return null;
 return {revision,sourceSnapshotId:m.syncSourceSnapshotId};
}
const encode=value=>{const bytes=new TextEncoder().encode(JSON.stringify(value));if(bytes.byteLength>MAX)throw Error("Revision storage limit");return bytes;};
async function read(bucket,key){
 const object=await bucket.get(key);if(!object)return null;
 if(object.size>MAX)throw Error("Revision storage limit");
 const value=JSON.parse(await object.text());
 if(value.version!==1||!value.current||!Array.isArray(value.history)||!Number.isSafeInteger(value.current.revision)||value.current.revision!==value.history.length||!Array.isArray(value.current.applied)||!Array.isArray(value.current.tombstones))throw Error("Invalid stored revision");
 return {etag:object.etag,value};
}
export async function initializeRevision(bucket,user,state,validateState,source=null){
 const key=keyFor(user);
 if(typeof validateState!=="function"||!state||typeof state!=="object"||Array.isArray(state))throw Error("Invalid baseline");
 const issues=validateState(state);if(!Array.isArray(issues)||issues.length)throw Error("Invalid baseline");
 const codec=createStoredDocumentCodec(bucket,user),compactState=await codec.encodeState(state);
 const value={version:1,current:{revision:0,state:compactState,tombstones:[],applied:[]},history:[],...(source?{source}:{})},bytes=encode(value);
 const written=await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:"*"},httpMetadata:{contentType:"application/json"},...revisionMetadata(value)});
 return {status:written?"initialized":"already-initialized"};
}
export async function readRevision(bucket,user,{compact=false}={}){
 const stored=await read(bucket,keyFor(user));if(!stored)return null;
 const value=stored.value;if(compact)return value;
 const codec=createStoredDocumentCodec(bucket,user),state=await codec.decodeState(value.current.state),applied=[];
 for(const receipt of value.current.applied)applied.push({...receipt,batch:await codec.decodeBatch(receipt.batch)});
 return {...value,current:{...value.current,state,applied}};
}
export async function persistRevision(bucket,user,batch,options){
 const key=keyFor(user);
 for(let attempt=0;attempt<5;attempt++){
  const stored=await read(bucket,key);
  if(!stored)return {status:"baseline-required"};
  const codec=createStoredDocumentCodec(bucket,user),current=stored.value.current;
  // This opt-in is only for the Worker validator, which checks document
  // identities and inventory/attachment integrity without needing inline bytes.
  // Legacy inline documents and changes to documents retain full validation.
  const docs=current.state.sourceDocuments;
  const prior=current.applied.find(r=>r.deviceId===options.deviceId&&r.id===batch.id);
  const compactOnly=options.compactUnchangedDocuments===true&&
   (docs===undefined||Array.isArray(docs)&&docs.every(row=>!row?.source||row.source.syncFileRef===1&&!Object.hasOwn(row.source,"base64")))&&
   !prior;
  if(compactOnly)await codec.verifyCompactState(current.state);
  const state=compactOnly?current.state:await codec.decodeState(current.state),applied=[];
  for(const receipt of current.applied)applied.push(receipt.deviceId===options.deviceId&&receipt.id===batch.id?{...receipt,batch:await codec.decodeBatch(receipt.batch)}:receipt);
  // Compact before/after rows preserve exact document metadata and verified
  // SHA-256 identity; duplicates still compare the original decoded batch.
  const candidateBatch=compactOnly?(options.verifiedCompactWire===true?batch:await codec.encodeBatch(batch)):(options.verifiedCompactWire===true?await codec.decodeBatch(batch):batch);
  const result=planReconciliation({...current,state,applied},candidateBatch,{...options,ownedInput:true});
  if(result.status!=="candidate")return result;
  const compactState=compactOnly?result.next.state:await codec.encodeState(result.next.state),compactApplied=[];
  // Previous receipts are immutable. Only legacy/compact source-document
  // receipts need the existing descriptor validation/conversion; ordinary
  // receipts remain byte-identical without rebuilding their operation lists.
  for(const receipt of current.applied){
   if(receipt.batch.operations?.some(op=>op.collection==="sourceDocuments"))compactApplied.push({...receipt,batch:await codec.encodeBatch(receipt.batch,{allowReference:true})});
   else compactApplied.push(receipt);
  }
  const latest=result.next.applied.at(-1);
  compactApplied.push({...latest,batch:compactOnly?latest.batch:await codec.encodeBatch(latest.batch,{allowReference:true})});
  const value={...stored.value,current:{...result.next,state:compactState,applied:compactApplied},history:[...stored.value.history,{revision:result.revision,deviceId:options.deviceId,batchId:batch.id,baseRevision:options.baseRevision}]};
  let bytes;try{bytes=encode(value);}catch(e){if(e.message!=="Revision storage limit")throw e;return {status:"review-required",conflict:{code:"revision-capacity",limitBytes:MAX},error:"Revision history has reached its "+sizeLabel(MAX)+" storage budget. Pending operations retained."};}
  const written=await bucket.put(key,bytes,{onlyIf:{etagMatches:stored.etag},httpMetadata:{contentType:"application/json"},...revisionMetadata(value)});
  if(written){
   const response={status:"committed",revision:result.revision};
   // Exact persisted receipt; only contiguous CAS success may be used as
   // a single-entry delta page. Duplicate/concurrent commits use normal pull.
   if(options.returnReceiptPage===true&&result.revision===options.baseRevision+1&&HASH.test(value.source?.snapshotId||"")){
    const r=compactApplied.at(-1);
    if(r?.revision===result.revision&&r.id===batch.id&&r.deviceId===options.deviceId&&r.baseRevision===options.baseRevision)
     response.receiptPage={status:"delta",sourceSnapshotId:value.source.snapshotId,after:options.baseRevision,through:result.revision,serverRevision:result.revision,next:result.revision,hasMore:false,documentWire:1,entries:[{revision:r.revision,deviceId:r.deviceId,id:r.id,baseRevision:r.baseRevision,batch:r.batch}]};
   }
   return response;
  }
 }
 return {status:"retry-required"};
}
