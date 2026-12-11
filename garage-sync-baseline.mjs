import "./public/garage-backup.js";
import {validateSyncState} from "./garage-sync-validator.mjs";
import {initializeRevision,readRevision} from "./garage-sync-persistence.mjs";
const MAX=8*1024*1024;
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
export async function reviewBaseline(bucket,user,id){
 const object=await bucket.get("v1/"+user+"/"+id);
 if(!object)return {status:"not-found"};
 if(object.size>MAX)return {status:"size-limit"};
 const bytes=await object.arrayBuffer();
 if(await hash(bytes)!==id)return {status:"checksum-mismatch"};
 try{
  const state=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  if(state.schemaVersion!==9)return {status:"schema-review"};
  const backup=globalThis.MotorNoteBackup,engine=globalThis.MotorNoteInventoryEngine;
  const report=await backup.inspect(state,9,engine.audit);
  if(validateSyncState(state).length)return {status:"state-integrity"};
  const vehicles=new Set(state.vehicles.map(v=>String(v.id)));
  if([...state.logs,...state.projects,...state.maintenancePlans].some(r=>!vehicles.has(String(r.vehicleId))))return {status:"state-integrity"};
  // Reserve space for the initial envelope; no attachment stripping or migration.
  if(new TextEncoder().encode(JSON.stringify(state)).length>MAX-2048)return {status:"size-limit"};
  return {status:"review-ready",state,report:{...report,sourceDocuments:(state.sourceDocuments||[]).length},snapshotId:id};
 }catch{return {status:"invalid-backup"};}
}
export async function confirmBaseline(bucket,user,id,deviceId){
 const existing=await readRevision(bucket,user);
 if(existing)return {status:existing.source?.snapshotId===id?"already-initialized":"baseline-exists",revision:existing.current.revision,...(existing.source?.snapshotId===id?{snapshotId:id}:{})};
 const reviewed=await reviewBaseline(bucket,user,id);
 if(reviewed.status!=="review-ready")return {status:reviewed.status};
 const result=await initializeRevision(bucket,user,reviewed.state,validateSyncState,{snapshotId:id,deviceId});
 const saved=await readRevision(bucket,user);
 if(!saved)return {status:"retry-required"};
 if(saved.source?.snapshotId!==id)return {status:"baseline-exists",revision:saved.current.revision};
 return {...result,revision:saved.current.revision,snapshotId:id};
}
