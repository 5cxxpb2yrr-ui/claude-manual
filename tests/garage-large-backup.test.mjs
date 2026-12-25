import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {serveLargeBackup,getLargeBackupManifest,readLargeBackupChunk,LARGE_BACKUP_CHUNK_BYTES} from "../garage-large-backup.mjs";
import {mirrorDriveSnapshotChunks} from "../garage-drive-backup.mjs";
import "../public/garage-reminders.js";
const m={exports:{}};new Function("module",readFileSync(new URL("../public/garage-backup.js",import.meta.url),"utf8"))(m);const B=m.exports;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex"),owner="a".repeat(64),other="b".repeat(64),origin="https://motornote-preview.phillipstg.workers.dev";
const makeHasher=()=>{const h=createHash("sha256");return {update:async bytes=>{h.update(bytes);},finish:async()=>h.digest("hex"),abort:async()=>{}};};
const empty=()=>({schemaVersion:9,maintenanceSetupVersion:2,vehicles:[{id:"v",name:"Fixture vehicle"}],logs:[{id:"l",vehicleId:"v",date:"2026-12-25",serviceType:"Fixture"}],projects:[],inventory:[],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[]});
const payload=()=>{
 const state=empty();state.sourceDocuments=[65,66].map(value=>{const bytes=Buffer.alloc(7*1024*1024,value),sha256=hash(bytes),text="Fixture "+value;return {id:"document-"+sha256,textHash:hash(text),text,kind:"invoice",links:[{kind:"service",id:"l",label:"Fixture service"}],source:{sha256,size:bytes.length,type:"application/pdf",name:"fixture-"+value+".pdf",base64:bytes.toString("base64")}};});
 return new Uint8Array(Buffer.from(JSON.stringify(state)));
};
function bucketFixture(){
 const objects=new Map();let writes=0;
 return {objects,writes:()=>writes,bucket:{get:async key=>objects.get(key)||null,
  put:async(key,bytes,options)=>{assert.equal(options.onlyIf.etagDoesNotMatch,"*");assert.equal(hash(bytes),options.sha256);if(objects.has(key))return null;writes++;const data=Uint8Array.from(bytes);objects.set(key,{size:data.length,uploaded:new Date("2026-12-25T00:00:00Z"),customMetadata:options.customMetadata,arrayBuffer:async()=>data.buffer.slice(0),text:async()=>new TextDecoder().decode(data)});return {};},
  list:async({prefix})=>({objects:[...objects].filter(([key])=>key.startsWith(prefix)).map(([key,value])=>({key,...value})),truncated:false})}};
}
function setup(f,user=owner){
 return (path,opts={})=>{const url=new URL(path,origin),request=new Request(url,{...opts,headers:{origin,...opts.headers}});return serveLargeBackup(request,f.bucket,user,url.pathname.slice("/api/garage-backup/".length),{makeHasher});};
}
test("large portable backup >16 MiB uses bounded chunks, publishes only verified manifest, idempotently restores exact bytes",async()=>{
 const f=bucketFixture(),fetcher=setup(f),bytes=payload(),state=JSON.parse(new TextDecoder().decode(bytes));assert.ok(bytes.byteLength>16*1024*1024);
 await B.inspect(state,9,()=>[]);
 const progress=[],saved=await B.uploadChunkedSnapshot(bytes,{},(done,total)=>progress.push([done,total]),fetcher);
 assert.equal(saved.id,hash(bytes));assert.equal(saved.verified,true);assert.equal(saved.bytes,bytes.length);assert.equal(progress.at(-1)[0],bytes.length);
 const written=f.writes();assert.equal((await B.uploadChunkedSnapshot(bytes,{},()=>{},fetcher)).id,saved.id);assert.equal(f.writes(),written);
 const list=await (await fetcher("/api/garage-backup/large-snapshots")).json();assert.equal(list.items.length,1);assert.equal(list.items[0].format,"portable-json-chunks");
 assert.deepEqual((await (await setup(f,other)("/api/garage-backup/large-snapshots")).json()).items,[]);
 assert.equal((await setup(f,other)("/api/garage-backup/large-snapshots/"+saved.id)).status,404);
 assert.equal(hash(await B.downloadChunkedSnapshot(list.items[0],fetcher)),saved.id);
 const review=await B.reviewCloudRestore(bytes,saved.id,empty(),9,()=>[],{chunked:true});
 assert.ok(review.raw);assert.equal(JSON.parse(review.raw).sourceDocuments.length,2);
 await assert.rejects(B.reviewCloudRestore(bytes,saved.id,empty(),9,()=>[]),/checksum or size/);
 const manifest=(await getLargeBackupManifest(f.bucket,owner,saved.id)).manifest,part=manifest.chunks[0];
 const key="backup-chunks/v1/"+owner+"/"+part.sha256,original=f.objects.get(key);f.objects.delete(key);
 await assert.rejects(B.downloadChunkedSnapshot(list.items[0],fetcher),/chunk unavailable/);f.objects.set(key,original);
});
test("partial or corrupt uploads never publish a backup and cross-origin writes fail",async()=>{
 const f=bucketFixture(),fetcher=setup(f),bytes=payload(),id=hash(bytes);
 const chunks=[];for(let i=0;i<bytes.length;i+=LARGE_BACKUP_CHUNK_BYTES){const b=bytes.subarray(i,i+LARGE_BACKUP_CHUNK_BYTES);chunks.push({sha256:hash(b),bytes:b.length});}
 const manifest={version:1,format:"portable-json-chunks",id,bytes:bytes.length,chunks};
 const commit=()=>fetcher("/api/garage-backup/large-snapshots",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(manifest)});
 assert.equal((await commit()).status,409);assert.equal(f.writes(),0);
 const route="/api/garage-backup/large-snapshots/chunks/"+chunks[0].sha256;
 assert.equal((await fetcher(route,{method:"PUT",headers:{"content-type":"application/octet-stream",origin:"https://evil.invalid"},body:bytes.subarray(0,LARGE_BACKUP_CHUNK_BYTES)})).status,403);
 assert.equal((await fetcher(route,{method:"PUT",headers:{"content-type":"application/octet-stream"},body:new Uint8Array(LARGE_BACKUP_CHUNK_BYTES)})).status,400);
 assert.equal((await commit()).status,409);assert.deepEqual((await (await fetcher("/api/garage-backup/large-snapshots")).json()).items,[]);
});
test("Drive receives bounded verified resumable chunks and exact remote SHA, not a 16MiB buffer",async()=>{
 const f=bucketFixture(),fetcher=setup(f),bytes=payload(),saved=await B.uploadChunkedSnapshot(bytes,{},()=>{},fetcher),manifest=(await getLargeBackupManifest(f.bucket,owner,saved.id)).manifest;
 let received=0,parts=0;const digest=createHash("sha256"),folderId="private-folder",fileId="backup-id",stored={id:fileId,parents:[folderId],trashed:false,appProperties:{motorNoteSha256:saved.id,motorNoteEnvironment:"preview"},size:String(bytes.length),sha256Checksum:saved.id};
 const json=value=>new Response(JSON.stringify(value));
 const drive=async(url,options)=>{
  const u=new URL(url);assert.equal(u.origin,"https://www.googleapis.com");assert.equal(options.redirect,"manual");
  if(u.pathname==="/drive/v3/files/"+folderId)return json({id:folderId,mimeType:"application/vnd.google-apps.folder",trashed:false,shared:false,capabilities:{canAddChildren:true}});
  if(u.pathname==="/drive/v3/files"&&options.method===undefined)return json({files:[]});
  if(options.method==="POST")return new Response(null,{headers:{location:"https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture"}});
  if(options.method==="PUT"){
   assert.ok(options.body.length<=LARGE_BACKUP_CHUNK_BYTES);const end=received+options.body.length-1;
   assert.equal(options.headers["content-range"],"bytes "+received+"-"+end+"/"+bytes.length);digest.update(options.body);received=end+1;parts++;
   if(received<bytes.length)return new Response(null,{status:308,headers:{range:"bytes=0-"+end}});
   return json({id:fileId});
  }
  if(u.pathname==="/drive/v3/files/"+fileId)return json(stored);
  throw Error("Unexpected fixture URL");
 };
 const result=await mirrorDriveSnapshotChunks({token:"fixture",folderId,manifest,readChunk:i=>readLargeBackupChunk(f.bucket,owner,manifest,i)},drive);
 assert.equal(result.verified,true);assert.equal(received,bytes.length);assert.equal(parts,manifest.chunks.length);assert.equal(digest.digest("hex"),saved.id);
});
