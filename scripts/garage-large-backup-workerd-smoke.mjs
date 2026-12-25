// Disposable local workerd runtime + local R2 emulator. No cloud account,
// credentials, remote bindings, production or preview bucket is used.
import assert from "node:assert/strict";
import {mkdtemp,writeFile,copyFile,rm,readFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createHash} from "node:crypto";
const tmp=await mkdtemp(join(tmpdir(),"motornote-large-backup-workerd-"));
const owner="a".repeat(64),other="b".repeat(64);
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const socket=createServer();await new Promise(r=>socket.listen(0,"127.0.0.1",r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const origin="http://127.0.0.1:"+port;
let child,output="";
try{
 await copyFile(resolve("garage-large-backup.mjs"),join(tmp,"garage-large-backup.mjs"));
 await writeFile(join(tmp,"fixture.mjs"),'import {serveLargeBackup} from "./garage-large-backup.mjs"; export default {fetch(request,env){const u=new URL(request.url);if(u.pathname==="/ready")return new Response(typeof crypto.DigestStream==="function"?"ready":"missing");const owner=request.headers.get("x-fixture-owner");if(!["' +owner+ '","'+other+'"].includes(owner))return new Response(null,{status:403});return serveLargeBackup(request,env.TEST_BUCKET,owner,u.pathname.slice("/api/garage-backup/".length));}};');
 await writeFile(join(tmp,"wrangler.json"),JSON.stringify({name:"motornote-local-only-large-backup-fixture",main:"fixture.mjs",compatibility_date:"2026-11-01",workers_dev:false,preview_urls:false,r2_buckets:[{binding:"TEST_BUCKET",bucket_name:"local-only-large-backup-fixture"}]}));
 const env={...process.env,WRANGLER_SEND_METRICS:"false",CI:"true"};
 for(const key of Object.keys(env))if(/^(CLOUDFLARE_|CF_API_|WRANGLER_API_)/.test(key))delete env[key];
 child=spawn("npx",["--yes","wrangler@4","dev","--local","--config",join(tmp,"wrangler.json"),"--persist-to",join(tmp,"state"),"--ip","127.0.0.1","--port",String(port)],{env,detached:true,stdio:["ignore","pipe","pipe"]});
 const append=b=>{output=(output+b.toString()).slice(-16000);};child.stdout.on("data",append);child.stderr.on("data",append);
 let ready=false;
 for(let attempt=0;attempt<150;attempt++){
  if(child.exitCode!==null)break;
  try{const r=await fetch(origin+"/ready",{signal:AbortSignal.timeout(2000)});if(r.ok&&await r.text()==="ready"){ready=true;break;}}catch{}
  await new Promise(r=>setTimeout(r,1000));
 }
 assert.ok(ready,"Local workerd DigestStream runtime unavailable: "+output);
 const module={exports:{}};new Function("module",await readFile(resolve("public/garage-backup.js"),"utf8"))(module);const B=module.exports;
 const fetcher=(path,options={})=>fetch(origin+path,{...options,headers:{origin,"x-fixture-owner":owner,...options.headers}});
 const bytes=new Uint8Array(16*1024*1024+257);for(let i=0;i<bytes.length;i++)bytes[i]=i%251;
 const saved=await B.uploadChunkedSnapshot(bytes,{},()=>{},fetcher);
 assert.equal(saved.id,hash(bytes));assert.equal(saved.bytes,bytes.length);
 assert.equal((await B.uploadChunkedSnapshot(bytes,{},()=>{},fetcher)).id,saved.id);
 const list=await (await fetcher("/api/garage-backup/large-snapshots")).json();
 assert.equal(list.items.length,1);assert.equal(list.items[0].id,saved.id);
 assert.equal(hash(await B.downloadChunkedSnapshot(list.items[0],fetcher)),saved.id);
 const denied=await fetch(origin+"/api/garage-backup/large-snapshots/"+saved.id,{headers:{"x-fixture-owner":other}});
 assert.equal(denied.status,404);
 const invalid=await fetcher("/api/garage-backup/large-snapshots/chunks/"+hash(bytes),{method:"PUT",headers:{"content-type":"application/octet-stream"},body:new Uint8Array(4*1024*1024+1)});
 assert.equal(invalid.status,413);
 console.log("Local workerd native streaming SHA-256 + disposable R2 verified >16 MiB exact bytes, owner isolation, retry and chunk limit.");
}finally{
 if(child?.pid){try{process.kill(-child.pid,"SIGTERM");}catch{}await Promise.race([new Promise(r=>child.once("exit",r)),new Promise(r=>setTimeout(r,3000))]);try{process.kill(-child.pid,"SIGKILL");}catch{}}
 await rm(tmp,{recursive:true,force:true});
}
