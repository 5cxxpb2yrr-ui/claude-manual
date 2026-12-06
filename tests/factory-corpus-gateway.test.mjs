import test from "node:test";
import assert from "node:assert/strict";
import {REVISION,PREFIX,serveFactoryCorpus,verifyCorpusAccess,corpusAccessResult} from "../factory-corpus-gateway.mjs";
const bytes=new TextEncoder().encode("[]");
const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
const file={path:"evidence-0000.json",bytes:bytes.length,sha256:sha};
const manifest={schemaVersion:1,corpusRevision:REVISION,status:"candidate-only",executionEnabled:false,vehicles:{"scion-xb":{files:[file]},"subaru-crosstrek":{files:[file]}}};
const pack=x=>({size:x.byteLength,arrayBuffer:async()=>x.buffer.slice(x.byteOffset,x.byteOffset+x.byteLength)});
const request=(path,method="GET")=>new Request("https://example.test/api/factory-corpus/"+path,{method});
const allowed={authorize:async()=>true};
function fixture(m=manifest,content=bytes){
 const calls=[];
 return {calls,MANUALS:{get:async k=>{calls.push(k);return k===PREFIX+"manifest.json"?pack(new TextEncoder().encode(JSON.stringify(m))):k===PREFIX+"scion-xb/evidence-0000.json"?pack(content):null;}}};
}
test("default deny before any R2 reads; reject untrusted assertion",async()=>{
 const env=fixture();assert.equal((await serveFactoryCorpus(request("manifest.json"),env)).status,403);
 assert.deepEqual(env.calls,[]);
 assert.equal(await verifyCorpusAccess(new Request("https://example.test",{headers:{"Cf-Access-Jwt-Assertion":"forged"}}),{FACTORY_ACCESS_ISSUER:"https://example.cloudflareaccess.com",FACTORY_ACCESS_AUD:"aud"}),false);
});
test("pinned manifest and hash-verified shard, no shared caching",async()=>{
 const env=fixture();const res=await serveFactoryCorpus(request("scion-xb/evidence-0000.json"),env,allowed);
 assert.equal(res.status,200);assert.equal(await res.text(),"[]");assert.equal(res.headers.get("cache-control"),"private, no-store");
 assert.deepEqual(env.calls,[PREFIX+"manifest.json",PREFIX+"scion-xb/evidence-0000.json"]);
});
test("reject arbitrary paths, writes, revision mismatch and altered bytes",async()=>{
 const env=fixture();
 assert.equal((await serveFactoryCorpus(request("manifest.json","POST"),env,allowed)).status,405);
 assert.equal((await serveFactoryCorpus(request("scion-xb/%2e%2e/secret.json"),env,allowed)).status,404);
 assert.equal((await serveFactoryCorpus(request("scion-xb/evidence-9999.json"),env,allowed)).status,404);
 assert.equal((await serveFactoryCorpus(request("manifest.json"),fixture({...manifest,corpusRevision:"wrong"}),allowed)).status,503);
 assert.equal((await serveFactoryCorpus(request("scion-xb/evidence-0000.json"),fixture(manifest,new TextEncoder().encode("{}")),allowed)).status,503);
});

