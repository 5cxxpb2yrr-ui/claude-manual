import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {buildDirectAssetPlan,createDirectTransport} from "../scripts/reconciliation-version-transport.mjs";
const accountId="a".repeat(32),workerId="b".repeat(32),apiToken="fixture-account-token",uploadToken="fixture-upload-token",completeToken="fixture-completion-token",version="11111111-1111-1111-1111-111111111111";
function fixture(t){const dir=mkdtempSync(join(tmpdir(),"motor-transport-")),root=join(dir,"public");mkdirSync(root);t.after(()=>rmSync(dir,{recursive:true,force:true}));writeFileSync(join(root,"garage.html"),"<h1>Fixture</h1>");writeFileSync(join(root,"garage.js"),"console.log('fixture')");const bundlePath=join(dir,"worker.js"),bundle="export default {fetch(){return new Response('fixture')}}";writeFileSync(bundlePath,bundle);const bundleSha=createHash("sha256").update(bundle).digest("hex"),plan=buildDirectAssetPlan(root,["garage.html","garage.js"]);return {dir,root,bundle,bundlePath,bundleSha,plan};}
const res=(status,result)=>new Response(JSON.stringify({success:true,result}),{status,headers:{"content-type":"application/json"}});
test("exact asset paths, no hidden/untracked/symlink/unsupported files, full hashes",t=>{
 const f=fixture(t);assert.deepEqual(Object.keys(f.plan.manifest),["/garage.html","/garage.js"]);assert.equal(f.plan.digest.length,64);
 writeFileSync(join(f.root,"unreviewed.html"),"private");assert.throws(()=>buildDirectAssetPlan(f.root,["garage.html","garage.js"]),/asset-set-unreviewed/);rmSync(join(f.root,"unreviewed.html"));
 symlinkSync(join(f.root,"garage.html"),join(f.root,"link.html"));assert.throws(()=>buildDirectAssetPlan(f.root,["garage.html","garage.js","link.html"]),/asset-symlink-rejected/);rmSync(join(f.root,"link.html"));
 writeFileSync(join(f.root,".env"),"private");assert.throws(()=>buildDirectAssetPlan(f.root,["garage.html","garage.js"]),/hidden-asset-unreviewed/);
});
test("actual fetch contract only assets/session, multipart bucket uploads and POST versions; never deployment",async t=>{
 const f=fixture(t),calls=[],hashes=Object.keys(f.plan.entries),fake=async(url,options)=>{
  calls.push({url,method:options.method});assert.equal(options.redirect,"error");
  if(url.endsWith("/assets-upload-session")){assert.equal(options.headers.Authorization,"Bearer "+apiToken);assert.deepEqual(JSON.parse(options.body).manifest,f.plan.manifest);return res(201,{jwt:uploadToken,buckets:[[hashes[0]],[hashes[1]]]});}
  if(url.endsWith("/assets/upload?base64=true")){assert.equal(options.headers.Authorization,"Bearer "+uploadToken);const entries=[...options.body.entries()];assert.equal(entries.length,1);const [hash,file]=entries[0];assert.ok(hashes.includes(hash));assert.equal(file.type,f.plan.entries[hash].mime);const bytes=Buffer.from(await file.text(),"base64");assert.equal(createHash("sha256").update(bytes).digest("hex"),f.plan.entries[hash].digest);return res(hash===hashes[0]?202:201,hash===hashes[0]?{}:{jwt:completeToken});}
  if(url.endsWith("/workers/"+workerId+"/versions?deploy=false")){assert.equal(options.headers.Authorization,"Bearer "+apiToken);assert.equal(options.method,"POST");const meta=JSON.parse(options.body);assert.equal(meta.assets.jwt,completeToken);assert.equal(meta.bindings[0].version_id,version);assert.equal(meta.modules[0].name,"worker.js");assert.equal(Buffer.from(meta.modules[0].content_base64,"base64").toString(),f.bundle);return res(200,{id:version});}
  throw Error("Unexpected route");
 },transport=createDirectTransport({accountId,workerId,apiToken,...f,fetchImpl:fake});
 assert.equal(await transport.stageAssets(),completeToken);
 assert.deepEqual(await transport.postVersion({assets:{jwt:completeToken},bindings:[{name:"SECRET",type:"inherit",version_id:version}]}),{id:version});
 assert.equal(calls.length,4);assert.equal(calls.every(c=>c.method==="POST"),true);assert.ok(calls.every(c=>!c.url.includes("/deployments")&&!c.url.includes("/subdomain")));
 await assert.rejects(transport.postVersion({assets:{jwt:completeToken}}),/version-stage-not-authorized/);
});
test("unreviewed hash, duplicate bucket, changed bytes and malformed completion fail closed",async t=>{
 for(const kind of ["unknown","duplicate","changed","completion"]){const f=fixture(t),h=Object.keys(f.plan.entries)[0],calls=[];const fake=async(url)=>{
  calls.push(url);
  if(url.endsWith("/assets-upload-session")){if(kind==="changed")writeFileSync(join(f.root,f.plan.entries[h].name),"changed");return res(201,{jwt:uploadToken,buckets:kind==="unknown"?[["bad"]]:kind==="duplicate"?[[h],[h]]:[[h]]});}
  if(url.endsWith("/assets/upload?base64=true"))return res(201,{});
  throw Error("Unexpected route");
 };let x=createDirectTransport({accountId,workerId,apiToken,...f,fetchImpl:fake});await assert.rejects(x.stageAssets(),/asset-(bucket-unreviewed|bytes-changed|completion-invalid)/);assert.equal(calls.some(u=>u.endsWith("/versions?deploy=false")),false);}
});
test("empty bucket list uses initial completion token; token mismatch stops before POST version",async t=>{
 const f=fixture(t);let count=0,x=createDirectTransport({accountId,workerId,apiToken,...f,fetchImpl:async()=>{count++;return res(200,{jwt:completeToken,buckets:[]});}});
 assert.equal(await x.stageAssets(),completeToken);await assert.rejects(x.postVersion({assets:{jwt:"wrong"}}),/version-stage-not-authorized/);assert.equal(count,1);
});
