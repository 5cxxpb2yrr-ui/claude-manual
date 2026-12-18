import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {serveGarageBackup} from "../garage-backup-gateway.mjs";
import {createAttachmentTransport} from "../public/garage-sync-attachments.mjs";
const owner="a".repeat(64),other="b".repeat(64),device="12345678-1234-4234-8234-123456789abc";
const origin="https://motornote-preview.phillipstg.workers.dev";
const bytes=new Uint8Array([0,1,2,127,255]),id=createHash("sha256").update(bytes).digest("hex"),path="/api/garage-backup/sync/attachments/"+id;
function harness(){
 const objects=new Map([["devices/v1/"+owner+"/"+device,{}],["devices/v1/"+other+"/"+device,{}]]);let writes=0;
 const bucket={async get(key){return objects.get(key)||null;},async put(key,body,opts){assert.equal(opts.onlyIf.etagDoesNotMatch,"*");assert.equal(opts.sha256,createHash("sha256").update(body).digest("hex"));if(objects.has(key))return null;writes++;const copy=body.slice();objects.set(key,{size:copy.byteLength,arrayBuffer:async()=>copy.buffer.slice(0)});return {};}};
 const env={GARAGE_BACKUPS:bucket,GARAGE_SYNC_STAGING:"enabled",GARAGE_SYNC_REVISIONS:"enabled",GARAGE_SYNC_ATTACHMENTS:"enabled"};
 const call=(request,user=owner)=>serveGarageBackup(request,env,{identify:async()=>user});
 const fetcher=(path,opts={})=>call(new Request(origin+path,{...opts,headers:{origin,...opts.headers}}));
 return {call,env,objects,writes:()=>writes,fetcher};
}
const post=(body=bytes,headers={})=>new Request(origin+path,{method:"POST",body,headers:{origin,"x-backup-device-id":device,"content-type":"application/octet-stream","x-sync-sha256":id,...headers}});
const get=()=>new Request(origin+path,{headers:{"x-backup-device-id":device}});
test("binary sync is gated, private, immutable, and independently verified",async()=>{
 const h=harness();delete h.env.GARAGE_SYNC_ATTACHMENTS;assert.equal((await h.call(post())).status,503);
 h.env.GARAGE_SYNC_ATTACHMENTS="enabled";assert.equal((await h.call(post(),null)).status,403);
 assert.equal((await h.call(post(bytes,{origin:"https://other.test"}))).status,403);
 assert.equal((await h.call(post(new Uint8Array([4])))).status,400);
 assert.equal(h.writes(),0);
 const first=await h.call(post());assert.equal(first.status,201);assert.deepEqual(await first.json(),{sha256:id,bytes:5,verified:true});
 assert.equal((await h.call(post())).status,200);assert.equal(h.writes(),1);
 assert.equal((await h.call(get(),other)).status,404);
 const downloaded=await h.call(get());assert.equal(downloaded.status,200);assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()),bytes);
 assert.equal(downloaded.headers.get("cache-control"),"private, no-store");
 h.objects.set("sync-attachments/v1/"+owner+"/"+id,{size:5,arrayBuffer:async()=>new Uint8Array(5).buffer});
 assert.equal((await h.call(get())).status,502);assert.equal((await h.call(post())).status,502);
});
test("client rejects incorrect receipt and corrupt or oversized download before handing bytes to storage",async()=>{
 const h=harness(),transport=createAttachmentTransport({deviceId:device,fetcher:h.fetcher});
 const descriptor=await transport.upload(new Blob([bytes],{type:"application/pdf"}));assert.deepEqual(descriptor,{sha256:id,size:5});
 assert.deepEqual(new Uint8Array(await transport.download(descriptor)),bytes);
 const fake=createAttachmentTransport({deviceId:device,fetcher:async()=>new Response(new Uint8Array(5),{headers:{"content-type":"application/octet-stream","x-sync-sha256":id}})});
 await assert.rejects(fake.download(descriptor),/checksum/);
 const large=createAttachmentTransport({deviceId:device,fetcher:async()=>new Response(new Uint8Array(6),{headers:{"content-type":"application/octet-stream","x-sync-sha256":id}})});
 await assert.rejects(large.download(descriptor),/size mismatch/);
 const badReceipt=createAttachmentTransport({deviceId:device,fetcher:async()=>Response.json({sha256:id,bytes:4,verified:true})});
 await assert.rejects(badReceipt.upload(new Blob([bytes])),/receipt mismatch/);
});
