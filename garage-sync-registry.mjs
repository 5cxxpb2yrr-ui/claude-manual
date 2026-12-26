import {garageEnvironment,productionRevisionReceipt} from "./garage-environment.mjs";
import {createStoredDocumentCodec} from "./garage-sync-document-store.mjs";
import {attachmentDescriptors,attachmentIssues} from "./public/garage-sync-attachment-state.mjs";
import {serveSyncAttachment} from "./garage-sync-attachments.mjs";
import {readDelta} from "./garage-sync-delta.mjs";
import {reviewBaseline,confirmBaseline} from "./garage-sync-baseline.mjs";
import {readRevision,persistRevision,readRevisionHeadMetadata} from "./garage-sync-persistence.mjs";
import {validateSyncState} from "./garage-sync-validator.mjs";
// Staging transport only. Never apply records, acknowledge local queues, or assign a global revision here.
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const MAX=1024*1024;
const collections=new Set(["vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance","sourceDocuments"]);
const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
function validate(b){
 if(!object(b)||b.version!==1||!UUID.test(b.id||"")||!Number.isSafeInteger(b.sequence)||b.sequence<1||b.reviewRequired!==false||b.reason==="Backup recovery"||typeof b.reason!=="string"||b.reason.length>256||typeof b.createdAt!=="string"||!Number.isFinite(Date.parse(b.createdAt))||!Array.isArray(b.operations)||!b.operations.length||b.operations.length>1000)return false;
 return b.operations.every(o=>{
  if(!object(o))return false;
  if(o.kind==="setting")return ["schemaVersion","maintenanceSetupVersion"].includes(o.field)&&has(o,"before")&&has(o,"after");
  if(!collections.has(o.collection))return false;
  if(o.kind==="order"||o.kind==="replace-collection")return Array.isArray(o.before)&&Array.isArray(o.after);
  if(typeof o.recordId!=="string"||!o.recordId.trim()||o.recordId.length>256)return false;
  const row=k=>object(o[k])&&String(o[k].id)===o.recordId;
  return o.kind==="create"?row("after")&&!has(o,"before"):o.kind==="delete"?row("before")&&!has(o,"after"):o.kind==="update"?row("before")&&row("after"):false;
 });
}
async function bounded(req){
 const declared=req.headers.get("content-length");
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>MAX))throw Error("size");
 const reader=req.body?.getReader();if(!reader)throw Error("body");
 const chunks=[];let length=0;try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX){await reader.cancel();throw Error("size");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(length);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}return bytes;
}
export async function serveSyncRegistry(request,env,user,path,{verifiedProductionStatus=null}={}){
 if(env.GARAGE_SYNC_STAGING!=="enabled")return json(503,{error:"Synchronization transport is disabled."});
 const bucket=env.GARAGE_BACKUPS,url=new URL(request.url);
 if(!bucket||!HASH.test(user||"")||!garageEnvironment(url,env))return json(403,{error:"Protected sync origin required."});
 const device=request.headers.get("x-backup-device-id");
 if(!UUID.test(device||""))return json(400,{error:"Invalid device identity."});
 if(!await bucket.get("devices/v1/"+user+"/"+device))return json(403,{error:"Device not registered."});
 if(path.startsWith("sync/attachments/")){
  if(env.GARAGE_SYNC_REVISIONS!=="enabled"||env.GARAGE_SYNC_ATTACHMENTS!=="enabled")return json(503,{error:"Attachment synchronization is disabled."});
  return serveSyncAttachment(request,bucket,user,path.slice("sync/attachments/".length));
 }
 const prefix="sync-staging/v1/"+user+"/"+device+"/";
 if(path==="sync/delta"||path==="sync/revisions"||path==="sync/commit"||path==="sync/baseline/review"||path==="sync/baseline/confirm"){
  if(env.GARAGE_SYNC_REVISIONS!=="enabled")return json(503,{error:"Persistent revisions are disabled."});
  try{
   if(path==="sync/delta"&&request.method==="GET"){
    const parse=name=>{const raw=url.searchParams.get(name);if(raw===null)return undefined;if(!/^[0-9]+$/.test(raw))return NaN;return Number(raw);};
    const result=await readDelta(bucket,user,{after:parse("after"),through:parse("through"),limit:parse("limit"),documentWire:env.GARAGE_SYNC_ATTACHMENTS==="enabled"&&url.searchParams.get("documentWire")==="1"});
    return json(result.status==="delta"?200:result.status==="invalid-cursor"?400:result.status==="history-unavailable"?503:409,result);
   }
   if(path==="sync/baseline/review"&&request.method==="GET"){
    const id=url.searchParams.get("snapshotId");
    if(!HASH.test(id||""))return json(400,{error:"Select a verified backup."});
    const existing=await readRevision(bucket,user,{compact:true});
    if(existing)return json(409,{status:"baseline-exists",revision:existing.current.revision});
    const reviewed=await reviewBaseline(bucket,user,id,{attachmentsEnabled:env.GARAGE_SYNC_ATTACHMENTS==="enabled"});
    const {state,files,...report}=reviewed;
    return json(reviewed.status==="review-ready"?200:reviewed.status==="not-found"?404:409,report);
   }
   if(path==="sync/baseline/confirm"&&request.method==="POST"){
    if(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site")return json(403,{error:"Same-origin confirmation required."});
    if((request.headers.get("content-type")||"").split(";")[0].trim().toLowerCase()!=="application/json")return json(415,{error:"JSON request required."});
    let input;try{const bytes=await bounded(request);if(bytes.length>4096)return json(413,{error:"Confirmation too large."});input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{return json(400,{error:"Invalid confirmation."});}
    if(!object(input)||!HASH.test(input.snapshotId||"")||input.confirmation!=="INITIALIZE FROM THIS BACKUP")return json(400,{error:"Explicit backup confirmation required."});
    // Production confirmation is a read-only receipt, never an initialization.
    if(garageEnvironment(url,env)==="production"){
     const receipt=await productionRevisionReceipt(bucket,user,env);
     if(!receipt)return json(503,{error:"Production migration verification required."});
     if(input.snapshotId!==receipt.snapshotId)return json(409,{status:"baseline-exists",revision:receipt.revision});
     return json(200,{status:"already-initialized",...receipt});
    }
    const result=await confirmBaseline(bucket,user,input.snapshotId,device,{attachmentsEnabled:env.GARAGE_SYNC_ATTACHMENTS==="enabled"});
    return json(result.status==="initialized"?201:result.status==="already-initialized"?200:result.status==="not-found"?404:result.status==="retry-required"?503:409,result);
   }
   if(path==="sync/revisions"&&request.method==="GET"){
    if(garageEnvironment(url,env)==="production"&&verifiedProductionStatus)
     return json(200,{initialized:true,revision:verifiedProductionStatus.revision,sourceSnapshotId:verifiedProductionStatus.snapshotId});
    if(garageEnvironment(url,env)==="preview"){
     let metadata=null;try{metadata=await readRevisionHeadMetadata(bucket,user);}catch{}
     if(metadata)return json(200,{initialized:true,revision:metadata.revision,sourceSnapshotId:metadata.sourceSnapshotId});
    }
    const saved=await readRevision(bucket,user,{compact:true});
    return json(200,{initialized:!!saved,revision:saved?.current.revision??null,sourceSnapshotId:saved?.source?.snapshotId??null});
   }
   if(path==="sync/commit"&&request.method==="POST"){
    if(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site")return json(403,{error:"Same-origin commit required."});
    if((request.headers.get("content-type")||"").split(";")[0].trim().toLowerCase()!=="application/json")return json(415,{error:"JSON request required."});
    let input;try{const bytes=await bounded(request);if(bytes.length>4096)return json(413,{error:"Commit request too large."});input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{return json(400,{error:"Invalid commit request."});}
    if(!object(input)||!UUID.test(input.id||"")||!Number.isSafeInteger(input.baseRevision)||input.baseRevision<0||!HASH.test(input.checksum||""))return json(400,{error:"Invalid commit reference."});
    const staged=await bucket.get(prefix+input.id);
    if(!staged||staged.size>MAX)return json(404,{error:"Staged operation not found."});
    const bytes=await staged.arrayBuffer();
    if(await digest(bytes)!==input.checksum)return json(409,{error:"Staged checksum mismatch."});
    const wireBatch=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
    if(!validate(wireBatch)||wireBatch.id!==input.id)return json(400,{error:"Invalid staged operation."});
    let batch,verifiedCompactWire=false;try{const codec=createStoredDocumentCodec(bucket,user);verifiedCompactWire=await codec.verifyCompactBatch(wireBatch);batch=verifiedCompactWire?wireBatch:await codec.decodeBatch(wireBatch);}catch{return json(409,{error:"Original document missing or invalid. Local operation retained."});}
    for(const op of batch.operations){
     if(!["logs","projects"].includes(op.collection)||!["create","update"].includes(op.kind))continue;
     let files;try{files=attachmentDescriptors({logs:[op.after]});}catch{return json(409,{status:"attachment-review-required"});}
     if(files.length&&env.GARAGE_SYNC_ATTACHMENTS!=="enabled")return json(503,{error:"Attachment synchronization is disabled."});
     for(const f of files){const stored=await bucket.get("sync-attachments/v1/"+user+"/"+f.sha256);if(!stored||stored.size!==f.size||await digest(await stored.arrayBuffer())!==f.sha256)return json(409,{status:"attachment-not-verified"});}
    }
    const result=await persistRevision(bucket,user,batch,{deviceId:device,baseRevision:input.baseRevision,compactUnchangedDocuments:true,verifiedCompactWire,returnReceiptPage:input.receiptPage===true&&env.GARAGE_SYNC_ATTACHMENTS==="enabled",validateState:state=>[...validateSyncState(state),...attachmentIssues(state)]});
    const applied=["committed","duplicate"].includes(result.status);
    const code=applied?200:result.status==="retry-required"?503:409;
    return json(code,{...result,id:input.id,checksum:input.checksum,applied});
   }
   return json(405,{error:"Unsupported revision operation."});
  }catch(error){
   // Do not log user records, file names, credentials or raw exception bodies.
   console.warn("Garage revision request failed",{operation:path,category:error?.name==="RangeError"?"resource-range":error?.name==="TypeError"?"type-error":"storage-or-validation"});
   return json(503,{error:"Revision storage unavailable; retain local operations.",status:"revision-storage-unavailable"});
  }
 }
 if(path==="sync/batches"&&request.method==="POST"){
  if(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site")return json(403,{error:"Same-origin upload required."});
  if(!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")||""))return json(415,{error:"JSON batch required."});
  let bytes;try{bytes=await bounded(request);}catch(e){return json(e.message==="size"?413:400,{error:"Invalid batch size."});}
  const checksum=await digest(bytes);if(request.headers.get("x-sync-sha256")!==checksum)return json(400,{error:"Batch checksum mismatch."});
  let b;try{b=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}catch{return json(400,{error:"Invalid batch JSON."});}
  if(!validate(b))return json(400,{error:"Invalid or review-required batch."});
  const key=prefix+b.id;
  const created=await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:checksum,httpMetadata:{contentType:"application/json"},customMetadata:{sequence:String(b.sequence),checksum}});
  const stored=await bucket.get(key);if(!stored||stored.size>MAX)return json(502,{error:"Staged batch verification failed."});
  const actual=await digest(await stored.arrayBuffer());if(actual!==checksum)return json(409,{error:"Operation ID already used for different content."});
  return json(created?201:200,{id:b.id,checksum,sequence:b.sequence,staged:true,applied:false});
 }
 if(path==="sync/batches"&&request.method==="GET"){
  const list=await bucket.list({prefix,limit:100,cursor:url.searchParams.get("cursor")||undefined,include:["customMetadata"]});
  return json(200,{items:list.objects.map(o=>({id:o.key.slice(prefix.length),sequence:Number(o.customMetadata?.sequence),checksum:o.customMetadata?.checksum,receivedAt:o.uploaded.toISOString()})),cursor:list.truncated?list.cursor:null,applied:false});
 }
 return json(405,{error:"Unsupported staging operation."});
}
