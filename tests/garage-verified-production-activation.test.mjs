import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {serveActivationVerifier} from "../scripts/garage-activation-verifier-worker.mjs";
import {verifyReady,verifyFinished} from "../scripts/activation-protected-verifier-client.mjs";
import {parseActivationRef,verifyActivationEvidence,createR2ReadClient,driveCredentialAvailability,sanitizedActivationFailure} from "../scripts/prepare-verified-production-activation.mjs";
const owner="c".repeat(64),repo="5cxxpb2yrr-ui/claude-manual",actor="5cxxpb2yrr-ui",commit="a".repeat(40),nonce="b".repeat(16),ref="production-activate/"+commit+"/"+nonce,now=Date.parse("2026-12-25T00:00:00Z"),enc=new TextEncoder(),sha=b=>createHash("sha256").update(b).digest("hex"),bytes=x=>enc.encode(JSON.stringify(x)),SOURCE="motornote-backups-preview",DEST="motornote-backups";
const event={repository:repo,actor,owner:actor,eventName:"create",event:{ref_type:"branch",ref,repository:{full_name:repo}},sha:commit,ref:"refs/heads/"+ref};
const job=parseActivationRef(event);
function fixture(){
 const objects={[SOURCE]:new Map(),[DEST]:new Map()};let sequence=0;
 const put=(bucket,key,b,etag)=>{const row={key,bytes:b.length,etag:etag||"etag-"+(++sequence),data:b};objects[bucket].set(key,row);return row;};
 const copy=(key,b)=>{const s=put(SOURCE,key,b),d=put(DEST,key,b);return {key,bytes:b.length,sha256:sha(b),sourceEtag:s.etag,destinationEtag:d.etag,copy:"retain"};};
 const baseline=bytes({schemaVersion:9}),baselineHash=sha(baseline),backupKey="v1/"+owner+"/"+baselineHash;
 const original=enc.encode("synthetic document"),originalKey="sync-attachments/v1/"+owner+"/"+sha(original),other=enc.encode("synthetic older backup"),otherKey="v1/"+owner+"/"+sha(other);
 const manifest=[copy(backupKey,baseline),copy(originalKey,original),copy(otherKey,other)];
 const history=[{revision:1,deviceId:"device",batchId:"b1",baseRevision:0},{revision:2,deviceId:"device",batchId:"b2",baseRevision:1}];
 const applied=history.map(h=>({revision:h.revision,deviceId:h.deviceId,id:h.batchId,baseRevision:h.baseRevision,batch:{id:h.batchId,operations:[{kind:"create",collection:"logs",recordId:"fixture"}]}}));
 const h={version:1,source:{snapshotId:baselineHash},history,current:{revision:2,applied,tombstones:[],state:{logs:[]}}},old={...h,history:history.slice(0,1),current:{...h.current,revision:1,applied:applied.slice(0,1)}};
 const headKey="sync-revisions/v1/"+owner+"/head.json",headBytes=bytes(h),headHash=sha(headBytes),sourceHead=put(SOURCE,headKey,headBytes),destinationHead=put(DEST,headKey,headBytes);
 const oldBytes=bytes(old),oldHash=sha(oldBytes),oldKey="migration-recovery/v1/"+owner+"/"+oldHash+".json",retained=put(DEST,oldKey,oldBytes);
 const roster=put(SOURCE,"devices/v1/"+owner+"/fixture",bytes({name:"fixture"}));
 const view=r=>({key:r.key,bytes:r.bytes,etag:r.etag});
 const audit={status:"server-copy-verified",revision:2,receipts:2,tombstones:0,originalFiles:1,verifiedDestinationObjects:2,requiredDestinationObjects:2,destinationDeviceReviewRequired:true,sourceRetained:true,baseline:baselineHash,sourceDevices:1,activeDevices:1,retainedPausedDevices:0,inactiveDevices:0,inactiveRegistrationsRetained:true,verifiedAllImmutableObjects:3,sourceHeadSha256:headHash,destinationHeadSha256:headHash,retainedPredecessorSha256:oldHash};
 const receipt={audit,actualVerification:{sourceHead:{...view(sourceHead),sha256:headHash},destinationHead:{...view(destinationHead),sha256:headHash},retainedOldHead:{...view(retained),sha256:oldHash},sourceRevision:2,destinationRevision:2,ancestorRevision:1,sourceInventoryAndRosterUnchanged:true,destinationRosterUnchanged:true,sourceRoster:[view(roster)],destinationRoster:[],destinationDeviceReviewRequired:true,allImmutableObjects:manifest,copyRun:1,operatorCleanupVerified:true,productionActivationAuthorized:false}};
 const markerKey="migration-activation/v1/"+nonce+"/approval.json";
 function authorize(r=receipt,changes={}){
  const raw=bytes(r),receiptHash=sha(raw),receiptKey="migration-activation/v1/receipts/"+receiptHash+".json";put(DEST,receiptKey,raw);
  const marker={version:1,confirmation:"ACTIVATE VERIFIED PRODUCTION SYNC",reviewedMainSha:commit,nonce,receiptSha256:receiptHash,expectedHeadSha256:headHash,expectedRevision:2,expiresAt:now+3600000,...changes};put(DEST,markerKey,bytes(marker));return {receiptKey,marker};
 }
 const initial=authorize();
 const read=async(bucket,key,max)=>{const r=objects[bucket]?.get(key);if(!r||r.bytes>max)throw Error("r2-object-read-unavailable");return r.data;};
 const list=async(bucket,prefix)=>[...objects[bucket].values()].filter(x=>x.key.startsWith(prefix)).map(view);
 const verify=(changes={})=>verifyActivationEvidence({job,read,list,now,...changes});
 return {objects,put,receipt,authorize,read,list,verify,markerKey,receiptKey:initial.receiptKey,headKey,oldKey,originalKey,otherKey};
}
test("only owner exact full-SHA production activation ref is eligible; ordinary create and push fail",()=>{
 assert.equal(job.sha,commit);assert.equal(job.nonce,nonce);
 for(const change of [{actor:"other"},{repository:"other/repo"},{eventName:"push"},{eventName:"workflow_dispatch"},{sha:"f".repeat(40)},{ref:"refs/heads/main"},{event:{...event.event,ref_type:"tag"}},{event:{...event.event,ref:"preview-release/"+commit}},{event:{...event.event,ref:"forward-copy/"+commit+"/"+nonce}},{event:{...event.event,ref:"production-activate/"+commit+"/../main"}}])assert.throws(()=>parseActivationRef({...event,...change}),/activation-ref-rejected/);
});
test("private approval and content-addressed receipt revalidate actual head, baseline/originals and recovery",async()=>{
 const f=fixture(),r=await f.verify();assert.equal(r.audit.status,"server-copy-verified");assert.equal(r.audit.revision,2);
 assert.deepEqual((await f.verify({priorProof:r.proof})).proof,r.proof);
});
test("missing, expired, invalid owner approval and changed receipt fail closed",async()=>{
 let f=fixture();f.objects[DEST].delete(f.markerKey);await assert.rejects(f.verify(),/r2-object-read-unavailable/);
 for(const changes of [{expiresAt:now-1},{reviewedMainSha:"f".repeat(40)},{nonce:"f".repeat(16)},{confirmation:"COPY ONLY"},{expectedRevision:99}]){
  f=fixture();f.authorize(f.receipt,changes);await assert.rejects(f.verify());
 }
 f=fixture();f.objects[DEST].get(f.receiptKey).data=bytes({bad:true});await assert.rejects(f.verify(),/activation-receipt-checksum/);
});
test("modified head, original, old recovery, historical backup metadata or device roster blocks",async()=>{
 for(const [bucket,keyName,reason] of [[DEST,"headKey","head-checksum"],[SOURCE,"originalKey","required-original-checksum"],[DEST,"oldKey","recovery-checksum"]]){
  const f=fixture(),item=f.objects[bucket].get(f[keyName]);item.data=new Uint8Array(item.bytes);await assert.rejects(f.verify(),new RegExp(reason));
 }
 let f=fixture();f.objects[DEST].get(f.otherKey).etag="moved";await assert.rejects(f.verify(),/immutable-metadata-moved/);
 f=fixture();f.put(SOURCE,"devices/v1/"+owner+"/new-device",bytes({}));await assert.rejects(f.verify(),/device-roster-moved/);
 f=fixture();f.objects[DEST].delete(f.originalKey);await assert.rejects(f.verify(),/immutable-metadata-moved/);
});
test("altered receipt, approval change after dry-run, and approval movement during validation are blocked",async()=>{
 let f=fixture();f.authorize({...f.receipt,audit:{...f.receipt.audit,sourceRetained:false}});await assert.rejects(f.verify(),/activation-receipt-unverified/);
 f=fixture();f.authorize({...f.receipt,actualVerification:{...f.receipt.actualVerification,productionActivationAuthorized:true}});await assert.rejects(f.verify(),/activation-receipt-unverified/);
 f=fixture();const first=await f.verify();f.authorize(f.receipt,{expiresAt:now+7200000});await assert.rejects(f.verify({priorProof:first.proof}),/activation-approval-moved/);
 f=fixture();let calls=0;const moving=async(bucket,key,max)=>{if(key===f.markerKey&&++calls===2)f.authorize(f.receipt,{expiresAt:now+7200000});return f.read(bucket,key,max);};await assert.rejects(f.verify({read:moving}),/activation-approval-moved/);
});
test("Cloudflare read token denial and oversized/missing bytes fail closed without logging response",async()=>{
 const denied=createR2ReadClient({account:"e".repeat(32),token:"dummy",fetcher:async()=>new Response("secret response",{status:403})});
 await assert.rejects(denied.read(DEST,"private",100),/r2-read-authorization-unavailable/);
 const large=createR2ReadClient({account:"e".repeat(32),token:"dummy",fetcher:async()=>new Response("123456")});
 await assert.rejects(large.read(DEST,"private",5),/r2-object-size-unverified/);
 const good=createR2ReadClient({account:"e".repeat(32),token:"dummy",fetcher:async()=>new Response("1234")});
 assert.equal(new TextDecoder().decode(await good.read(DEST,"private",5)),"1234");
});

