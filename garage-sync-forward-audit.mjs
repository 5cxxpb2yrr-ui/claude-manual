// Read-only extension of the existing migration audit for a previously copied
// but stale production head. This module cannot publish or activate anything.
import {auditSyncMigration} from "./garage-sync-migration-audit.mjs";
import {readRevision} from "./garage-sync-persistence.mjs";
import {readDelta} from "./garage-sync-delta.mjs";
import {reviewBaseline} from "./garage-sync-baseline.mjs";
import {planReconciliation} from "./garage-sync-reconcile.mjs";
import {validateSyncState} from "./garage-sync-validator.mjs";
import {attachmentIssues,normalizeAttachmentState} from "./public/garage-sync-attachment-state.mjs";
import {SYNC_REVISION_MAX_BYTES,SYNC_BASELINE_MAX_BYTES} from "./public/garage-sync-limits.mjs";
import {previewOrigin,productionOrigin} from "./garage-environment.mjs";
const HASH=/^[a-f0-9]{64}$/;
const fail=code=>({status:"blocked",code});
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const validate=state=>[...validateSyncState(state),...attachmentIssues(state)];
// These are backup envelope fields, not service record fields.
const records=({savedAt,createdAt,snapshotReason,...state})=>state;
export const forwardStateFingerprint=state=>digest(new TextEncoder().encode(JSON.stringify(canonical(records(state)))));
// Explicitly matches the v3 offline comparison. Only top-level order of
// unique identity-bearing record collections may be ignored. Nested arrays,
// inventory ledger/order and metadata (apart from savedAt) remain exact.
export function forwardOrderSafeState(state){
 const {savedAt,...normalized}=state;
 for(const k of ["projects","sourceDocuments","maintenancePlans"]){
  if(!Object.hasOwn(normalized,k))continue;
  if(!Array.isArray(normalized[k]))throw Error("Missing unordered record collection");
  const seen=new Set();
  for(const row of normalized[k]){const id=row?.id;if(!["string","number"].includes(typeof id)||!String(id).trim()||seen.has(String(id)))throw Error("Invalid record identity");seen.add(String(id));}
  normalized[k]=[...normalized[k]].sort((a,b)=>String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0);
 }
 return normalized;
}
export const forwardOrderSafeFingerprint=state=>digest(new TextEncoder().encode(JSON.stringify(canonical(forwardOrderSafeState(state)))));
const readObject=async(bucket,key,max)=>{
 const object=await bucket.get(key);
 if(!object||typeof object.etag!=="string"||!object.etag||!Number.isSafeInteger(object.size)||object.size<1||object.size>max)throw Error("Object unavailable");
 const bytes=await object.arrayBuffer();if(bytes.byteLength!==object.size)throw Error("Object truncated");
 return {key,etag:object.etag,bytes:object.size,sha256:await digest(bytes)};
};
async function roster(bucket,prefix){
 const result=await bucket.list({prefix,limit:1000});
 if(result.truncated||!Array.isArray(result.objects))throw Error("Incomplete roster listing");
 const keys=result.objects.map(row=>row.key);
 if(keys.some(key=>typeof key!=="string"||!key.startsWith(prefix))||new Set(keys).size!==keys.length)throw Error("Invalid listing");
 return keys.sort();
}
// Exact roster partition. Do not fabricate journal evidence for an obsolete
// device. It remains registered at the source, and any later recovered edits
// require explicit review, never automatic production adoption.
function deviceBarrier(keys,prefix,deviceChecks,inactiveDevices,revision,retainedDevices=[]){
 if(!keys.length||!Array.isArray(deviceChecks)||!deviceChecks.length||!Array.isArray(inactiveDevices)||!Array.isArray(retainedDevices))return false;
 const union=[...deviceChecks,...inactiveDevices,...retainedDevices].map(d=>prefix+d?.id).sort();
 return same(keys,union)&&new Set(union).size===union.length&&
  deviceChecks.every(d=>d?.origin===previewOrigin&&d.revision===revision&&d.pending===0&&d.conflicts===0&&d.paused===true)&&
  retainedDevices.every(d=>d?.origin===previewOrigin&&(d.lastVerifiedRevision==="owner-attested-unknown"||Number.isSafeInteger(d.lastVerifiedRevision)&&d.lastVerifiedRevision>=0&&d.lastVerifiedRevision<revision)&&d.lastVerifiedPending===0&&d.lastVerifiedConflicts===0&&d.paused===true&&d.ownerConfirmedNoEditsSincePause===true&&d.registrationRetained===true&&d.destinationReviewRequired===true)&&
  inactiveDevices.every(d=>d?.origin===previewOrigin&&d.ownerConfirmedInactive===true&&d.pending==="unknown"&&d.registrationRetained===true&&d.willNotResumeSync===true&&d.manualReviewIfRecovered===true);
}
// Local operator only; do not expose this verifier through a Worker endpoint.
export const PRIVATE_EXPORT_LIMIT=64*1024*1024;
export async function verifyPrivatePortableExport(bytes,expectedHash=null){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>PRIVATE_EXPORT_LIMIT)throw Error("Private export size outside local review limit");
 const sha256=await digest(bytes);
 if(expectedHash!==null&&(!HASH.test(expectedHash)||sha256!==expectedHash))throw Error("Private export checksum differs");
 const state=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 if(state.schemaVersion!==9)throw Error("Private export schema differs");
 const report=await globalThis.MotorNoteBackup.inspect(state,9,globalThis.MotorNoteInventoryEngine.audit);
 if(validateSyncState(state).length)throw Error("Private export records fail synchronization validation");
 for(const row of state.sourceDocuments||[])if(row.source){
  const raw=atob(row.source.base64),original=Uint8Array.from(raw,c=>c.charCodeAt(0));
  if(original.byteLength!==row.source.size||await digest(original)!==row.source.sha256)throw Error("Private export document checksum differs");
 }
 const normalized=await normalizeAttachmentState(state);
 if(attachmentIssues(normalized.state).length)throw Error("Private export attachment evidence invalid");
 return {sha256,bytes:bytes.byteLength,report,state:normalized.state};
}
// Rehearse, never write. The returned manifest and ETags are private operator
// evidence, not a production activation audit. Run rehearseRelease *after*
// conditional publication against the actual destination; never transform
// this result into a server-copy-verified receipt.
export async function auditForwardMigration({source,destination,owner,expectedRevision,expectedDestinationRevision,deviceChecks,inactiveDevices=[],retainedDevices=[],freshBackupId,freshBackupBytes=null,freshBackupReceipt=null}={}){
 if(!source?.get||!source?.list||!destination?.get||source===destination||!HASH.test(owner||"")||!HASH.test(freshBackupId||"")||
  !Number.isSafeInteger(expectedRevision)||!Number.isSafeInteger(expectedDestinationRevision)||expectedDestinationRevision<1||expectedRevision<=expectedDestinationRevision)return fail("invalid-forward-input");
 const headKey="sync-revisions/v1/"+owner+"/head.json",devicePrefix="devices/v1/"+owner+"/",backupPrefix="v1/"+owner+"/",attachmentPrefix="sync-attachments/v1/"+owner+"/";
 let stage="device-barrier";
 try{
  const deviceKeys=await roster(source,devicePrefix);
  if(!deviceBarrier(deviceKeys,devicePrefix,deviceChecks,inactiveDevices,expectedRevision,retainedDevices))return fail(stage);
  stage="head-unverified";
  const sourceHead=await readObject(source,headKey,SYNC_REVISION_MAX_BYTES),destinationHead=await readObject(destination,headKey,SYNC_REVISION_MAX_BYTES);
  const sourceCompact=await readRevision(source,owner,{compact:true}),targetCompact=await readRevision(destination,owner,{compact:true});
  if(sourceCompact.current.revision!==expectedRevision||targetCompact.current.revision!==expectedDestinationRevision)return fail("revision-differs");
  if(!HASH.test(sourceCompact.source?.snapshotId||"")||!same(sourceCompact.source,targetCompact.source)||
   !same(sourceCompact.history.slice(0,expectedDestinationRevision),targetCompact.history))return fail("destination-not-ancestor");
  stage="source-replay-unverified";
  // Isolated blank *virtual* destination allows the original audit to prove
  // the full source history, baseline and required original files without
  // weakening its real destination-head guard or claiming a copy is verified.
  const audit=await auditSyncMigration({source,destination:{get:async()=>null},owner,sourceOrigin:previewOrigin,destinationOrigin:productionOrigin,expectedRevision,deviceChecks});
  if(audit.status!=="review-needed-before-copy")return fail(stage);
  stage="destination-replay-unverified";
  const baseline=await reviewBaseline(source,owner,sourceCompact.source.snapshotId,{attachmentsEnabled:true});
  if(baseline.status!=="review-ready")return fail(stage);
  let replay={revision:0,state:baseline.state,tombstones:[],applied:[]};
  while(replay.revision<expectedDestinationRevision){
   const page=await readDelta(source,owner,{after:replay.revision,through:expectedDestinationRevision});
   if(page.status!=="delta"||page.sourceSnapshotId!==sourceCompact.source.snapshotId||page.serverRevision!==expectedRevision||!page.entries.length||page.next<=replay.revision)return fail(stage);
   for(const entry of page.entries){
    const next=planReconciliation(replay,entry.batch,{baseRevision:entry.baseRevision,deviceId:entry.deviceId,validateState:validate});
    if(next.status!=="candidate"||next.revision!==entry.revision)return fail(stage);
    replay=next.next;
   }
  }
  const old=await readRevision(destination,owner);
  if(!same(old.current,replay))return fail("destination-not-ancestor");
  stage="fresh-backup-differs";
  const privateExport=freshBackupBytes!==null,attested=freshBackupReceipt!==null,latest=await readRevision(source,owner);
  if(privateExport&&attested)return fail(stage);
  if(attested){
   const receipt=freshBackupReceipt;
   // Owner reports the result of the offline file verifier; bytes are not
   // transmitted and are not independently inspected by this operator.
   if(receipt.ownerAttested!==true||receipt.sha256!==freshBackupId||
    !Number.isSafeInteger(receipt.bytes)||receipt.bytes<1||receipt.bytes>PRIVATE_EXPORT_LIMIT)return fail(stage);
   if(receipt.status==="private-export-matches-source"){
    if(receipt.revision!==expectedRevision||receipt.fingerprint!==await forwardStateFingerprint(latest.current.state))return fail(stage);
   }else{
    // Earlier v3 receipt may have reported state-differs at an older revision.
    // Its attested normalized fingerprint is re-compared to the CURRENT
    // independently replayed source. Never change or relabel the older report.
    if(!["private-export-state-differs","private-export-matches-approved-order-normalization","private-export-exact-match"].includes(receipt.status)||
       !Number.isSafeInteger(receipt.revision)||receipt.revision<0||receipt.revision>expectedRevision||
       receipt.normalization!=="top-level-record-order-v1"||!HASH.test(receipt.stateFingerprint||"")||
       !HASH.test(receipt.normalizedFingerprint||"")||receipt.normalizedFingerprint!==await forwardOrderSafeFingerprint(latest.current.state))return fail(stage);
   }
  }else{
   const fresh=privateExport?await verifyPrivatePortableExport(freshBackupBytes,freshBackupId):await reviewBaseline(source,owner,freshBackupId,{attachmentsEnabled:true});
   if((!privateExport&&fresh.status!=="review-ready")||!same(records(fresh.state),records(latest.current.state)))return fail(stage);
  }
  stage="immutable-list-unverified";
  const backupKeys=await roster(source,backupPrefix),attachmentKeys=await roster(source,attachmentPrefix);
  if(!backupKeys.includes(backupPrefix+sourceCompact.source.snapshotId)||(!privateExport&&!attested&&!backupKeys.includes(backupPrefix+freshBackupId))||attachmentKeys.length<audit.originalFiles)return fail(stage);
  const immutable=[];
  for(const key of [...backupKeys,...attachmentKeys]){
   const prefix=key.startsWith(backupPrefix)?backupPrefix:attachmentPrefix,expectedHash=key.slice(prefix.length);
   if(!HASH.test(expectedHash))return fail(stage);
   const max=SYNC_BASELINE_MAX_BYTES;
   const item=await readObject(source,key,max);
   if(item.sha256!==expectedHash)return fail("immutable-source-checksum");
   const existing=await destination.get(key);
   if(existing){
    const target=await readObject(destination,key,max);
    if(target.sha256!==item.sha256||target.bytes!==item.bytes)return fail("immutable-destination-differs");
    immutable.push({...item,destinationEtag:target.etag,copy:"retain"});
   }else immutable.push({...item,destinationEtag:null,copy:"create-only"});
  }
  stage="source-or-destination-moved";
  if(!same(sourceHead,await readObject(source,headKey,SYNC_REVISION_MAX_BYTES))||
   !same(destinationHead,await readObject(destination,headKey,SYNC_REVISION_MAX_BYTES))||
   !same(deviceKeys,await roster(source,devicePrefix))||
   !same(backupKeys,await roster(source,backupPrefix))||!same(attachmentKeys,await roster(source,attachmentPrefix)))return fail(stage);
  // Verify immutable manifest against the same object identities immediately
  // before returning. R2 operations must still use the manifest's exact ETags.
  for(const item of immutable){
   const object=await source.get(item.key),target=await destination.get(item.key);
   if(object?.etag!==item.etag||object.size!==item.bytes||(target?.etag??null)!==item.destinationEtag)return fail(stage);
  }
  return {status:"forward-ancestry-verified-no-copy",sourceRevision:expectedRevision,destinationRevision:expectedDestinationRevision,baseline:sourceCompact.source.snapshotId,
   sourceHead,destinationHead,sourceDevices:deviceKeys.length,activeDevices:deviceChecks.length,inactiveDevices:inactiveDevices.length,retainedPausedDevices:retainedDevices.length,sourceStateFingerprint:await forwardStateFingerprint(latest.current.state),sourceOrderSafeFingerprint:await forwardOrderSafeFingerprint(latest.current.state),freshBackupId,freshBackupKind:attested?(freshBackupReceipt.normalization==="top-level-record-order-v1"?"owner-attested-order-safe-private-export":"owner-attested-private-export"):privateExport?"private-manual-export":"verified-cloud-snapshot",sourceBackups:backupKeys.length,sourceAttachments:attachmentKeys.length,immutable,
   retainOldHeadAt:"migration-recovery/v1/"+owner+"/"+destinationHead.sha256+".json",
   destinationDeviceReviewRequired:true,sourceRetained:true,productionActivationAuthorized:false};
 }catch{return fail(stage);}
}

