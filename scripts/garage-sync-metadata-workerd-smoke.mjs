// Test native R2 conditional semantics using a disposable local workerd
// instance. No account credentials, remote bucket, or billable resource.
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
const tmp=await mkdtemp(join(tmpdir(),"motornote-sync-metadata-workerd-"));
const socket=createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const origin="http://127.0.0.1:"+port;
let child,output="";
try{
 await writeFile(join(tmp,"fixture.mjs"),`import {persistRevision} from ${JSON.stringify(fileURLToPath(new URL("../garage-sync-persistence.mjs",import.meta.url)))};
 export default {async fetch(request,env){
  const u=new URL(request.url),bucket=env.TEST_BUCKET;
  if(u.pathname==="/ready")return new Response("ready");
  if(u.pathname==="/large"&&request.method==="POST"){
   const owner="a".repeat(64),device="fixture",key="sync-revisions/v1/"+owner+"/head.json",applied=[],history=[];
   const bytes=new TextEncoder().encode("private synthetic document"),sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
   const documentKey="sync-attachments/v1/"+owner+"/"+sha;
   await bucket.put(documentKey,bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:sha});
   const meta=await bucket.head(documentKey);
   if(Array.from(new Uint8Array(meta.checksums.sha256),x=>x.toString(16).padStart(2,"0")).join("")!==sha)throw Error("Native checksum unavailable");
   for(let i=1;i<=61;i++){
    const id="receipt-"+i,batch={version:1,id,sequence:i,reason:"Fixture",reviewRequired:false,operations:[{kind:"create",collection:"logs",recordId:"l"+i,after:{id:"l"+i,notes:"x".repeat(22000)}}]};
    applied.push({revision:i,deviceId:device,id,baseRevision:i-1,batch});history.push({revision:i,deviceId:device,batchId:id,baseRevision:i-1});
   }
   const state={inventory:[],inventoryLedger:[],logs:applied.map(r=>r.batch.operations[0].after),vendorOrders:[{id:"large-order",legacyReceipt:"x".repeat(6500000)}],sourceDocuments:[{id:"doc",source:{sha256:sha,size:bytes.length,type:"text/plain",name:"fixture",syncFileRef:1}}]};
   const original={version:1,source:{snapshotId:"b".repeat(64)},current:{revision:61,state,tombstones:[],applied},history};
   const initialBytes=new TextEncoder().encode(JSON.stringify(original));await bucket.put(key,initialBytes,{onlyIf:{etagDoesNotMatch:"*"}});
   const batch={version:1,id:"next",sequence:62,reason:"Fixture next",reviewRequired:false,operations:[{kind:"create",collection:"logs",recordId:"l62",after:{id:"l62"}}]};
   const start=Date.now(),result=await persistRevision(bucket,owner,batch,{deviceId:device,baseRevision:61,compactUnchangedDocuments:true,returnReceiptPage:true,validateState:state=>state.inventory.length===0?[]:["fixture changed"]}),elapsedMs=Date.now()-start;
   const next=JSON.parse(await (await bucket.get(key)).text());
   return Response.json({status:result.status,revision:result.revision,bytes:initialBytes.length,elapsedMs,historyExact:JSON.stringify(next.history.slice(0,-1))===JSON.stringify(history),receiptsExact:JSON.stringify(next.current.applied.slice(0,-1))===JSON.stringify(applied),vendorExact:next.current.state.vendorOrders[0].legacyReceipt===state.vendorOrders[0].legacyReceipt,documentExact:JSON.stringify(next.current.state.sourceDocuments)===JSON.stringify(state.sourceDocuments),receiptExact:result.receiptPage.entries[0].id===batch.id});
  }
  if(u.pathname!=="/cas"||request.method!=="POST")return new Response(null,{status:404});
  const enc=new TextEncoder(),old=enc.encode("old fixture"),next=enc.encode("new fixture"),head="head",retained="recovery";
  const first=await bucket.put(head,old,{onlyIf:{etagDoesNotMatch:"*"},customMetadata:{syncRevision:"40"}});
  if(!first)return Response.json({error:"initial create failed"},{status:500});
  const initial=await bucket.get(head),oldEtag=initial.etag;
  const copy=await bucket.put(retained,await initial.arrayBuffer(),{onlyIf:{etagDoesNotMatch:"*"}});
  const duplicate=await bucket.put(retained,next,{onlyIf:{etagDoesNotMatch:"*"}});
  const wrong=await bucket.put(head,next,{onlyIf:{etagMatches:"not-the-predecessor-etag"},customMetadata:{syncRevision:"99"}});
  const stillOld=await bucket.get(head),oldMeta=await bucket.head(head);
  const success=await bucket.put(head,next,{onlyIf:{etagMatches:oldEtag},customMetadata:{syncRevision:"41"}});
  const stale=await bucket.put(head,old,{onlyIf:{etagMatches:oldEtag},customMetadata:{syncRevision:"40"}});
  const final=await bucket.get(head),rollback=await bucket.get(retained),finalMeta=await bucket.head(head);
  return Response.json({retained:!!copy,duplicateRefused:duplicate===null,wrongRefused:wrong===null,oldUnchanged:await stillOld.text()==="old fixture",cas:!!success,staleRefused:stale===null,headExact:await final.text()==="new fixture",rollbackExact:await rollback.text()==="old fixture",oldMetadata:oldMeta.customMetadata.syncRevision==="40",newMetadata:finalMeta.customMetadata.syncRevision==="41"&&finalMeta.etag===final.etag});
 }};`);
 await writeFile(join(tmp,"wrangler.json"),JSON.stringify({name:"motornote-local-only-metadata-fixture",main:"fixture.mjs",compatibility_date:"2026-11-01",workers_dev:false,preview_urls:false,r2_buckets:[{binding:"TEST_BUCKET",bucket_name:"local-only-metadata-fixture"}]}));
 const env={...process.env,WRANGLER_SEND_METRICS:"false",CI:"true"};for(const key of Object.keys(env))if(/^(CLOUDFLARE_|CF_API_|WRANGLER_API_)/.test(key))delete env[key];
 child=spawn("npx",["--yes","wrangler@4","dev","--local","--config",join(tmp,"wrangler.json"),"--persist-to",join(tmp,"state"),"--ip","127.0.0.1","--port",String(port)],{env,detached:true,stdio:["ignore","pipe","pipe"]});
 const append=b=>{output=(output+b.toString()).slice(-16000);};child.stdout.on("data",append);child.stderr.on("data",append);
 let ready=false;for(let attempt=0;attempt<150;attempt++){if(child.exitCode!==null)break;try{const r=await fetch(origin+"/ready",{signal:AbortSignal.timeout(2000)});if(r.ok&&await r.text()==="ready"){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,1000));}
 assert.ok(ready,"Local workerd unavailable: "+output);
 const r=await fetch(origin+"/cas",{method:"POST"}),result=await r.json();assert.equal(r.status,200);
 assert.deepEqual(result,{retained:true,duplicateRefused:true,wrongRefused:true,oldUnchanged:true,cas:true,staleRefused:true,headExact:true,rollbackExact:true,oldMetadata:true,newMetadata:true});
 const large=await fetch(origin+"/large",{method:"POST"});assert.equal(large.status,200);
 const report=await large.json();assert.equal(report.status,"committed");assert.equal(report.revision,62);assert.ok(report.bytes>9000000);for(const field of ["historyExact","receiptsExact","vendorExact","documentExact","receiptExact"])assert.equal(report[field],true,field);
 console.log("Native R2 synthetic 61-receipt commit",report);
 console.log("Local native R2 verified atomic custom metadata and body on CAS; wrong/stale ETags cannot change metadata.");
}finally{if(child?.pid){try{process.kill(-child.pid,"SIGTERM");}catch{}await Promise.race([new Promise(r=>child.once("exit",r)),new Promise(r=>setTimeout(r,3000))]);try{process.kill(-child.pid,"SIGKILL");}catch{}}await rm(tmp,{recursive:true,force:true});}