test("JWT diagnostics remain bounded and preview-only; no R2 read on rejection",async()=>{
 const env={...fixture(),FACTORY_ACCESS_ISSUER:"https://example.cloudflareaccess.com",FACTORY_ACCESS_AUD:"aud",FACTORY_ACCESS_DIAGNOSTICS:"true"};
 assert.equal(await corpusAccessResult(request("manifest.json"),env),"missing-assertion");
 for(const host of ["preview-v22-factory-intelligence-claude-manual.phillipstg.workers.dev","motornote-preview.phillipstg.workers.dev"]){
  const res=await serveFactoryCorpus(new Request("https://"+host+"/api/factory-corpus/manifest.json"),env);
  assert.equal(res.status,403);assert.equal(res.headers.get("x-motornote-corpus-auth"),"missing-assertion");
 }
 assert.equal((await serveFactoryCorpus(request("manifest.json"),env)).headers.get("x-motornote-corpus-auth"),null);
 assert.deepEqual(env.calls,[]);
});
test("real signed JWT validates; wrong claims, missing key and bad signature fail closed",async()=>{
 const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const key=await crypto.subtle.exportKey("jwk",pair.publicKey);key.kid="fixture";
 const env={FACTORY_ACCESS_ISSUER:"https://example.cloudflareaccess.com",FACTORY_ACCESS_AUD:"aud"};
 const now=1700000000,claims={iss:env.FACTORY_ACCESS_ISSUER,aud:["aud"],iat:now-10,exp:now+100};
 const enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const fetcher=async()=>Response.json({keys:[key]});
 async function req(overrides={},tamper=false){
  const content=enc({alg:"RS256",kid:"fixture"})+"."+enc({...claims,...overrides});
  const sig=new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(content)));
  if(tamper)sig[0]^=1;
  return new Request("https://example.test",{headers:{"Cf-Access-Jwt-Assertion":content+"."+Buffer.from(sig).toString("base64url")}});
 }
 assert.equal(await corpusAccessResult(await req(),env,fetcher,now),"ok");
 assert.equal(await corpusAccessResult(await req({aud:"aud"}),env,fetcher,now),"ok");
 assert.equal(await corpusAccessResult(await req({aud:"prefix-aud"}),env,fetcher,now),"audience-mismatch");
 assert.equal(await corpusAccessResult(await req({aud:"other"}),env,fetcher,now),"audience-mismatch");
 assert.equal(await corpusAccessResult(await req({aud:["aud",42]}),env,fetcher,now),"audience-mismatch");
 assert.equal(await corpusAccessResult(await req({aud:null}),env,fetcher,now),"audience-mismatch");
 assert.equal(await corpusAccessResult(await req({aud:["other"]}),env,fetcher,now),"audience-mismatch");
 assert.equal(await corpusAccessResult(await req({iss:"https://other.cloudflareaccess.com"}),env,fetcher,now),"issuer-mismatch");
 assert.equal(await corpusAccessResult(await req({exp:now}),env,fetcher,now),"expiry-invalid");
 assert.equal(await corpusAccessResult(await req(),env,async()=>Response.json({keys:[]}),now),"key-not-found");
 assert.equal(await corpusAccessResult(await req({},true),env,fetcher,now),"signature-invalid");
});

test("signing key retrieval distinguishes transport, HTTP, redirects and invalid JSON",async()=>{
 const env={FACTORY_ACCESS_ISSUER:"https://example.cloudflareaccess.com",FACTORY_ACCESS_AUD:"aud"};
 const now=1700000000,enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const token=enc({alg:"RS256",kid:"fixture"})+"."+enc({iss:env.FACTORY_ACCESS_ISSUER,aud:"aud",iat:now-1,exp:now+60})+".AA";
 const req=new Request("https://example.test",{headers:{"Cf-Access-Jwt-Assertion":token}});
 for(const [fetcher,reason] of [
  [async()=>{throw Error("private exception")},"key-network-failed"],
  [async()=>new Response(null,{status:302}),"key-redirect-blocked"],
  [async()=>new Response(null,{status:403}),"key-http-403"],
  [async()=>new Response("not JSON"),"key-response-invalid"]
 ])assert.equal(await corpusAccessResult(req,env,fetcher,now),reason);
});
test("validated signing keys are cached and an unknown kid refreshes the set",async()=>{
 const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);
 const env={FACTORY_ACCESS_ISSUER:"https://example.cloudflareaccess.com",FACTORY_ACCESS_AUD:"aud"};
 const now=1700000000,enc=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 let calls=0;
 const fetcher=async(url,opts)=>{
  assert.equal(url,env.FACTORY_ACCESS_ISSUER+"/cdn-cgi/access/certs");
  assert.equal(opts.redirect,"manual");assert.deepEqual(opts.headers,{Accept:"application/json"});
  calls++;return Response.json({keys:[{...jwk,kid:calls===1?"first":"second"}]});
 };
 async function req(kid){
  const content=enc({alg:"RS256",kid})+"."+enc({iss:env.FACTORY_ACCESS_ISSUER,aud:["aud"],iat:now-1,exp:now+60});
  const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,new TextEncoder().encode(content));
  return new Request("https://example.test",{headers:{"Cf-Access-Jwt-Assertion":content+"."+Buffer.from(sig).toString("base64url")}});
 }
 assert.equal(await corpusAccessResult(await req("first"),env,fetcher,now),"ok");
 assert.equal(await corpusAccessResult(await req("first"),env,fetcher,now),"ok");
 assert.equal(calls,1);
 assert.equal(await corpusAccessResult(await req("second"),env,fetcher,now),"ok");
 assert.equal(calls,2);
});

