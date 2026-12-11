// Deliberately narrow explicit resolution: a single journaled vehicle name edit.
// No database writes or network transfers; callers must archive the superseded batch
// atomically with any eventual checkpoint update.
import {planClientPull} from "./garage-sync-client.mjs";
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