// Post-copy extension for a previously approved forward migration with an
// explicitly inactive old device. Existing rehearseRelease stays unchanged
// and must still be used when every registered device is active.
export async function rehearseForwardRelease({source,destination,owner,expectedRevision,deviceChecks,inactiveDevices=[],retainedDevices=[],expectedSourceHead}={}){
 if(!HASH.test(owner||"")||!source?.list||!source?.get||!destination?.get||source===destination||!HASH.test(expectedSourceHead?.sha256||"")||typeof expectedSourceHead.etag!=="string")return fail("invalid-forward-release");
 const prefix="devices/v1/"+owner+"/",headKey="sync-revisions/v1/"+owner+"/head.json";
 try{
  const keys=await roster(source,prefix);
  if(!deviceBarrier(keys,prefix,deviceChecks,inactiveDevices,expectedRevision,retainedDevices))return fail("device-barrier");
  const head=await readObject(source,headKey,SYNC_REVISION_MAX_BYTES);
  if(!same(head,expectedSourceHead))return fail("source-moved");
  const result=await auditSyncMigration({source,destination,owner,sourceOrigin:previewOrigin,destinationOrigin:productionOrigin,expectedRevision,deviceChecks});
  if(result.status!=="server-copy-verified")return result;
  const baseline=(await readRevision(source,owner,{compact:true})).source?.snapshotId;
  if(!HASH.test(baseline||"")||!same(head,await readObject(source,headKey,SYNC_REVISION_MAX_BYTES))||!same(keys,await roster(source,prefix)))return fail("source-moved");
  return {...result,baseline,sourceDevices:keys.length,activeDevices:deviceChecks.length,inactiveDevices:inactiveDevices.length,retainedPausedDevices:retainedDevices.length,inactiveRegistrationsRetained:true};
 }catch{return fail("forward-release-unverified");}
}

