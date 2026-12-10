import test from "node:test";
import assert from "node:assert/strict";
import {mirrorDriveSnapshot} from "../garage-drive-backup.mjs";
const bytes=new TextEncoder().encode('{"vehicles":[{"id":"fixture"}]}');
const checksum=Buffer.from(await crypto.subtle.digest("SHA-256",bytes)).toString("hex");
const options={token:"fixture-token",folderId:"fixture-folder",bytes,checksum};
const saved={id:"fixture-file",parents:[options.folderId],size:String(bytes.byteLength),sha256Checksum:checksum,trashed:false,appProperties:{motorNoteSha256:checksum,motorNoteEnvironment:"preview"}};
function setup({existing=[],shared=false,location="https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture",stored=saved,denied=false}={}){
 const requests=[];
 const fetcher=async(url,init)=>{
  assert.equal(init.headers.Authorization,"Bearer fixture-token");assert.equal(init.redirect,"manual");
  const u=new URL(url);requests.push({url:u,method:init.method||"GET"});
  if(u.pathname==="/drive/v3/files/fixture-folder")return Response.json({id:options.folderId,mimeType:"application/vnd.google-apps.folder",shared,trashed:false,capabilities:{canAddChildren:true}},{status:denied?403:200});
  if(u.pathname==="/drive/v3/files")return Response.json({files:existing});
  if(u.pathname==="/upload/drive/v3/files"&&init.method==="POST"){const metadata=JSON.parse(init.body);assert.deepEqual(metadata.parents,[options.folderId]);assert.equal(metadata.appProperties.motorNoteSha256,checksum);return new Response(null,{headers:{location}});}
  if(u.pathname==="/upload/drive/v3/files"&&init.method==="PUT"){assert.deepEqual(init.body,bytes);assert.equal(init.headers["content-range"],"bytes 0-"+(bytes.length-1)+"/"+bytes.length);return Response.json({id:saved.id});}
  if(u.pathname==="/drive/v3/files/fixture-file")return Response.json(stored);
  throw Error("unexpected endpoint");
 };
 return {fetcher,requests};
}
test("Drive mirror verifies exact stored checksum and private folder",async()=>{
 const {fetcher,requests}=setup(),r=await mirrorDriveSnapshot(options,fetcher);
 assert.equal(r.verified,true);assert.equal(r.checksum,checksum);assert.equal(r.reused,false);
 assert.equal(requests.filter(x=>x.method==="PUT").length,1);
});
test("Drive mirror reuses previously verified matching snapshot",async()=>{
 const {fetcher,requests}=setup({existing:[saved]});assert.equal((await mirrorDriveSnapshot(options,fetcher)).reused,true);
 assert.equal(requests.filter(x=>x.method==="POST"||x.method==="PUT").length,0);
});
test("Drive mirror rejects public folders, denied access, unsafe sessions and corrupt receipts",async()=>{
 for(const [config,pattern] of [[{shared:true},/private writable/],[{denied:true},/permission/],[{location:"https://foreign.invalid/upload/drive/v3/files?upload_id=fixture"},/Unexpected/],[{stored:{...saved,sha256Checksum:"bad"}},/checksum verification/],[{existing:[{...saved,size:"0"}]},/failed verification/]]){
  const {fetcher,requests}=setup(config);await assert.rejects(mirrorDriveSnapshot(options,fetcher),pattern);
  assert.ok(requests.every(x=>x.url.hostname==="www.googleapis.com"));
 }
 const {fetcher,requests}=setup();await assert.rejects(mirrorDriveSnapshot({...options,checksum:"0".repeat(64)},fetcher),/checksum mismatch/);assert.equal(requests.length,0);
});

test("Worker-compatible Drive transport never follows redirects and reports incomplete upload separately",async()=>{
 const {fetcher,requests}=setup();
 for(const [stage,status,pattern] of [["folder",302,/folder verification returned an unexpected redirect/],["lookup",503,/snapshot lookup failed \(HTTP 503\)/],["upload",308,/upload incomplete/]]){
  requests.length=0;
  const blocked=async(url,init)=>{
   assert.equal(init.redirect,"manual");
   const u=new URL(url);
   if(stage==="folder"&&u.pathname.endsWith("/fixture-folder")||stage==="lookup"&&u.pathname==="/drive/v3/files"||stage==="upload"&&init.method==="PUT")return new Response(null,{status,headers:{location:"https://foreign.invalid"}});
   return fetcher(url,init);
  };
  await assert.rejects(mirrorDriveSnapshot(options,blocked),pattern);
  assert.ok(requests.every(x=>x.url.hostname==="www.googleapis.com"));
 }
 await assert.rejects(mirrorDriveSnapshot(options,async()=>{throw new DOMException("private diagnostic","TimeoutError");}),/folder verification timed out/);
});
