// Operator-only helper: never imported by the app Worker or an activation job.
// Execute against explicitly authorized dedicated source/destination bindings.
// No delete, restore, synchronization activation, device registration or Drive credentials.
import {auditForwardMigration,rehearseForwardRelease} from "./garage-sync-forward-audit.mjs";
import {SYNC_BASELINE_MAX_BYTES,SYNC_REVISION_MAX_BYTES} from "./public/garage-sync-limits.mjs";
const HASH=/^[a-f0-9]{64}$/;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
export const forwardOperatorAuthorizationDigest=({owner,plan,deviceChecks,inactiveDevices=[],retainedDevices=[],freshBackupReceipt})=>digest(new TextEncoder().encode(JSON.stringify(canonical({owner,plan,deviceChecks,inactiveDevices,retainedDevices,freshBackupReceipt}))));
const fail=(code,headPublished=false)=>({status:headPublished?"head-published-review-required":"blocked",code,headPublished,productionActivationAuthorized:false});
async function getVerified(bucket,expected,max,{etag=true}={}){
 const object=await bucket.get(expected.key);
 if(!object||object.size!==expected.bytes||object.size<1||object.size>max||(etag&&object.etag!==expected.etag))throw Error("object identity");
 const bytes=new Uint8Array(await object.arrayBuffer());
 if(bytes.byteLength!==object.size||await digest(bytes)!==expected.sha256)throw Error("object checksum");
 return {object,bytes};
}
const metadata=object=>({...object.httpMetadata?{httpMetadata:object.httpMetadata}:{},...object.customMetadata?{customMetadata:object.customMetadata}:{}});
function sourceManifest(immutable){return immutable.map(({key,etag,bytes,sha256})=>({key,etag,bytes,sha256}));}
function sameApprovedPlan(actual,approved){
 if(!actual||actual.status!==approved.status||!Array.isArray(actual.immutable))return false;
 const {immutable:a,...actualHeader}=actual,{immutable:b,...approvedHeader}=approved;
 if(!same(actualHeader,approvedHeader)||!same(sourceManifest(a),sourceManifest(b)))return false;
 // An interrupted attempt may already have created an approved immutable
 // object. Its exact bytes were reverified by the audit; no new approval
 // needed for this idempotent completion. Retained objects may not move.
 return b.every((row,i)=>row.copy==="retain"?a[i].copy==="retain"&&a[i].destinationEtag===row.destinationEtag:["retain","create-only"].includes(a[i].copy));
}
export async function executeForwardCopy({source,destination,owner,plan,deviceChecks,inactiveDevices=[],retainedDevices=[],freshBackupReceipt,approval}={}){
 if(!source?.get||!source?.list||!destination?.get||!destination?.put||source===destination||!HASH.test(owner||"")||
  plan?.status!=="forward-ancestry-verified-no-copy"||plan.productionActivationAuthorized!==false||!Array.isArray(plan.immutable)||
  freshBackupReceipt?.ownerAttested!==true||approval?.confirmation!=="PUBLISH VERIFIED FORWARD HEAD"||
  approval?.sourceRevision!==plan.sourceRevision||approval?.destinationRevision!==plan.destinationRevision||
  !HASH.test(approval?.authorizationSha256||""))return fail("explicit-approval-required");
 let published=false,casAttempted=false,stage="approved-plan-differs";
 try{
  const auth=await forwardOperatorAuthorizationDigest({owner,plan,deviceChecks,inactiveDevices,retainedDevices,freshBackupReceipt});
  if(auth!==approval.authorizationSha256)return fail(stage);
  const input={source,destination,owner,expectedRevision:plan.sourceRevision,expectedDestinationRevision:plan.destinationRevision,deviceChecks,inactiveDevices,retainedDevices,freshBackupId:freshBackupReceipt.sha256,freshBackupReceipt};
  const current=await auditForwardMigration(input);
  if(!sameApprovedPlan(current,plan))return fail(stage);
  const headKey="sync-revisions/v1/"+owner+"/head.json",recoveryKey="migration-recovery/v1/"+owner+"/"+plan.destinationHead.sha256+".json";
  if(plan.sourceHead.key!==headKey||plan.destinationHead.key!==headKey||plan.retainOldHeadAt!==recoveryKey||
   !HASH.test(plan.sourceHead.sha256)||!HASH.test(plan.destinationHead.sha256))return fail(stage);
  for(const row of plan.immutable){
   const valid=row.key==="v1/"+owner+"/"+row.sha256||row.key==="sync-attachments/v1/"+owner+"/"+row.sha256;
   if(!valid||!HASH.test(row.sha256)||!["retain","create-only"].includes(row.copy))return fail(stage);
  }
  stage="old-head-retention-failed";
  const old=await getVerified(destination,plan.destinationHead,SYNC_REVISION_MAX_BYTES);
  const retained={...plan.destinationHead,key:recoveryKey};
  // Retain the exact predecessor before the first immutable copy. Idempotent
  // retries never overwrite the previous recovery artifact.
  await destination.put(recoveryKey,old.bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:retained.sha256,httpMetadata:{contentType:"application/json"}});
  await getVerified(destination,retained,SYNC_REVISION_MAX_BYTES,{etag:false});
  stage="immutable-copy-failed";
  let copied=0;
  for(const row of plan.immutable){
   const data=await getVerified(source,row,SYNC_BASELINE_MAX_BYTES);
   const existing=await destination.get(row.key);
   if(row.copy==="retain"){
    if(!existing||existing.etag!==row.destinationEtag)throw Error("retained object moved");
   }else if(!existing){
    // A conflicting concurrent creator cannot be overwritten.
    const result=await destination.put(row.key,data.bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:row.sha256,...metadata(data.object)});
    if(result)copied++;
   }
   await getVerified(destination,row,SYNC_BASELINE_MAX_BYTES,{etag:false});
  }
  stage="recheck-before-head-failed";
  // Re-run the full source/predecessor replay after all copies. New destination
  // immutable ETags may differ only where a create-only copy was approved.
  const checked=await auditForwardMigration(input);
  if(checked.status!==plan.status||checked.sourceRevision!==plan.sourceRevision||checked.destinationRevision!==plan.destinationRevision||
   checked.sourceStateFingerprint!==plan.sourceStateFingerprint||checked.freshBackupId!==plan.freshBackupId||
   !same(checked.sourceHead,plan.sourceHead)||!same(checked.destinationHead,plan.destinationHead)||
   !same(sourceManifest(checked.immutable),sourceManifest(plan.immutable))||checked.immutable.some(row=>row.copy!=="retain"))return fail(stage);
  await getVerified(destination,retained,SYNC_REVISION_MAX_BYTES,{etag:false});
  const newest=await getVerified(source,plan.sourceHead,SYNC_REVISION_MAX_BYTES);
  await getVerified(destination,plan.destinationHead,SYNC_REVISION_MAX_BYTES);
  stage="destination-head-cas-failed";
  // Only this one operation mutates an existing object. R2 native conditional
  // PUT must match the exact approved predecessor ETag. No unconditional retry.
  casAttempted=true;
  const applied=await destination.put(headKey,newest.bytes,{onlyIf:{etagMatches:plan.destinationHead.etag},sha256:plan.sourceHead.sha256,httpMetadata:{contentType:"application/json"}});
  if(!applied)return fail(stage);
  published=true;
  stage="published-head-verification-failed";
  await getVerified(destination,plan.sourceHead,SYNC_REVISION_MAX_BYTES,{etag:false});
  await getVerified(destination,retained,SYNC_REVISION_MAX_BYTES,{etag:false});
  // Independent post-copy audit on the real destination; source movement
  // blocks activation, retaining both heads and source. Never auto-rollback.
  const post=await rehearseForwardRelease({source,destination,owner,expectedRevision:plan.sourceRevision,deviceChecks,inactiveDevices,retainedDevices,expectedSourceHead:plan.sourceHead});
  if(post.status!=="server-copy-verified")return fail(post.code||stage,true);
  // Verify ALL historical backup objects, not merely baseline/originals
  // required by the synchronization release audit.
  for(const row of plan.immutable)await getVerified(destination,row,SYNC_BASELINE_MAX_BYTES,{etag:false});
  return {status:"forward-copy-verified",headPublished:true,copiedImmutableObjects:copied,verifiedImmutableObjects:plan.immutable.length,retainedOldHead:retained,
   postCopyAudit:post,productionActivationAuthorized:false};
  }catch{
  if(casAttempted&&!published){
   // Lost response is not evidence of a failed conditional write. Re-read
   // the exact head; do not retry, roll back, or enable production blindly.
   try{await getVerified(destination,plan.sourceHead,SYNC_REVISION_MAX_BYTES,{etag:false});return fail("cas-response-lost-head-present",true);}catch{}
   try{await getVerified(destination,plan.destinationHead,SYNC_REVISION_MAX_BYTES);return fail(stage);}catch{}
   return {status:"head-publication-uncertain",code:stage,headPublished:null,productionActivationAuthorized:false};
  }
  return fail(stage,published);
 }
}
