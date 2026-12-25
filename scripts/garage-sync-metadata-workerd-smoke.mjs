// Test native R2 conditional semantics using a disposable local workerd
// instance. No account credentials, remote bucket, or billable resource.
import assert from "node:assert/strict";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
const tmp=await mkdtemp(join(tmpdir(),"motornote-sync-metadata-workerd-"));
const socket=createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const origin="http://127.0.0.1:"+port;
let child,output="";
try{
 await writeFile(join(tmp,"fixture.mjs"),`export default {async fetch(request,env){
  const u=new URL(request.url),bucket=env.TEST_BUCKET;
  if(u.pathname==="/ready")return new Response("ready");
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
 console.log("Local native R2 verified atomic custom metadata and body on CAS; wrong/stale ETags cannot change metadata.");
}finally{if(child?.pid){try{process.kill(-child.pid,"SIGTERM");}catch{}await Promise.race([new Promise(r=>child.once("exit",r)),new Promise(r=>setTimeout(r,3000))]);try{process.kill(-child.pid,"SIGKILL");}catch{}}await rm(tmp,{recursive:true,force:true});}