test("Cloudflare R2 object path retains literal slash delimiters and escapes each key segment",async()=>{
 const requested=[];
 const client=createR2ReadClient({account:"e".repeat(32),token:"dummy",fetcher:async url=>{requested.push(url);return new Response("ok");}});
 await client.read(DEST,"migration-activation/v1/receipts/"+"f".repeat(64)+".json",5);
 await client.read(DEST,"nested/path with spaces/a+b#?%/ø.json",5);
 const base="https://api.cloudflare.com/client/v4/accounts/"+"e".repeat(32)+"/r2/buckets/"+DEST+"/objects/";
 assert.equal(requested[0],base+"migration-activation/v1/receipts/"+"f".repeat(64)+".json");
 assert.equal(requested[1],base+"nested/path%20with%20spaces/a%2Bb%23%3F%25/%C3%B8.json");
 assert.ok(requested.every(url=>!url.includes("%2F")));
});

test("diagnostic stages redact native exceptions and identify invalid private JSON without emitting contents",async()=>{
 const f=fixture(),nativeSecret="never-print-a-private-object-name-or-token";
 await assert.rejects(f.verify({read:async()=>{throw new Error(nativeSecret);}}),e=>e.message==="activation-marker-read:unavailable"&&!e.message.includes(nativeSecret));
 await assert.rejects(f.verify({read:async()=>{throw new Error("r2-read-authorization-unavailable");}}),e=>e.message==="activation-marker-read:r2-read-authorization-unavailable");
 const invalid=fixture();invalid.objects[DEST].get(invalid.markerKey).data=enc.encode("private malformed response");
 await assert.rejects(invalid.verify(),e=>e.message==="activation-marker-json-invalid");
 const later=fixture();await assert.rejects(later.verify({read:async(bucket,key,max)=>{if(key===later.headKey&&bucket===SOURCE)throw new Error(nativeSecret);return later.read(bucket,key,max);}}),e=>e.message==="source-head-read:unavailable");
});
test("R2 transport uses identity encoding, sanitized timeout/network/parse diagnostics and rejects malformed tokens",async()=>{
 const config={account:"e".repeat(32),token:"dummy"};
 assert.throws(()=>createR2ReadClient({...config,token:"dummy\n"}),/r2-token-format-invalid/);
 const nativeSecret="private URL with authorization";
 for(const [name,expected] of [["TypeError","r2-network-unavailable"],["TimeoutError","r2-network-timeout"]]){
  const c=createR2ReadClient({...config,fetcher:async()=>{const e=new Error(nativeSecret);e.name=name;throw e;}});
  await assert.rejects(c.read(DEST,"private",10),e=>e.message===expected&&!e.message.includes(nativeSecret));
 }
 let requestHeaders;
 const badList=createR2ReadClient({...config,fetcher:async(url,options)=>{requestHeaders=options.headers;return new Response("not-json", {status:200});}});
 await assert.rejects(badList.list(DEST,"private"),/r2-list-json-invalid/);
 assert.equal(requestHeaders["Accept-Encoding"],"identity");
});
test("Drive diagnostics report boolean readiness only without relaxing existing credential gate",()=>{
 assert.deepEqual(driveCredentialAvailability({}),{clientSecretPresent:false,encryptionKeyValid:false});
 assert.deepEqual(driveCredentialAvailability({GOOGLE_DRIVE_CLIENT_SECRET:"x".repeat(16),GOOGLE_DRIVE_ENCRYPTION_KEY:"a".repeat(64)}),{clientSecretPresent:true,encryptionKeyValid:true});
 assert.deepEqual(driveCredentialAvailability({GOOGLE_DRIVE_CLIENT_SECRET:"short",GOOGLE_DRIVE_ENCRYPTION_KEY:"bad"}),{clientSecretPresent:false,encryptionKeyValid:false});
});