// Read-only fingerprint receipt for local-file verification. No private records
// are returned; operator must still verify exact device barrier and source head.
export async function fingerprintForwardSource({source,owner,expectedRevision,deviceChecks,inactiveDevices=[],retainedDevices=[]}={}){
 if(!source?.get||!source?.list||!HASH.test(owner||""))return fail("invalid-forward-input");
 const prefix="devices/v1/"+owner+"/",headKey="sync-revisions/v1/"+owner+"/head.json";
 try{
  const keys=await roster(source,prefix);
  if(!deviceBarrier(keys,prefix,deviceChecks,inactiveDevices,expectedRevision,retainedDevices))return fail("device-barrier");
  const head=await readObject(source,headKey,SYNC_REVISION_MAX_BYTES);
  const audit=await auditSyncMigration({source,destination:{get:async()=>null},owner,sourceOrigin:previewOrigin,destinationOrigin:productionOrigin,expectedRevision,deviceChecks});
  if(audit.status!=="review-needed-before-copy")return fail("source-replay-unverified");
  const sourceRevision=await readRevision(source,owner),fingerprint=await forwardStateFingerprint(sourceRevision.current.state);
  if(sourceRevision.current.revision!==expectedRevision||!same(head,await readObject(source,headKey,SYNC_REVISION_MAX_BYTES))||!same(keys,await roster(source,prefix)))return fail("source-moved");
  return {status:"source-fingerprint-verified",revision:expectedRevision,fingerprint,head,sourceDevices:keys.length,activeDevices:deviceChecks.length,inactiveDevices:inactiveDevices.length,retainedPausedDevices:retainedDevices.length};
 }catch{return fail("source-replay-unverified");}
}
