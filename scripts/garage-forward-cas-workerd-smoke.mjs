// Test native R2 conditional semantics using a disposable local workerd
// instance. No account credentials, remote bucket, or billable resource.
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
const tmp=await mkdtemp(join(tmpdir(),"motornote-forward-cas-workerd-"));
const socket=createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const origin="http://127.0.0.1:"+port;
let child,output="";
try{
 await writeFile(join(tmp,"fixture.mjs"),`import {serveForwardOperator} from ${JSON.stringify(fileURLToPath(new URL("../scripts/garage-forward-operator-worker.mjs",import.meta.url)))};
 import {serveActivationVerifier} from ${JSON.stringify(fileURLToPath(new URL("../scripts/garage-activation-verifier-worker.mjs",import.meta.url)))};
 import {forwardOperatorAuthorizationDigest} from ${JSON.stringify(fileURLToPath(new URL("../garage-sync-forward-operator.mjs",import.meta.url)))};
 export default {async fetch(request,env){
  const u=new URL(request.url),bucket=env.TEST_BUCKET;
  if(u.pathname==="/ready")return new Response("ready");
  if(u.pathname==="/activation-verify"&&request.method==="POST"){
   const source=env.SOURCE,dest=env.DESTINATION,owner="c".repeat(64),nonce="abcdef0123456789",build="a".repeat(40),origin="https://motornote-activate-"+nonce+"-claude-manual.phillipstg.workers.dev",enc=new TextEncoder(),bytes=x=>enc.encode(JSON.stringify(x)),hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("");
   const put=async(bucket,key,b)=>{const sha256=await hash(b),r=await bucket.put(key,b,{sha256,onlyIf:{etagDoesNotMatch:"*"}});return {key,bytes:b.length,etag:r.etag,sha256};};
   const copy=async(key,b)=>{const s=await put(source,key,b),d=await put(dest,key,b);return {key,bytes:b.length,sha256:s.sha256,sourceEtag:s.etag,destinationEtag:d.etag,copy:"retain"};};
   const baseline=enc.encode("fixture baseline"),baseHash=await hash(baseline),baseKey="v1/"+owner+"/"+baseHash,payload=new Uint8Array(10*1024*1024);payload.fill(66);const fileKey="sync-attachments/v1/"+owner+"/"+await hash(payload);
   const immutable=[await copy(baseKey,baseline),await copy(fileKey,payload)],history=[{revision:1,deviceId:"fixture",batchId:"a",baseRevision:0},{revision:2,deviceId:"fixture",batchId:"b",baseRevision:1}],applied=history.map(x=>({revision:x.revision,deviceId:x.deviceId,id:x.batchId,baseRevision:x.baseRevision,batch:{id:x.batchId,operations:[{}]}}));
   const h={version:1,source:{snapshotId:baseHash},history,current:{revision:2,applied,tombstones:[],state:{logs:[]}}},old={...h,history:history.slice(0,1),current:{...h.current,revision:1,applied:applied.slice(0,1)}},headKey="sync-revisions/v1/"+owner+"/head.json",headBytes=bytes(h),oldBytes=bytes(old),oldHash=await hash(oldBytes);
   const sourceHead=await put(source,headKey,headBytes),destinationHead=await put(dest,headKey,headBytes),recovery=await put(dest,"migration-recovery/v1/"+owner+"/"+oldHash+".json",oldBytes),device=await put(source,"devices/v1/"+owner+"/fixture",bytes({}));
   const audit={status:"server-copy-verified",revision:2,receipts:2,tombstones:0,originalFiles:1,verifiedDestinationObjects:2,requiredDestinationObjects:2,destinationDeviceReviewRequired:true,sourceRetained:true,baseline:baseHash,sourceDevices:1,activeDevices:1,retainedPausedDevices:0,inactiveDevices:0,inactiveRegistrationsRetained:true,verifiedAllImmutableObjects:2,sourceHeadSha256:sourceHead.sha256,destinationHeadSha256:destinationHead.sha256,retainedPredecessorSha256:oldHash};
   const receipt={audit,actualVerification:{sourceHead,destinationHead,retainedOldHead:recovery,sourceRevision:2,destinationRevision:2,ancestorRevision:1,sourceInventoryAndRosterUnchanged:true,destinationRosterUnchanged:true,sourceRoster:[device],destinationRoster:[],destinationDeviceReviewRequired:true,allImmutableObjects:immutable,copyRun:1,operatorCleanupVerified:true,productionActivationAuthorized:false}};
   const receiptBytes=bytes(receipt),receiptHash=await hash(receiptBytes);await put(dest,"migration-activation/v1/receipts/"+receiptHash+".json",receiptBytes);
   const marker=bytes({version:1,confirmation:"ACTIVATE VERIFIED PRODUCTION SYNC",reviewedMainSha:build,nonce,receiptSha256:receiptHash,expectedHeadSha256:sourceHead.sha256,expectedRevision:2,expiresAt:Date.now()+3600000}),m=await put(dest,"migration-activation/v1/"+nonce+"/approval.json",marker),token="b".repeat(64);
   const verifierEnv={SOURCE:source,DESTINATION:dest,VERIFIER_NONCE:nonce,VERIFIER_BUILD_SHA:build,VERIFIER_ORIGIN:origin,VERIFIER_EXPIRES_AT:String(Date.now()+3600000),VERIFIER_REVISION:"2",VERIFIER_APPROVAL_SHA256:m.sha256,VERIFIER_RECEIPT_SHA256:receiptHash,VERIFIER_HEAD_SHA256:sourceHead.sha256,VERIFIER_TOKEN_SHA256:await hash(enc.encode(token)),VERIFIER_ATTESTATION_KEY:"e".repeat(64)};
   const invoke=async(step,payload={})=>{const r=await serveActivationVerifier(new Request(origin+"/verify",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({reviewedSha:build,nonce,step,...payload})}),verifierEnv,{authenticate:async()=>true});if(!r.ok)throw Error("native verifier blocked "+(await r.json()).stage);return r.json();};
   const ready=await invoke("status"),proofs=[];for(let i=0;i<ready.checks;i++){const p=await invoke("check",{index:i});proofs.push({index:i,prefix:p.prefix,signature:p.signature});}
   const done=await invoke("finish",{proofs});return Response.json({verified:done.status==="activation-evidence-verified",checks:ready.checks,revision:done.revision,headStillExact:(await dest.head(headKey)).etag===destinationHead.etag,sourceStillExact:(await source.head(headKey)).etag===sourceHead.etag});
  }
  if(u.pathname==="/bounded"&&request.method==="POST"){
   const source=env.SOURCE,destination=env.DESTINATION,owner="a".repeat(64),head="sync-revisions/v1/"+owner+"/head.json",enc=new TextEncoder(),hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
   const old=enc.encode("old fixture"),next=enc.encode("new fixture"),baseline=enc.encode("baseline"),payload=new Uint8Array(10*1024*1024);payload.fill(65);
   const baselineSha=await hash(baseline),payloadSha=await hash(payload),baseKey="v1/"+owner+"/"+baselineSha,fileKey="sync-attachments/v1/"+owner+"/"+payloadSha,deviceChecks=[{id:"fixture",origin:"https://motornote-preview.phillipstg.workers.dev",revision:96,pending:0,conflicts:0,paused:true}],freshBackupReceipt={ownerAttested:true,sha256:"b".repeat(64)};
   const row=async(bucket,key,bytes)=>{const sha256=await hash(bytes),o=await bucket.put(key,bytes,{sha256,onlyIf:{etagDoesNotMatch:"*"}});return {key,bytes:bytes.length,sha256,etag:o.etag};};
   const sourceHead=await row(source,head,next),destinationHead=await row(destination,head,old),b=await row(source,baseKey,baseline),d=await row(destination,baseKey,baseline),f=await row(source,fileKey,payload);
   await source.put("devices/v1/"+owner+"/fixture",enc.encode("{}"));
   const plan={status:"forward-ancestry-verified-no-copy",productionActivationAuthorized:false,sourceRevision:96,destinationRevision:19,baseline:baselineSha,sourceHead,destinationHead,retainOldHeadAt:"migration-recovery/v1/"+owner+"/"+destinationHead.sha256+".json",immutable:[{...b,copy:"retain",destinationEtag:d.etag},{...f,copy:"create-only",destinationEtag:null}]};
   const input={source,destination,owner,plan,deviceChecks,freshBackupReceipt},approval={confirmation:"PUBLISH VERIFIED FORWARD HEAD",sourceRevision:96,destinationRevision:19,authorizationSha256:await forwardOperatorAuthorizationDigest(input)};
   const nonce="abcdef0123456789",build="c".repeat(40),operatorOrigin="https://motornote-forward-"+nonce+"-claude-manual.phillipstg.workers.dev",token="d".repeat(64),privatePlan=JSON.stringify({owner,plan,deviceChecks,freshBackupReceipt,approval});
   const sealedEnv={SOURCE:source,DESTINATION:destination,OPERATOR_ORIGIN:operatorOrigin,OPERATOR_BUILD_SHA:build,OPERATOR_NONCE:nonce,OPERATOR_EXPIRES_AT:String(Date.now()+600000),FORWARD_PLAN_PART_COUNT:"1",FORWARD_PLAN_PART_0:privatePlan,FORWARD_APPROVAL_SHA256:approval.authorizationSha256,FORWARD_OPERATOR_TOKEN_SHA256:await hash(enc.encode(token))};
   const run=async(step,index)=>{const request=new Request(operatorOrigin+"/sealed-step",{method:"POST",headers:{Origin:operatorOrigin,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({reviewedSha:build,nonce,step,...(index===undefined?{}:{index})})});return (await serveForwardOperator(request,sealedEnv,{authenticate:async()=>true})).json();};
   const ready=await run("status");if(ready.status!=="operator-ready"||ready.copyIndices[0]!==1)throw Error("sealed preflight failed");
   const retained=await run("retain"),missing=await run("publish"),copied=await run("copy",1),published=await run("publish");
   return Response.json({retained:retained.status,missing:missing.code,copied:copied.status,published:published.status,headExact:await (await destination.get(head)).text()==="new fixture",rollbackExact:await (await destination.get(plan.retainOldHeadAt)).text()==="old fixture",fileHash:Array.from(new Uint8Array((await destination.head(fileKey)).checksums.sha256),x=>x.toString(16).padStart(2,"0")).join("")===payloadSha,sourceStillExact:await (await source.get(head)).text()==="new fixture"});
  }
  if(u.pathname!=="/cas"||request.method!=="POST")return new Response(null,{status:404});
  const enc=new TextEncoder(),old=enc.encode("old fixture"),next=enc.encode("new fixture"),head="head",retained="recovery";
  const first=await bucket.put(head,old,{onlyIf:{etagDoesNotMatch:"*"}});
  if(!first)return Response.json({error:"initial create failed"},{status:500});
  const initial=await bucket.get(head),oldEtag=initial.etag;
  const copy=await bucket.put(retained,await initial.arrayBuffer(),{onlyIf:{etagDoesNotMatch:"*"}});
  const duplicate=await bucket.put(retained,next,{onlyIf:{etagDoesNotMatch:"*"}});
  const wrong=await bucket.put(head,next,{onlyIf:{etagMatches:"not-the-predecessor-etag"}});
  const stillOld=await bucket.get(head);
  const success=await bucket.put(head,next,{onlyIf:{etagMatches:oldEtag}});
  const stale=await bucket.put(head,old,{onlyIf:{etagMatches:oldEtag}});
  const final=await bucket.get(head),rollback=await bucket.get(retained);
  return Response.json({retained:!!copy,duplicateRefused:duplicate===null,wrongRefused:wrong===null,oldUnchanged:await stillOld.text()==="old fixture",cas:!!success,staleRefused:stale===null,headExact:await final.text()==="new fixture",rollbackExact:await rollback.text()==="old fixture"});
 }};`);
 await writeFile(join(tmp,"wrangler.json"),JSON.stringify({name:"motornote-local-only-cas-fixture",main:"fixture.mjs",compatibility_date:"2026-11-01",workers_dev:false,preview_urls:false,r2_buckets:[{binding:"TEST_BUCKET",bucket_name:"local-only-cas-fixture"},{binding:"SOURCE",bucket_name:"local-only-source-fixture"},{binding:"DESTINATION",bucket_name:"local-only-dest-fixture"}]}));
 const env={...process.env,WRANGLER_SEND_METRICS:"false",CI:"true"};for(const key of Object.keys(env))if(/^(CLOUDFLARE_|CF_API_|WRANGLER_API_)/.test(key))delete env[key];
 child=spawn("npx",["--yes","wrangler@4","dev","--local","--config",join(tmp,"wrangler.json"),"--persist-to",join(tmp,"state"),"--ip","127.0.0.1","--port",String(port)],{env,detached:true,stdio:["ignore","pipe","pipe"]});
 const append=b=>{output=(output+b.toString()).slice(-16000);};child.stdout.on("data",append);child.stderr.on("data",append);
 let ready=false;for(let attempt=0;attempt<150;attempt++){if(child.exitCode!==null)break;try{const r=await fetch(origin+"/ready",{signal:AbortSignal.timeout(2000)});if(r.ok&&await r.text()==="ready"){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,1000));}
 assert.ok(ready,"Local workerd unavailable: "+output);
 const r=await fetch(origin+"/cas",{method:"POST"}),result=await r.json();assert.equal(r.status,200);
 assert.deepEqual(result,{retained:true,duplicateRefused:true,wrongRefused:true,oldUnchanged:true,cas:true,staleRefused:true,headExact:true,rollbackExact:true});
 const bounded=await fetch(origin+"/bounded",{method:"POST"}),r2=await bounded.json();assert.equal(bounded.status,200);
 assert.deepEqual(r2,{retained:"rollback-retained",missing:"copy-incomplete",copied:"immutable-verified",published:"head-published-review-required",headExact:true,rollbackExact:true,fileHash:true,sourceStillExact:true});
 const readOnly=await fetch(origin+"/activation-verify",{method:"POST"});assert.equal(readOnly.status,200);assert.deepEqual(await readOnly.json(),{verified:true,checks:7,revision:2,headStillExact:true,sourceStillExact:true});
 console.log("Local native read-only activation verifier rehashed 10MiB original, verified signed checks and preserved both heads.");
 console.log("Local native R2 CAS streamed 10 MiB content-addressed object, retained predecessor and published exact head last.");
 console.log("Local native R2 CAS verified wrong/stale ETag rejection, predecessor retention and immutable create-only.");
}finally{if(child?.pid){try{process.kill(-child.pid,"SIGTERM");}catch{}await Promise.race([new Promise(r=>child.once("exit",r)),new Promise(r=>setTimeout(r,3000))]);try{process.kill(-child.pid,"SIGKILL");}catch{}}await rm(tmp,{recursive:true,force:true});}