test("preview build probe is bounded, no corpus reads, disabled outside preview",async()=>{
 const env={...fixture(),FACTORY_ACCESS_DIAGNOSTICS:"true",FACTORY_BUILD_ID:"a".repeat(40)};
 for(const host of ["preview-v22-factory-intelligence-claude-manual.phillipstg.workers.dev","abcdef12-claude-manual.phillipstg.workers.dev","motornote-preview.phillipstg.workers.dev"]){
  const res=await serveFactoryCorpus(new Request("https://"+host+"/api/factory-corpus/build"),env);
  assert.equal(res.status,204);assert.equal(res.headers.get("x-motornote-corpus-build"),"a".repeat(40));assert.equal(res.headers.get("x-motornote-corpus-implementation"),"jwks-v2");
 }
 assert.equal((await serveFactoryCorpus(request("build"),env)).status,404);
 for(const host of ["claude-manual.phillipstg.workers.dev","motornote-preview.phillipstg.workers.dev.example.com","other-preview.phillipstg.workers.dev"]){
  assert.equal((await serveFactoryCorpus(new Request("https://"+host+"/api/factory-corpus/build"),env)).status,404);
 }
 assert.equal((await serveFactoryCorpus(new Request("https://motornote-preview.phillipstg.workers.dev/api/factory-corpus/build"),{...env,FACTORY_ACCESS_DIAGNOSTICS:"false"})).status,404);
 assert.equal((await serveFactoryCorpus(new Request("https://abcdef12-claude-manual.phillipstg.workers.dev/api/factory-corpus/build"),{...env,FACTORY_ACCESS_DIAGNOSTICS:"false"})).status,404);
 assert.deepEqual(env.calls,[]);
});

test("gateway allows only manifest-listed partition and directory paths under the pinned release",async()=>{
 const entries=["source-directory.json","relationships-0000.json"].map(path=>({...file,path}));
 const m={...manifest,vehicles:{...manifest.vehicles,"scion-xb":{files:[file,...entries]}}};
 const env={calls:[],MANUALS:{get:async k=>{env.calls.push(k);return k===PREFIX+"manifest.json"?pack(new TextEncoder().encode(JSON.stringify(m))):entries.some(e=>k===PREFIX+"scion-xb/"+e.path)?pack(bytes):null;}}};
 for(const e of entries)assert.equal((await serveFactoryCorpus(request("scion-xb/"+e.path),env,allowed)).status,200);
 assert.equal((await serveFactoryCorpus(request("subaru-crosstrek/relationships-0000.json"),env,allowed)).status,404);
 assert.equal((await serveFactoryCorpus(request("scion-xb/relationships-9999.json"),env,allowed)).status,404);
 assert.equal((await serveFactoryCorpus(request("scion-xb/relationships-0000.json","POST"),env,allowed)).status,405);
});
