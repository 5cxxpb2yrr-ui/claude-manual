// Pure shared activation evidence shape/metadata verifier for CI and bounded Worker.
export const SOURCE="motornote-backups-preview",DEST="motornote-backups";
export const MAX_RECEIPT=64*1024,MAX_HEAD=32*1024*1024,MAX_OBJECT=16*1024*1024;
const HASH=/^[a-f0-9]{64}$/,same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),fail=code=>{throw Error(code);};
const sorted=rows=>rows.slice().sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
const view=row=>({key:row.key,bytes:row.bytes,etag:row.etag});
const validObject=(row,max)=>!!row&&typeof row.key==="string"&&Number.isSafeInteger(row.bytes)&&row.bytes>0&&row.bytes<=max&&typeof row.etag==="string"&&!!row.etag&&HASH.test(row.sha256||"");
export function approvalCheck(a,job,now){
 if(a?.version!==1||a.confirmation!=="ACTIVATE VERIFIED PRODUCTION SYNC"||a.reviewedMainSha!==job.sha||a.nonce!==job.nonce||
 !HASH.test(a.receiptSha256||"")||!HASH.test(a.expectedHeadSha256||"")||!Number.isSafeInteger(a.expectedRevision)||a.expectedRevision<1||
 !Number.isSafeInteger(a.expiresAt)||a.expiresAt<=now||a.expiresAt>now+24*60*60*1000)return fail("activation-approval-unverified");
 return a;
}
export function validateHead(head,audit){
 const n=audit.revision;
 if(head?.version!==1||head.source?.snapshotId!==audit.baseline||head.current?.revision!==n||
 !Array.isArray(head.history)||head.history.length!==n||!Array.isArray(head.current.applied)||head.current.applied.length!==n||
 !Array.isArray(head.current.tombstones)||head.current.tombstones.length!==audit.tombstones)return fail("head-history-unverified");
 const seen=new Set();
 for(let i=0;i<n;i++){
  const h=head.history[i],r=head.current.applied[i],key=JSON.stringify([r?.deviceId,r?.id]);
  if(h?.revision!==i+1||r?.revision!==i+1||h.deviceId!==r.deviceId||h.batchId!==r.id||h.baseRevision!==r.baseRevision||
   !Number.isSafeInteger(r.baseRevision)||r.baseRevision<0||r.baseRevision>=r.revision||typeof r.id!=="string"||!r.id||typeof r.deviceId!=="string"||!r.deviceId||r.batch?.id!==r.id||!Array.isArray(r.batch.operations)||seen.has(key))return fail("head-history-unverified");
  seen.add(key);
 }
}