test("diagnostic output preserves exact R2 stage codes including digits and redacts any unapproved exception",async()=>{
 const f=fixture();
 for(const code of ["r2-read-authorization-unavailable","r2-network-unavailable","r2-network-timeout","r2-object-size-unverified"]){
  try{await f.verify({read:async()=>{throw new Error(code);}});assert.fail("Expected read failure");}
  catch(e){assert.equal(sanitizedActivationFailure(e),"activation-marker-read:"+code);}
  assert.equal(sanitizedActivationFailure(new Error(code)),code);
 }
 assert.equal(sanitizedActivationFailure(new Error("source-original-list:r2-list-json-invalid")),"source-original-list:r2-list-json-invalid");
 assert.equal(sanitizedActivationFailure(new Error("production-drive-credentials-required")),"production-drive-credentials-required");
 const generic="Private activation evidence unavailable; production not activated.";
 for(const raw of ["private-token-value","activation-marker-read:private-token-value","arbitrary-stage:r2-network-unavailable","r2-network-unavailable:secret","activation-marker-read:r2-network-unavailable:secret","secret 123 https://example.invalid/credential","r2-network-unavailable\nprivate-secret"])assert.equal(sanitizedActivationFailure(new Error(raw)),generic);
 assert.equal(sanitizedActivationFailure(null),generic);
});

