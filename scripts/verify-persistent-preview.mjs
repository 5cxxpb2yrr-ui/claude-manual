// Verify only the fixed protected development origin; never follow redirects.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {checkManifest} from "./verify-factory-preview.mjs";
const base="https://motornote-preview.phillipstg.workers.dev";
const build=process.argv[2];
assert.match(build||"",/^[a-f0-9]{40}$/);
const id=process.env.MOTORNOTE_ACCESS_CLIENT_ID,secret=process.env.MOTORNOTE_ACCESS_CLIENT_SECRET;
assert.ok(id&&secret,"Preview service credentials required");
const headers={"CF-Access-Client-Id":id,"CF-Access-Client-Secret":secret,"Cache-Control":"no-cache"};
const denied=new Set([302,303,307,308,401,403]);
const request=(path,authenticated)=>fetch(base+path,{redirect:"manual",headers:authenticated?headers:{"Cache-Control":"no-cache"},signal:AbortSignal.timeout(90000)});
async function checked(path,expected=200){
 const anonymous=await request(path,false);
 assert.ok(denied.has(anonymous.status),"Anonymous access not denied: "+path+" ("+anonymous.status+")");
 await anonymous.body?.cancel();
 const authorized=await request(path,true);
 assert.equal(authorized.status,expected,"Authenticated retrieval: "+path);
 return authorized;
}
const exactIdentity=r=>r.status===204&&r.headers.get("x-motornote-corpus-build")===build&&r.headers.get("x-motornote-corpus-implementation")==="jwks-v2";
let ready=false, consecutive=0;
for(let attempt=1;attempt<=8;attempt++){
 const path="/api/factory-corpus/build?verify="+build+"&probe="+attempt;
 const anonymous=await request(path,false);
 assert.ok(denied.has(anonymous.status),"Anonymous preview identity access not denied ("+anonymous.status+")");
 await anonymous.body?.cancel();
 const r=await request(path,true);
 const match=exactIdentity(r);
 consecutive=match?consecutive+1:0;
 const reason=r.headers.get("x-motornote-corpus-auth")||"absent";
 const safeReason=/^(configuration|missing-assertion|malformed-assertion|algorithm-or-key-id|issuer-mismatch|audience-mismatch|expiry-invalid|issued-at-invalid|not-before-invalid|key-fetch-failed|key-network-failed|key-redirect-blocked|key-http-[1-5][0-9][0-9]|key-response-invalid|key-not-found|signature-invalid|signature-check-failed|absent)$/.test(reason)?reason:"other";
 console.log("Persistent identity attempt "+attempt+": HTTP "+r.status+"; auth="+safeReason+"; buildMatch="+(r.headers.get("x-motornote-corpus-build")===build)+"; implementationMatch="+(r.headers.get("x-motornote-corpus-implementation")==="jwks-v2")+"; consecutive="+consecutive);
 await r.body?.cancel();
 if(consecutive>=2){ready=true;break;}
 if(attempt<8)await new Promise(resolve=>setTimeout(resolve,10000));
}
assert.ok(ready,"Dedicated preview failed consecutive exact build identity verification");
console.log("Cross-deployment browser acceptance: reopen this same origin without importing a backup.");
const garage=await checked("/garage");
assert.match(garage.headers.get("content-type")||"",/^text\/html/i);
await garage.body?.cancel();
const manifest=await checked("/api/factory-corpus/manifest.json");
const m=await manifest.json();
checkManifest(m);
const vehicle="subaru-crosstrek",filename="evidence-0058.json";
const file=m.vehicles[vehicle].files.find(x=>x.path===filename);
assert.ok(file,"Subaru exact-source shard must exist");
const shard=await checked("/api/factory-corpus/"+vehicle+"/"+filename);
const bytes=Buffer.from(await shard.arrayBuffer());
assert.equal(bytes.length,file.bytes);
assert.equal(createHash("sha256").update(bytes).digest("hex"),file.sha256);
const source=JSON.parse(bytes.toString("utf8")).find(x=>x.source?.id===vehicle+":page:14687")?.source;
assert.ok(source,"Exact Subaru source must exist");
for(const image of ["G11246458.png","G12399174.png"]){
 assert.ok(source.diagrams.some(d=>d.path==="images/"+image&&d.assetExists===true),"Exact source illustration must exist");
 const r=await checked("/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/images/"+image);
 assert.match(r.headers.get("content-type")||"",/^image\/png/i);
 const b=Buffer.from(await r.arrayBuffer());
 assert.equal(b.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
 console.log("Verified protected Subaru illustration "+image);
}
const confirmed=await checked("/api/factory-corpus/build?verify="+build+"&probe=final",204);
assert.ok(exactIdentity(confirmed),"Stable preview build changed during verification");
await confirmed.body?.cancel();
console.log("Persistent preview deployment confirmed: "+build+" at "+base);
console.log("Verified stable MotorNote preview: "+base+"/garage");
