import test from "node:test";
import assert from "node:assert/strict";
import {REVISION,PREFIX,serveFactoryCorpus,verifyCorpusAccess} from "../factory-corpus-gateway.mjs";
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
