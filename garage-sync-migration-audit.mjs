// Release rehearsal only. No writes, endpoint, credentials or automatic adoption.
import {readDelta} from "./garage-sync-delta.mjs";
import {readRevision} from "./garage-sync-persistence.mjs";
import {reviewBaseline} from "./garage-sync-baseline.mjs";
import {planReconciliation} from "./garage-sync-reconcile.mjs";
import {validateSyncState} from "./garage-sync-validator.mjs";
import {attachmentDescriptors,attachmentIssues} from "./public/garage-sync-attachment-state.mjs";
import {SYNC_BASELINE_MAX_BYTES,SYNC_REVISION_MAX_BYTES} from "./public/garage-sync-limits.mjs";
const HASH=/^[a-f0-9]{64}$/;
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const validate=state=>[...validateSyncState(state),...attachmentIssues(state)];
const fail=code=>({status:"blocked",code});
const bytesOf=async(object,max)=>{
 if(!object||!Number.isSafeInteger(object.size)||object.size<1||object.size>max)throw Error("missing or oversized object");
 const bytes=await object.arrayBuffer();
 if(bytes.byteLength!==object.size)throw Error("truncated object");
 return bytes;
};
const asOrigin=value=>{try{const url=new URL(value);return url.origin===value&&url.protocol==="https:"?value:null;}catch{return null;}};
export async function auditSyncMigration({source,destination,owner,sourceOrigin,destinationOrigin,expectedRevision,deviceChecks}={}){
 if(!source?.get||!destination?.get||source===destination||!HASH.test(owner||"")||!asOrigin(sourceOrigin)||!asOrigin(destinationOrigin)||sourceOrigin===destinationOrigin||!Number.isSafeInteger(expectedRevision)||expectedRevision<0)return fail("invalid-migration-input");
 const headKey="sync-revisions/v1/"+owner+"/head.json";
 let stage="source-head-unverified";
 try{
  const rawHead=await bytesOf(await source.get(headKey),SYNC_REVISION_MAX_BYTES),headHash=await digest(rawHead);
  const head=await readRevision(source,owner,{compact:true}),revision=head?.current.revision,baselineId=head?.source?.snapshotId;
  if(revision!==expectedRevision)return fail("unexpected-source-revision");
  if(!HASH.test(baselineId||""))return fail("baseline-provenance-unverified");
  if(!Array.isArray(deviceChecks)||!deviceChecks.length||deviceChecks.some(d=>d?.origin!==sourceOrigin||d.revision!==expectedRevision||d.pending!==0))return fail("device-journal-not-clear");

  stage="source-baseline-unverified";
  const backupKey="v1/"+owner+"/"+baselineId;
  const backupBytes=await bytesOf(await source.get(backupKey),SYNC_BASELINE_MAX_BYTES);
  if(await digest(backupBytes)!==baselineId)return fail(stage);
  const baseline=await reviewBaseline(source,owner,baselineId,{attachmentsEnabled:true});
  if(baseline.status!=="review-ready")return fail(stage);
  const files=new Map(),remember=(sha256,size)=>{
   if(!HASH.test(sha256||"")||!Number.isSafeInteger(size)||size<1||files.has(sha256)&&files.get(sha256)!==size)throw Error("invalid file descriptor");
   files.set(sha256,size);
  };
  const collect=state=>{
   for(const {sha256,size} of attachmentDescriptors(state))remember(sha256,size);
   for(const row of state?.sourceDocuments||[])if(row.source){
    remember(row.source.sha256,row.source.size);
    // The decoder also verifies historical document bytes before replay.
   }
  };
  stage="source-history-unverified";
  collect(baseline.state);
  let replay={revision:0,state:baseline.state,tombstones:[],applied:[]};
  const receipts=new Set();
  while(replay.revision<revision){
   const page=await readDelta(source,owner,{after:replay.revision,through:revision});
   if(page.status!=="delta"||page.sourceSnapshotId!==baselineId||page.serverRevision!==revision||!page.entries.length||page.next<=replay.revision)return fail(stage);
   for(const entry of page.entries){
    const key=JSON.stringify([entry.deviceId,entry.id]);
    if(receipts.has(key))return fail(stage);
    receipts.add(key);
    for(const op of entry.batch.operations)for(const row of [op.before,op.after]){
     if(!row||Array.isArray(row))continue;
     if(op.collection==="sourceDocuments")collect({sourceDocuments:[row]});
     if(["logs","projects"].includes(op.collection))collect({logs:[row]});
    }
    const step=planReconciliation(replay,entry.batch,{baseRevision:entry.baseRevision,deviceId:entry.deviceId,validateState:validate});
    if(step.status!=="candidate"||step.revision!==entry.revision)return fail(stage);
    replay=step.next;
   }
  }
  const hydrated=await readRevision(source,owner);
  if(!same(replay,hydrated.current))return fail("source-replay-mismatch");
  collect(hydrated.current.state);

  stage="source-file-unverified";
  const immutable=[{key:backupKey,sha256:baselineId,bytes:backupBytes.byteLength}];
  for(const [sha256,bytes] of [...files].sort(([a],[b])=>a.localeCompare(b))){
   const key="sync-attachments/v1/"+owner+"/"+sha256;
   const raw=await bytesOf(await source.get(key),bytes);
   if(raw.byteLength!==bytes||await digest(raw)!==sha256)return fail(stage);
   immutable.push({key,sha256,bytes});
  }
  stage="source-moved-during-audit";
  if(await digest(await bytesOf(await source.get(headKey),SYNC_REVISION_MAX_BYTES))!==headHash)return fail(stage);
  stage="destination-unverified";
  const targetHead=await destination.get(headKey);
  if(targetHead&&await digest(await bytesOf(targetHead,SYNC_REVISION_MAX_BYTES))!==headHash)return fail("destination-head-differs");
  let copied=0;
  for(const obj of immutable){
   const target=await destination.get(obj.key);
   if(!target)continue;
   const raw=await bytesOf(target,obj.bytes);
   if(raw.byteLength!==obj.bytes||await digest(raw)!==obj.sha256)return fail("destination-object-differs");
   copied++;
  }
  if(targetHead&&copied!==immutable.length)return fail("destination-head-incomplete");
  const latestTarget=await destination.get(headKey);
  if(Boolean(latestTarget)!==Boolean(targetHead)||latestTarget&&await digest(await bytesOf(latestTarget,SYNC_REVISION_MAX_BYTES))!==headHash)return fail("destination-moved-during-audit");
  if(await digest(await bytesOf(await source.get(headKey),SYNC_REVISION_MAX_BYTES))!==headHash)return fail("source-moved-during-audit");
  // A copied server head never proves any device's destination-origin database is safe.
  return {status:targetHead?"server-copy-verified":"review-needed-before-copy",revision,receipts:receipts.size,tombstones:replay.tombstones.length,
   originalFiles:files.size,verifiedDestinationObjects:copied,requiredDestinationObjects:immutable.length,
   destinationDeviceReviewRequired:true,sourceRetained:true};
 }catch{return fail(stage);}
}


