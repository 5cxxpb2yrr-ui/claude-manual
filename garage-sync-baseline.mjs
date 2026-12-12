import {SYNC_BASELINE_MAX_BYTES,SYNC_REVISION_MAX_BYTES,SYNC_BASELINE_METADATA_RESERVE,byteSize,sizeLabel} from "./public/garage-sync-limits.mjs";
import "./public/garage-reminders.js";
import {normalizeAttachmentState,attachmentsOf} from "./public/garage-sync-attachment-state.mjs";
import "./public/garage-backup.js";
import {validateSyncState} from "./garage-sync-validator.mjs";
import {initializeRevision,readRevision} from "./garage-sync-persistence.mjs";
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
export async function reviewBaseline(bucket,user,id,{attachmentsEnabled=false}={}){
 const object=await bucket.get("v1/"+user+"/"+id);
 if(!object)return {status:"not-found"};
 if(object.size>SYNC_BASELINE_MAX_BYTES)return {status:"size-limit",error:"Portable backup is "+sizeLabel(object.size)+"; supported baseline download limit is "+sizeLabel(SYNC_BASELINE_MAX_BYTES)+". Original backup retained.",backupBytes:object.size,limitBytes:SYNC_BASELINE_MAX_BYTES};
 const bytes=await object.arrayBuffer();
 if(await hash(bytes)!==id)return {status:"checksum-mismatch"};
 try{
  const state=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if(state.schemaVersion!==9)return {status:"schema-review"};
  const backup=globalThis.MotorNoteBackup,engine=globalThis.MotorNoteInventoryEngine;
  let report;try{report=await backup.inspect(state,9,engine.audit);}catch{return {status:"backup-inspection-failed",error:"Backup inspection failed on the server. Original backup retained."};}
  if(validateSyncState(state).length)return {status:"state-integrity",error:"Synchronization integrity validation failed. Existing records retained."};
  const vehicles=new Set(state.vehicles.map(v=>String(v.id)));
  for(const collection of ["logs","projects","maintenancePlans"]){const count=state[collection].filter(r=>!vehicles.has(String(r.vehicleId))).length;if(count)return {status:"state-integrity",error:"Vehicle link review required: "+collection+" ("+count+" records). No records changed."};}
  if(attachmentsOf(state).length&&!attachmentsEnabled)return {status:"attachment-sync-disabled"};
  let normalized;try{normalized=await normalizeAttachmentState(state);}catch{return {status:"attachment-review-required",error:"Attachment verification failed. Original files retained."};}
  const normalizedBytes=byteSize(normalized.state),limit=SYNC_REVISION_MAX_BYTES-SYNC_BASELINE_METADATA_RESERVE;
  if(normalizedBytes>limit)return {status:"size-limit",error:"Verified records require "+sizeLabel(normalizedBytes)+"; baseline storage limit is "+sizeLabel(limit)+". Original backup retained.",normalizedBytes,limitBytes:limit};
  return {status:"review-ready",state:normalized.state,files:normalized.files,report:{...report,sourceDocuments:(state.sourceDocuments||[]).length,backupBytes:object.size,normalizedBytes,revisionCapacityBytes:SYNC_REVISION_MAX_BYTES},snapshotId:id};
 }catch{return {status:"invalid-backup"};}
}
export async function confirmBaseline(bucket,user,id,deviceId,options={}){
 const existing=await readRevision(bucket,user,{compact:true});
 if(existing)return {status:existing.source?.snapshotId===id?"already-initialized":"baseline-exists",revision:existing.current.revision,...(existing.source?.snapshotId===id?{snapshotId:id}:{})};
 const reviewed=await reviewBaseline(bucket,user,id,options);
 if(reviewed.status!=="review-ready")return reviewed;
 for(const f of reviewed.files){
  const key="sync-attachments/v1/"+user+"/"+f.sha256,bytes=await f.blob.arrayBuffer();
  await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:f.sha256,httpMetadata:{contentType:"application/octet-stream"}});
  const stored=await bucket.get(key);if(!stored||stored.size!==f.size||await hash(await stored.arrayBuffer())!==f.sha256)return {status:"retry-required"};
 }
 const result=await initializeRevision(bucket,user,reviewed.state,validateSyncState,{snapshotId:id,deviceId});
 const saved=await readRevision(bucket,user,{compact:true});
 if(!saved)return {status:"retry-required"};
 if(saved.source?.snapshotId!==id)return {status:"baseline-exists",revision:saved.current.revision};
 return {...result,revision:saved.current.revision,snapshotId:id};
}
