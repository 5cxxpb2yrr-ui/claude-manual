// Development-only helper for explicitly approved production activation.
// Never logs private receipt, object keys, hashes, records or credentials.
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
const REPO="5cxxpb2yrr-ui/claude-manual",OWNER="5cxxpb2yrr-ui",SOURCE="motornote-backups-preview",DEST="motornote-backups";
const HASH=/^[a-f0-9]{64}$/,MAX_RECEIPT=64*1024,MAX_HEAD=32*1024*1024,MAX_OBJECT=16*1024*1024;
const sha=b=>createHash("sha256").update(b).digest("hex");
function json(b,label="activation-evidence"){try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));}catch{throw Error(label+"-json-invalid");}}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),fail=code=>{throw Error(code);};
// Stable stage labels only. Never propagate remote bodies, object paths,
// user data, native fetch messages, process output or credentials.
const SAFE_READ_CODES=new Set(["r2-read-authorization-unavailable","r2-token-format-invalid","r2-network-unavailable","r2-network-timeout","r2-object-read-unavailable","r2-object-not-found","r2-object-size-unverified","r2-object-body-unavailable","r2-object-body-read-failed","r2-list-incomplete","r2-list-json-invalid"]);
async function stage(label,fn){try{return await fn();}catch(e){const safe=SAFE_READ_CODES.has(e?.message)?e.message:"unavailable";return fail(label+":"+safe);}}
// Publish only the exact internal codes produced by this verifier, including
// literal R2 digits. A broad character-pattern check can both hide real
// codes and accidentally expose a native exception that resembles a code.
const SAFE_DIRECT_CODES=new Set([...SAFE_READ_CODES,...["activation-approval-moved","activation-approval-unverified","activation-git-ref-check-failed","activation-proof-read-unavailable","activation-receipt-checksum","activation-receipt-unverified","activation-ref-rejected","device-roster-moved","github-event-read-unavailable","head-checksum-differs","head-history-unverified","head-moved","head-proof-unverified","immutable-manifest-unverified","immutable-metadata-moved","production-configuration-prepare-failed","production-drive-credentials-required","recovery-checksum-differs","recovery-history-differs","recovery-moved","recovery-proof-unverified","required-original-checksum-differs","required-originals-unverified","roster-unverified","activation-marker-json-invalid","activation-receipt-json-invalid","destination-head-json-invalid","destination-recovery-json-invalid","github-event-json-invalid","activation-proof-json-invalid"]]);
const SAFE_STAGE_LABELS=new Set(["activation-marker-read","activation-receipt-read","source-backup-list","destination-backup-list","source-original-list","destination-original-list","source-device-roster-list","destination-device-roster-list","source-head-metadata","destination-head-metadata","destination-recovery-metadata","source-head-read","destination-head-read","destination-recovery-read","source-required-original-read","destination-required-original-read","activation-marker-recheck"]);
export function sanitizedActivationFailure(error){
 const code=typeof error?.message==="string"?error.message:"";
 if(SAFE_DIRECT_CODES.has(code))return code;
 const parts=code.split(":");
 if(parts.length===2&&SAFE_STAGE_LABELS.has(parts[0])&&(SAFE_READ_CODES.has(parts[1])||parts[1]==="unavailable"))return code;
 return "Private activation evidence unavailable; production not activated.";
}
export function driveCredentialAvailability(env={}){
 return {clientSecretPresent:typeof env.GOOGLE_DRIVE_CLIENT_SECRET==="string"&&env.GOOGLE_DRIVE_CLIENT_SECRET.length>=16,encryptionKeyValid:/^[a-f0-9]{64}$/i.test(env.GOOGLE_DRIVE_ENCRYPTION_KEY||"")};
}
export function parseActivationRef({repository,actor,owner,eventName,event,sha:commit,ref}={}){
 if(repository!==REPO||actor!==OWNER||owner!==OWNER||eventName!=="create"||event?.ref_type!=="branch"||event?.repository?.full_name!==REPO)return fail("activation-ref-rejected");
 const m=/^production-activate\/([a-f0-9]{40})\/([a-f0-9]{16,32})$/.exec(event.ref||"");
 if(!m||commit!==m[1]||ref!=="refs/heads/"+event.ref)return fail("activation-ref-rejected");
 return {sha:m[1],nonce:m[2],ref:event.ref};
}
const sorted=rows=>rows.slice().sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
const view=row=>({key:row.key,bytes:row.bytes,etag:row.etag});
const validObject=(row,max)=>!!row&&typeof row.key==="string"&&Number.isSafeInteger(row.bytes)&&row.bytes>0&&row.bytes<=max&&typeof row.etag==="string"&&!!row.etag&&HASH.test(row.sha256||"");
function approvalCheck(a,job,now){
 if(a?.version!==1||a.confirmation!=="ACTIVATE VERIFIED PRODUCTION SYNC"||a.reviewedMainSha!==job.sha||a.nonce!==job.nonce||
 !HASH.test(a.receiptSha256||"")||!HASH.test(a.expectedHeadSha256||"")||!Number.isSafeInteger(a.expectedRevision)||a.expectedRevision<1||
 !Number.isSafeInteger(a.expiresAt)||a.expiresAt<=now||a.expiresAt>now+24*60*60*1000)return fail("activation-approval-unverified");
 return a;
}
function validateHead(head,audit){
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
export async function verifyActivationEvidence({job,read,list,now=Date.now(),priorProof=null}={}){
 if(!job||typeof read!=="function"||typeof list!=="function")return fail("activation-approval-unverified");
 const markerKey="migration-activation/v1/"+job.nonce+"/approval.json";
 const markerBytes=await stage("activation-marker-read",()=>read(DEST,markerKey,MAX_RECEIPT)),approval=approvalCheck(json(markerBytes,"activation-marker"),job,now);
 const receiptKey="migration-activation/v1/receipts/"+approval.receiptSha256+".json",receiptBytes=await stage("activation-receipt-read",()=>read(DEST,receiptKey,MAX_RECEIPT));
 if(sha(receiptBytes)!==approval.receiptSha256)return fail("activation-receipt-checksum");
 const receipt=json(receiptBytes,"activation-receipt"),audit=receipt?.audit,v=receipt?.actualVerification;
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
 async function verifyMetadata(){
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
 await verifyMetadata();
 const sourceHeadBytes=await stage("source-head-read",()=>read(SOURCE,headKey,MAX_HEAD)),destHeadBytes=await stage("destination-head-read",()=>read(DEST,headKey,MAX_HEAD));
 if(sourceHeadBytes.byteLength!==v.sourceHead.bytes||destHeadBytes.byteLength!==v.destinationHead.bytes||sha(sourceHeadBytes)!==v.sourceHead.sha256||sha(destHeadBytes)!==v.destinationHead.sha256)return fail("head-checksum-differs");
 const current=json(destHeadBytes,"destination-head");validateHead(current,audit);
 const oldBytes=await stage("destination-recovery-read",()=>read(DEST,recovery.key,MAX_HEAD));
 if(oldBytes.byteLength!==recovery.bytes||sha(oldBytes)!==recovery.sha256)return fail("recovery-checksum-differs");
 const old=json(oldBytes,"destination-recovery");
 if(old?.version!==1||old.current?.revision!==v.ancestorRevision||old.source?.snapshotId!==audit.baseline||
 !Array.isArray(old.history)||!same(old.history,current.history.slice(0,v.ancestorRevision))||
 !Array.isArray(old.current.applied)||!same(old.current.applied,current.current.applied.slice(0,v.ancestorRevision)))return fail("recovery-history-differs");
 for(const row of required)for(const bucket of [SOURCE,DEST]){
  const bytes=await stage((bucket===SOURCE?"source":"destination")+"-required-original-read",()=>read(bucket,row.key,MAX_OBJECT));if(bytes.byteLength!==row.bytes||sha(bytes)!==row.sha256)return fail("required-original-checksum-differs");
 }
 await verifyMetadata();
 const finalMarker=await stage("activation-marker-recheck",()=>read(DEST,markerKey,MAX_RECEIPT));
 if(sha(finalMarker)!==sha(markerBytes))return fail("activation-approval-moved");
 const proof={receiptSha256:approval.receiptSha256,approvalSha256:sha(markerBytes),revision:audit.revision};
 if(priorProof!==null&&!same(proof,priorProof))return fail("activation-approval-moved");
 return {audit,proof};
}
function assertPinned(job){
 const read=(...args)=>{try{return execFileSync("git",args,{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();}catch{return fail("activation-git-ref-check-failed");}};
 if(read("rev-parse","HEAD")!==job.sha||read("ls-remote","--exit-code","origin","refs/heads/main")!==job.sha+"\trefs/heads/main"||read("ls-remote","--exit-code","origin","refs/heads/"+job.ref)!==job.sha+"\trefs/heads/"+job.ref)return fail("activation-ref-rejected");
}
export function createR2ReadClient({account,token,fetcher=fetch}={}){
 if(!/^[a-f0-9]{32}$/.test(account||"")||typeof token!=="string"||!token)return fail("r2-read-authorization-unavailable");
 if(/[\s\u0000-\u001f\u007f]/.test(token))return fail("r2-token-format-invalid");
 const request=async(bucket,suffix)=>{
  if(![SOURCE,DEST].includes(bucket))return fail("r2-read-authorization-unavailable");
  let r;try{r=await fetcher("https://api.cloudflare.com/client/v4/accounts/"+account+"/r2/buckets/"+bucket+"/objects"+suffix,{headers:{Authorization:"Bearer "+token,"Accept-Encoding":"identity"},redirect:"error",signal:AbortSignal.timeout(90000)});}catch(e){return fail(e?.name==="TimeoutError"||e?.name==="AbortError"?"r2-network-timeout":"r2-network-unavailable");}
  if(r.status===401||r.status===403)return fail("r2-read-authorization-unavailable");
  if(r.status===404)return fail("r2-object-not-found");
  if(!r.ok)return fail("r2-object-read-unavailable");return r;
 };
 return {read:async(bucket,key,max)=>{
  // R2 REST object paths require literal slash delimiters; escape each key segment independently.
  const r=await request(bucket,"/"+key.split("/").map(encodeURIComponent).join("/"));const declared=r.headers.get("content-length");
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))return fail("r2-object-size-unverified");
  let reader;try{reader=r.body?.getReader();}catch{return fail("r2-object-body-unavailable");}if(!reader)return fail("r2-object-body-unavailable");
  let n=0,chunks=[];try{while(true){const {done,value}=await reader.read().catch(()=>fail("r2-object-body-read-failed"));if(done)break;n+=value.byteLength;if(n>max){await reader.cancel();return fail("r2-object-size-unverified");}chunks.push(value);}}finally{reader.releaseLock();}
  if(!n||declared!==null&&n!==Number(declared))return fail("r2-object-size-unverified");
  const bytes=new Uint8Array(n);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.byteLength;}return bytes;
 },list:async(bucket,prefix)=>{
  const r=await request(bucket,"?prefix="+encodeURIComponent(prefix)+"&limit=1000");let v;try{v=await r.json();}catch{return fail("r2-list-json-invalid");}
  if(v.success!==true||!Array.isArray(v.result)||v.result.length>=1000||v.result_info?.is_truncated===true||v.result_info?.truncated===true||v.result_info?.cursor)return fail("r2-list-incomplete");
  return v.result.map(x=>({key:x.key,bytes:x.size,etag:x.etag}));
 }};
}
async function run(){
 const env=process.env;
 let eventBytes;try{eventBytes=readFileSync(env.GITHUB_EVENT_PATH);}catch{return fail("github-event-read-unavailable");}
 const event=json(eventBytes,"github-event"),job=parseActivationRef({repository:env.GITHUB_REPOSITORY,actor:env.GITHUB_ACTOR,owner:env.GITHUB_REPOSITORY_OWNER,eventName:env.GITHUB_EVENT_NAME,event,sha:env.GITHUB_SHA,ref:env.GITHUB_REF});
 assertPinned(job);
 const drive=driveCredentialAvailability(env);
 console.log("Production Drive input availability: client secret "+(drive.clientSecretPresent?"present":"missing or invalid")+"; independent encryption key "+(drive.encryptionKeyValid?"valid":"missing or invalid")+".");
 const mode=process.argv[2],proofPath=".motornote-production.verified-receipt.json";
 if(mode!==undefined&&mode!=="--verify-only")return fail("activation-ref-rejected");
 let priorProof=null;if(mode==="--verify-only"){let data;try{data=readFileSync(proofPath);}catch{return fail("activation-proof-read-unavailable");}priorProof=json(data,"activation-proof");}
 const client=createR2ReadClient({account:env.CLOUDFLARE_ACCOUNT_ID,token:env.CLOUDFLARE_API_TOKEN});
 const result=await verifyActivationEvidence({job,...client,priorProof});assertPinned(job);
 if(mode!=="--verify-only"){
  if(!drive.clientSecretPresent||!drive.encryptionKeyValid)return fail("production-drive-credentials-required");
  writeFileSync(proofPath,JSON.stringify(result.proof),{mode:0o600,flag:"wx"});
  // Existing prepare-production-config validates audit/Drive credentials;
  // the private audit lives only in this child's environment.
  try{execFileSync(process.execPath,["scripts/prepare-production-config.mjs"],{env:{...env,MOTORNOTE_PRODUCTION_MIGRATION_AUDIT:JSON.stringify(result.audit)},stdio:"inherit"});}catch{return fail("production-configuration-prepare-failed");}
 }
 console.log("Private activation evidence verified against both current heads and required originals.");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 run().catch(e=>{console.error(sanitizedActivationFailure(e));process.exitCode=1;});
}