test("bounded protected verifier checks every exact object and rejects forged or missing attestations",async()=>{
 const f=fixture(),a=f.authorize(f.receipt,{expiresAt:Date.now()+3600000}),token="f".repeat(64),origin="https://motornote-activate-"+nonce+"-claude-manual.phillipstg.workers.dev";
 const bucket=name=>({get:async key=>{const r=f.objects[name].get(key);return r?{etag:r.etag,size:r.bytes,arrayBuffer:async()=>r.data.buffer.slice(r.data.byteOffset,r.data.byteOffset+r.data.byteLength)}:null;},list:async({prefix})=>({truncated:false,objects:[...f.objects[name].values()].filter(x=>x.key.startsWith(prefix)).map(x=>({key:x.key,size:x.bytes,etag:x.etag}))})});
 const env={VERIFIER_NONCE:nonce,VERIFIER_BUILD_SHA:commit,VERIFIER_ORIGIN:origin,VERIFIER_EXPIRES_AT:String(Date.now()+3600000),VERIFIER_REVISION:"2",VERIFIER_APPROVAL_SHA256:sha(f.objects[DEST].get(f.markerKey).data),VERIFIER_RECEIPT_SHA256:a.marker.receiptSha256,VERIFIER_HEAD_SHA256:a.marker.expectedHeadSha256,VERIFIER_TOKEN_SHA256:sha(enc.encode(token)),VERIFIER_ATTESTATION_KEY:"e".repeat(64),SOURCE:bucket(SOURCE),DESTINATION:bucket(DEST)};
 const invoke=async(step,payload={},options={})=>{const req=new Request(origin+"/verify",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+(options.token||token),"Content-Type":"application/json"},body:JSON.stringify({reviewedSha:commit,nonce,step,...payload})});return serveActivationVerifier(req,{...env,...options.env},{authenticate:async()=>options.access!==false});};
 assert.equal((await invoke("status",{},{access:false})).status,403);
 assert.equal((await invoke("status",{},{token:"a".repeat(64)})).status,403);
 assert.equal((await invoke("status",{},{env:{VERIFIER_EXPIRES_AT:String(Date.now()-1)}})).status,503);
 assert.equal((await invoke("status",{key:f.headKey})).status,400);
 const readyResponse=await invoke("status"),ready=await readyResponse.json(),id=verifyReady(ready,job,2);
 assert.equal(readyResponse.status,200);assert.equal(ready.checks,7);
 const proofs=[];for(let i=0;i<ready.checks;i++){const r=await invoke("check",{index:i});assert.equal(r.status,200);const v=await r.json();proofs.push({index:i,prefix:v.prefix,signature:v.signature});}
 assert.equal((await invoke("finish",{proofs:proofs.slice(0,-1)})).status,409);
 assert.equal((await invoke("finish",{proofs:[...proofs.slice(0,-1),{...proofs.at(-1),signature:"f".repeat(64)}]})).status,409);
 const result=await invoke("finish",{proofs}),response=await result.json();assert.equal(result.status,200);assert.deepEqual(verifyFinished(response,id,null).audit,f.receipt.audit);
 assert.throws(()=>verifyFinished({...response,headSha256:"a".repeat(64)},id,null),/response-unverified/);
 f.objects[SOURCE].get(f.headKey).etag="moved";
 assert.equal((await invoke("finish",{proofs})).status,409);
});
