import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash,webcrypto} from "node:crypto";
import {runInNewContext} from "node:vm";
const source=readFileSync(new URL("../scripts/garage-sw.template.js",import.meta.url),"utf8");
const paths=JSON.parse(source.match(/const ASSETS = (\[[\s\S]*?\]);/)[1]);
const version="a".repeat(64),origin="https://example.test",query="?garage-offline="+version;
const readPublic=p=>readFileSync(new URL("../public"+(p==="/garage"?"/garage.html":p),import.meta.url),"utf8");
const body=Object.fromEntries(paths.map(p=>[p,p==="/garage"||p.endsWith(".mjs")?readPublic(p):"fixture:"+p]));
const staticImports=s=>[...s.matchAll(/^(?:import|export)\s+[^"';\n]*?\s+from\s+["']([^"']+)["']/gm)].map(m=>m[1]);
const digests=Object.fromEntries(paths.map(p=>[p,createHash("sha256").update(body[p]).digest("hex")]));
function harness(){
 const handlers={},stores=new Map(),requests=[];
 let offline=false,denied=false,corrupt="";
 const caches={async open(key){if(!stores.has(key))stores.set(key,new Map());const store=stores.get(key);return {async put(key,res){store.set(key,res.clone());},async match(key){return store.get(key)?.clone();}}},async keys(){return [...stores.keys()]},async delete(key){return stores.delete(key)}};
 const self={location:{origin},clients:{async claim(){}},addEventListener(name,fn){handlers[name]=fn}};
 const fetch=async input=>{const url=new URL(typeof input==="string"?input:input.url);requests.push(url.href);if(offline)throw Error("network unavailable");if(denied)return new Response("Denied",{status:403});const path=url.pathname;return new Response(corrupt===path?"changed bytes":body[path],{headers:{"content-type":path==="/garage"?"text/html":path.endsWith(".css")?"text/css":"text/javascript"}});};
 runInNewContext(source.replace("__GARAGE_BUILD_HASH__",version).replace("__GARAGE_ASSET_DIGESTS__",JSON.stringify(digests)),{self,caches,fetch,crypto:webcrypto,URL,Headers,Response,Uint8Array});
 const lifecycle=name=>{let promise;handlers[name]({waitUntil(p){promise=p}});return promise;};
 const request=(path,mode="cors",method="GET")=>{let result;handlers.fetch({request:{url:origin+path,mode,method,headers:new Headers()},respondWith(p){result=p}});return result;};
 return {stores,requests,lifecycle,request,offline(v){offline=v},denied(v){denied=v},corrupt(v){corrupt=v}};
}
test("offline shell is pinned to one verified build and never mixes live resources",async()=>{
 const h=harness();await h.lifecycle("install");await h.lifecycle("activate");
 h.offline(true);
 const page=await h.request("/garage?project=1","navigate");
 const cachedHtml=await page.text();
 const seen=new Set(),roots=paths.filter(p=>p.endsWith(".mjs")&&[p,"."+p].some(specifier=>body["/garage"].includes('import("'+specifier+'")')));
 assert.ok(roots.includes("/garage-live-document-adapter.mjs"));
 async function walk(path){
  if(seen.has(path))return;seen.add(path);
  const reply=await h.request(path+query);assert.equal(reply.status,200);
  const cached=await reply.text();
  for(const dep of staticImports(body[path])){
   assert.ok(dep.startsWith("./"),"Offline module dependency must be local");
   assert.ok(cached.includes('"'+dep+query+'"'),"Unpinned import "+dep+" in "+path);
   await walk(new URL(dep,origin+path).pathname);
  }
 }
 for(const root of roots){
  assert.ok(cachedHtml.includes('import("'+root+query+'")'));await walk(root);
 }
 assert.deepEqual([...seen].sort(),paths.filter(p=>p.endsWith(".mjs")).sort(),"Offline module graph must be complete with no unused module assets");
 for(const path of paths.slice(1)){
  if(!path.endsWith(".mjs")){assert.ok(cachedHtml.includes(path+query));assert.equal(await (await h.request(path+query)).text(),body[path]);}
  assert.equal(h.request(path),undefined);
  assert.equal((await h.request(path+"?garage-offline=old")).status,503);
 }
 assert.equal((await h.request(paths[1]+"?garage-offline=old")).status,503);
 assert.equal(h.request("/m/protected/pages/1.html","navigate"),undefined);
 assert.equal(h.request("/api/navigation/scion-repair.json"),undefined);
 assert.equal(h.request("/garage","navigate","POST"),undefined);
 h.offline(false);h.denied(true);
 assert.equal((await h.request("/garage","navigate")).status,403);
});
test("mixed or corrupt build bytes fail installation and remove incomplete cache",async()=>{
 for(const path of ["/inventory-engine.js","/garage-sync-attachments.mjs"]){
  const h=harness();h.corrupt(path);await assert.rejects(h.lifecycle("install"),error=>error.message==="Invalid Garage shell asset: "+path);assert.equal(h.stores.size,0);
 }
});