// Read-only device-side rehearsal. Pass only the committed destination-origin
// snapshot (not an in-memory seed) and separately verified revision material.
// A known empty store is null; unavailable or unreadable storage is not empty.
export function reviewDestinationOrigin({origin,expectedOrigin,expectedRevision,server,device}={}){
 try{
  if(!asOrigin(origin)||origin!==expectedOrigin||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||server?.revision!==expectedRevision||validate(server?.state).length)return fail("destination-device-input-unverified");
  if(!device||device.storageReadVerified!==true||!Array.isArray(device.pending)||!Object.hasOwn(device,"state"))return fail("destination-storage-unverified");
  if(device.pending.length)return fail("destination-device-has-pending-edits");
  if(device.state===null&&!device.checkpoint)return {status:"fresh-device-review-required",revision:expectedRevision,automaticAdoption:false};
  if(!device.state||typeof device.state!=="object"||validate(device.state).length)return fail("destination-device-records-unverified");
  if(device.checkpoint&&(!HASH.test(server.sourceSnapshotId||"")||device.checkpoint.sourceSnapshotId!==server.sourceSnapshotId||device.checkpoint.current?.revision!==expectedRevision))return fail("destination-device-checkpoint-differs");
  const records=({savedAt,...state})=>state;
  if(!same(records(device.state),records(server.state)))return fail("destination-device-records-differ");
  return {status:"matching-device-review-required",revision:expectedRevision,automaticAdoption:false};
 }catch{return fail("destination-device-input-unverified");}
}
