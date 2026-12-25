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
 import {forwardOperatorAuthorizationDigest} from ${JSON.stringify(fileURLToPath(new URL("../garage-sync-forward-operator.mjs",import.meta.url)))};
 export default {async fetch(request,env){
  const u=new URL(request.url),bucket=env.TEST_BUCKET;
  if(u.pathname==="/ready")return new Response("ready");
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
 console.log("Local native R2 CAS streamed 10 MiB content-addressed object, retained predecessor and published exact head last.");
 console.log("Local native R2 CAS verified wrong/stale ETag rejection, predecessor retention and immutable create-only.");
}finally{if(child?.pid){try{process.kill(-child.pid,"SIGTERM");}catch{}await Promise.race([new Promise(r=>child.once("exit",r)),new Promise(r=>setTimeout(r,3000))]);try{process.kill(-child.pid,"SIGKILL");}catch{}}await rm(tmp,{recursive:true,force:true});}
