// Owner-approved bounded R2 operator. No production activation, delete, or
// unconditional overwrite. Offline exact replay/manifest is a separate gate.
import {forwardOperatorAuthorizationDigest} from "./garage-sync-forward-operator.mjs";
import {SYNC_BASELINE_MAX_BYTES,SYNC_REVISION_MAX_BYTES} from "./public/garage-sync-limits.mjs";
const HASH=/^[a-f0-9]{64}$/,hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const sha=async b=>hex(await crypto.subtle.digest("SHA-256",b));
const refuse=(code)=>({status:"blocked",code,productionActivationAuthorized:false});
const exact=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sorted=a=>a.slice().sort((x,y)=>x.key.localeCompare(y.key));
function identity(object,row,etag=true){return !!object&&object.size===row.bytes&&(!etag||object.etag===row.etag);}
async function nativeDigest(object,row){return identity(object,row,false)&&object.checksums?.sha256!==undefined&&hex(object.checksums.sha256)===row.sha256;}
async function verifiedBytes(bucket,row,checkEtag=true){
 const object=await bucket.get(row.key);if(!identity(object,row,checkEtag))throw Error("object identity");
 const bytes=new Uint8Array(await object.arrayBuffer());if(bytes.byteLength!==row.bytes||await sha(bytes)!==row.sha256)throw Error("object checksum");
 return {object,bytes};
}
async function unchangedHead(bucket,row){if(!identity(await bucket.head(row.key),row))throw Error("head moved");}
async function nativeCopy(source,destination,row,{targetKey=row.key,condition={etagDoesNotMatch:"*"}}={}){
 const object=await source.get(row.key);
 if(!identity(object,row))throw Error("source object identity");
 // Native R2 checks the exact approved SHA during streaming upload.
 // The emulator or an old binding without body uses bounded verified bytes.
 let body=object.body;
 if(!body){body=new Uint8Array(await object.arrayBuffer());if(body.byteLength!==row.bytes||await sha(body)!==row.sha256)throw Error("source checksum");}
 return destination.put(targetKey,body,{onlyIf:condition,sha256:row.sha256,...(object.httpMetadata?{httpMetadata:object.httpMetadata}:{}),...(object.customMetadata?{customMetadata:object.customMetadata}:{})});
}
async function listExact(bucket,prefix){
 const r=await bucket.list({prefix,limit:1000});if(r.truncated||!Array.isArray(r.objects))throw Error("incomplete list");
 return sorted(r.objects.map(x=>({key:x.key,etag:x.etag,bytes:x.size})));
}
function validatePlan(input){
 const {owner,plan,approval,freshBackupReceipt,deviceChecks,inactiveDevices=[],retainedDevices=[]}=input;
 if(!HASH.test(owner||"")||plan?.status!=="forward-ancestry-verified-no-copy"||plan.productionActivationAuthorized!==false||
 !Number.isSafeInteger(plan.sourceRevision)||!Number.isSafeInteger(plan.destinationRevision)||plan.sourceRevision<=plan.destinationRevision||
 !Array.isArray(plan.immutable)||!plan.immutable.length||plan.immutable.length>40||freshBackupReceipt?.ownerAttested!==true||
 approval?.confirmation!=="PUBLISH VERIFIED FORWARD HEAD"||approval.sourceRevision!==plan.sourceRevision||approval.destinationRevision!==plan.destinationRevision||
 !HASH.test(approval.authorizationSha256||"")||!Array.isArray(deviceChecks)||!Array.isArray(inactiveDevices)||!Array.isArray(retainedDevices))return false;
 const headKey="sync-revisions/v1/"+owner+"/head.json",recovery="migration-recovery/v1/"+owner+"/"+plan.destinationHead?.sha256+".json";
 const validHead=r=>r?.key===headKey&&HASH.test(r.sha256||"")&&typeof r.etag==="string"&&Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=SYNC_REVISION_MAX_BYTES;
 if(!validHead(plan.sourceHead)||!validHead(plan.destinationHead)||plan.retainOldHeadAt!==recovery||!HASH.test(plan.baseline||"")||
   !plan.immutable.some(x=>x.key==="v1/"+owner+"/"+plan.baseline))return false;
 const keys=new Set();for(const x of plan.immutable){
  if(keys.has(x.key)||!HASH.test(x.sha256||"")||!(x.key==="v1/"+owner+"/"+x.sha256||x.key==="sync-attachments/v1/"+owner+"/"+x.sha256)||
   typeof x.etag!=="string"||!Number.isSafeInteger(x.bytes)||x.bytes<1||x.bytes>SYNC_BASELINE_MAX_BYTES||
   !(x.copy==="retain"&&typeof x.destinationEtag==="string"||x.copy==="create-only"&&x.destinationEtag===null))return false;
  keys.add(x.key);
 }
 return true;
}
export async function executeForwardStep(input={}){
 const {source,destination,owner,plan,approval,deviceChecks,inactiveDevices=[],retainedDevices=[],freshBackupReceipt,step,index}=input;
 if(!source?.get||!source?.head||!source?.list||!destination?.get||!destination?.head||!destination?.put||source===destination||!validatePlan(input))return refuse("invalid-approved-plan");
 if(await forwardOperatorAuthorizationDigest({owner,plan,deviceChecks,inactiveDevices,retainedDevices,freshBackupReceipt})!==approval.authorizationSha256)return refuse("approved-plan-differs");
 const rollback={...plan.destinationHead,key:plan.retainOldHeadAt};
 try{
  await unchangedHead(source,plan.sourceHead);await unchangedHead(destination,plan.destinationHead);
  if(step==="status")return {status:"operator-ready",sourceRevision:plan.sourceRevision,destinationRevision:plan.destinationRevision,copyIndices:plan.immutable.flatMap((row,i)=>row.copy==="create-only"?[i]:[]),productionActivationAuthorized:false};
  if(step==="retain"){
   const existing=await destination.head(rollback.key);
   if(!existing)await nativeCopy(destination,destination,plan.destinationHead,{targetKey:rollback.key});
   if(!await nativeDigest(await destination.head(rollback.key),rollback))throw Error("rollback checksum missing");
   return {status:"rollback-retained",productionActivationAuthorized:false};
  }
  if(!await nativeDigest(await destination.head(rollback.key),rollback))return refuse("rollback-not-retained");
  if(step==="copy"){
   if(!Number.isSafeInteger(index)||index<0||index>=plan.immutable.length)return refuse("invalid-copy-index");
   const row=plan.immutable[index];if(!identity(await source.head(row.key),row))return refuse("source-object-moved");
   const target=await destination.head(row.key);
   if(row.copy==="retain"){
    if(!target||target.etag!==row.destinationEtag||target.size!==row.bytes)return refuse("retained-object-moved");
   }else{
    if(!target)await nativeCopy(source,destination,row);
    if(!await nativeDigest(await destination.head(row.key),row))return refuse("copied-object-checksum-unverified");
   }
   return {status:"immutable-verified",index,productionActivationAuthorized:false};
  }
  if(step!=="publish")return refuse("invalid-step");
  // Recheck the complete source immutable manifest and exact device roster.
  // Each create-only destination object must expose the native R2 SHA used
  // at PUT; retained object identities were independently read/hash-verified.
  const immutable=sorted(plan.immutable.map(({key,etag,bytes})=>({key,etag,bytes})));
  const listed=sorted([...(await listExact(source,"v1/"+owner+"/")),...(await listExact(source,"sync-attachments/v1/"+owner+"/"))]);
  if(!exact(immutable,listed))return refuse("source-manifest-moved");
  const keys=(await listExact(source,"devices/v1/"+owner+"/")).map(x=>x.key);
  const approvedKeys=[...deviceChecks,...inactiveDevices,...retainedDevices].map(x=>"devices/v1/"+owner+"/"+x.id).sort();
  if(!exact(keys,approvedKeys)||new Set(approvedKeys).size!==approvedKeys.length)return refuse("source-roster-moved");
  for(const row of plan.immutable){
   const target=await destination.head(row.key);
   if(row.copy==="retain"){if(!target||target.etag!==row.destinationEtag||target.size!==row.bytes)return refuse("retained-object-moved");}
   else if(!await nativeDigest(target,row))return refuse("copy-incomplete");
  }
  await unchangedHead(source,plan.sourceHead);await unchangedHead(destination,plan.destinationHead);
  if(!await nativeDigest(await destination.head(rollback.key),rollback))return refuse("rollback-not-retained");
  // The exact head SHA is enforced by native PUT and the only mutable key
  // must still match the exact reviewed destination ETag.
  const written=await nativeCopy(source,destination,plan.sourceHead,{condition:{etagMatches:plan.destinationHead.etag}});
  if(!written)return refuse("head-cas-refused");
  if(!await nativeDigest(await destination.head(plan.sourceHead.key),plan.sourceHead))return {status:"head-published-review-required",productionActivationAuthorized:false};
  return {status:"head-published-review-required",revision:plan.sourceRevision,productionActivationAuthorized:false};
 }catch{
  // A failed response is never permission to retry a mutable write.
  return refuse(step==="publish"?"publication-outcome-requires-independent-check":"step-failed");
 }
}