export function validateActivationEnvelope(receipt,approval){
 const audit=receipt?.audit,v=receipt?.actualVerification;
 if(audit?.status!=="server-copy-verified"||audit.revision!==approval.expectedRevision||audit.receipts!==audit.revision||
 !Number.isSafeInteger(audit.tombstones)||audit.tombstones<0||!Number.isSafeInteger(audit.originalFiles)||audit.originalFiles<0||
 audit.requiredDestinationObjects!==audit.originalFiles+1||audit.verifiedDestinationObjects!==audit.requiredDestinationObjects||
 audit.sourceRetained!==true||audit.destinationDeviceReviewRequired!==true||!HASH.test(audit.baseline||"")||
 v?.productionActivationAuthorized!==false||v.operatorCleanupVerified!==true||v.sourceInventoryAndRosterUnchanged!==true||v.destinationRosterUnchanged!==true||v.destinationDeviceReviewRequired!==true||
 v.sourceRevision!==audit.revision||v.destinationRevision!==audit.revision||!Number.isSafeInteger(v.ancestorRevision)||v.ancestorRevision<1||v.ancestorRevision>=audit.revision||!Number.isSafeInteger(v.copyRun)||v.copyRun<1)return fail("activation-receipt-unverified");
 const headKey=v.sourceHead?.key,m=/^sync-revisions\/v1\/([a-f0-9]{64})\/head\.json$/.exec(headKey||"");
 if(!m||v.destinationHead?.key!==headKey||!validObject(v.sourceHead,MAX_HEAD)||!validObject(v.destinationHead,MAX_HEAD)||
 v.sourceHead.sha256!==v.destinationHead.sha256||v.sourceHead.sha256!==approval.expectedHeadSha256||v.sourceHead.bytes!==v.destinationHead.bytes||
 audit.sourceHeadSha256!==v.sourceHead.sha256||audit.destinationHeadSha256!==v.destinationHead.sha256)return fail("head-proof-unverified");
 const owner=m[1],backupPrefix="v1/"+owner+"/",filePrefix="sync-attachments/v1/"+owner+"/",devicePrefix="devices/v1/"+owner+"/",baselineKey=backupPrefix+audit.baseline;
 const recovery=v.retainedOldHead;
 if(!validObject(recovery,MAX_HEAD)||recovery.key!=="migration-recovery/v1/"+owner+"/"+recovery.sha256+".json"||recovery.sha256!==audit.retainedPredecessorSha256)return fail("recovery-proof-unverified");
 const manifest=v.allImmutableObjects;
 if(!Array.isArray(manifest)||manifest.length!==audit.verifiedAllImmutableObjects||manifest.length<audit.requiredDestinationObjects||manifest.length>1000)return fail("immutable-manifest-unverified");
 const keys=new Set();
 for(const row of manifest){
  if(!HASH.test(row?.sha256||"")||!(row.key===backupPrefix+row.sha256||row.key===filePrefix+row.sha256)||keys.has(row.key)||
   !Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>MAX_OBJECT||typeof row.sourceEtag!=="string"||!row.sourceEtag||typeof row.destinationEtag!=="string"||!row.destinationEtag||!["retain","create-only"].includes(row.copy))return fail("immutable-manifest-unverified");
  keys.add(row.key);
 }
 const required=manifest.filter(row=>row.key===baselineKey||row.key.startsWith(filePrefix));
 if(required.length!==audit.requiredDestinationObjects||!required.some(row=>row.key===baselineKey)||required.filter(row=>row.key.startsWith(filePrefix)).length!==audit.originalFiles)return fail("required-originals-unverified");
 if(!Array.isArray(v.sourceRoster)||!Array.isArray(v.destinationRoster)||v.sourceRoster.length!==audit.sourceDevices||
 !Number.isSafeInteger(audit.activeDevices)||audit.activeDevices<1||!Number.isSafeInteger(audit.retainedPausedDevices)||!Number.isSafeInteger(audit.inactiveDevices)||
 audit.activeDevices+audit.retainedPausedDevices+audit.inactiveDevices!==audit.sourceDevices||audit.inactiveRegistrationsRetained!==true)return fail("roster-unverified");
 const sourceExpected=sorted(manifest.map(r=>({key:r.key,bytes:r.bytes,etag:r.sourceEtag}))),destExpected=sorted(manifest.map(r=>({key:r.key,bytes:r.bytes,etag:r.destinationEtag})));

 return {audit,v,headKey,owner,backupPrefix,filePrefix,devicePrefix,baselineKey,recovery,required,sourceExpected,destExpected};
}
export async function verifyActivationMetadata(envelope,list,stage=async(_label,fn)=>fn()){
 const {v,headKey,backupPrefix,filePrefix,devicePrefix,recovery,sourceExpected,destExpected}=envelope;

  for(const [bucket,expected,roster,head] of [[SOURCE,sourceExpected,v.sourceRoster,v.sourceHead],[DEST,destExpected,v.destinationRoster,v.destinationHead]]){
   const label=bucket===SOURCE?"source":"destination";
   const actual=sorted([...(await stage(label+"-backup-list",()=>list(bucket,backupPrefix))),...(await stage(label+"-original-list",()=>list(bucket,filePrefix)))].map(view));
   if(!same(actual,expected))return fail("immutable-metadata-moved");
   const currentRoster=sorted((await stage(label+"-device-roster-list",()=>list(bucket,devicePrefix))).map(view));
   if(!same(currentRoster,sorted(roster.map(view))))return fail("device-roster-moved");
   if(!same((await stage(label+"-head-metadata",()=>list(bucket,headKey))).map(view),[view(head)]))return fail("head-moved");
  }
  if(!same((await stage("destination-recovery-metadata",()=>list(DEST,recovery.key))).map(view),[view(recovery)]))return fail("recovery-moved");
}
