// Candidate corpus gateway. Disabled until an Access issuer and audience are configured.
export const REVISION="70d788ce5f08a97b009edb80148b02ef01805f7b";
export const PREFIX="knowledge/v22/candidates/"+REVISION+"/46877002463-1/";
const VEHICLES=["scion-xb","subaru-crosstrek"];
const FILE=/^(?:evidence-\d{4}|table-alias-candidates|component-scope-index|source-warnings|relationship-validation|relationship-candidates|relationships-\d{4}|source-directory|dtc-index)\.json$/;
const HEADERS={"content-type":"application/json; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin"};
const fail=(status)=>new Response(null,{status,headers:HEADERS});
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));
const json=s=>JSON.parse(new TextDecoder().decode(decode(s)));
// Short-lived, issuer-specific public key cache. No stale-key fallback on failure.
// Injected fetchers used by tests are isolated from the real Worker cache.
const keyCaches=new WeakMap();
const KEY_TTL_MS=5*60*1000;
async function lookupSigningKey(issuer,kid,fetcher){
 let cache=keyCaches.get(fetcher);
 if(!cache){cache=new Map();keyCaches.set(fetcher,cache);}
 const cached=cache.get(issuer);
 if(cached&&cached.until>Date.now()){
  const key=cached.keys.find(k=>k.kid===kid);
  if(key)return {key};
 }
 let response;
 try{
  // Explicit manual redirect handling prevents credential or trust redirection.
  // Request is anonymous: never forward inbound headers or service credentials.
  response=await fetcher(issuer+"/cdn-cgi/access/certs",{method:"GET",redirect:"manual",headers:{Accept:"application/json"},signal:AbortSignal.timeout(10000)});
 }catch{return {reason:"key-network-failed"};}
 if(response.status>=300&&response.status<400)return {reason:"key-redirect-blocked"};
 if(!response.ok)return {reason:"key-http-"+response.status};
 let keys;
 try{
  const body=await response.text();
  if(body.length>262144)return {reason:"key-response-invalid"};
  ({keys}=JSON.parse(body));
  if(!Array.isArray(keys)||!keys.length||keys.length>32)return {reason:keys?.length===0?"key-not-found":"key-response-invalid"};
  if(!keys.every(k=>k&&k.kty==="RSA"&&typeof k.kid==="string"&&typeof k.n==="string"&&typeof k.e==="string"))return {reason:"key-response-invalid"};
  if(new Set(keys.map(k=>k.kid)).size!==keys.length)return {reason:"key-response-invalid"};
 }catch{return {reason:"key-response-invalid"};}
 // Unknown key IDs force a refresh, even if a cached set has not expired.
 // Only retain successful, validated public key sets.
 if(cache.size>=8&&!cache.has(issuer))cache.delete(cache.keys().next().value);
 cache.set(issuer,{keys,until:Date.now()+KEY_TTL_MS});
 const key=keys.find(k=>k.kid===kid);
 return key?{key}:{reason:"key-not-found"};
}
// Return fixed reason codes only; never expose JWT contents, keys, claims or exceptions.
export async function corpusAccessResult(request,env,fetcher=fetch,now=Date.now()/1000){
 const issuer=env.FACTORY_ACCESS_ISSUER,aud=env.FACTORY_ACCESS_AUD;
 if(typeof issuer!=="string"||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||typeof aud!=="string"||!aud)return "configuration";
 const token=request.headers.get("Cf-Access-Jwt-Assertion");
 if(!token)return "missing-assertion";
 if(token.length>16384)return "malformed-assertion";
 let header,claims,h,p,s;
 try{
  const parts=token.split(".");if(parts.length!==3)return "malformed-assertion";
  [h,p,s]=parts;header=json(h);claims=json(p);
  if(!header||!claims||typeof header!=="object"||typeof claims!=="object")return "malformed-assertion";
 }catch{return "malformed-assertion";}
 if(header.alg!=="RS256"||typeof header.kid!=="string")return "algorithm-or-key-id";
 if(claims.iss!==issuer)return "issuer-mismatch";
 // JWT aud may be a single string or an array of strings. Never accept substrings or coercion.
 const audiences=typeof claims.aud==="string"?[claims.aud]:claims.aud;
 if(!Array.isArray(audiences)||!audiences.every(value=>typeof value==="string")||!audiences.includes(aud))return "audience-mismatch";
 if(!Number.isFinite(claims.exp)||claims.exp<=now)return "expiry-invalid";
 if(!Number.isFinite(claims.iat)||claims.iat>now+60)return "issued-at-invalid";
 if(claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now))return "not-before-invalid";
 const lookup=await lookupSigningKey(issuer,header.kid,fetcher);
 if(!lookup.key)return lookup.reason;
 const key=lookup.key;
 try{
  const imported=await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  return await crypto.subtle.verify("RSASSA-PKCS1-v1_5",imported,decode(s),new TextEncoder().encode(h+"."+p))?"ok":"signature-invalid";
 }catch{return "signature-check-failed";}
}
export async function verifyCorpusAccess(request,env,fetcher=fetch,now=Date.now()/1000){
 return (await corpusAccessResult(request,env,fetcher,now))==="ok";
}
export function validManifest(m){
 return m?.schemaVersion===1&&m.corpusRevision===REVISION&&m.status==="candidate-only"&&m.executionEnabled===false&&Object.keys(m.vehicles||{}).length===2&&VEHICLES.every(v=>{
  const files=m.vehicles[v]?.files;
  return Array.isArray(files)&&files.length>0&&new Set(files.map(f=>f.path)).size===files.length&&files.every(f=>typeof f.path==="string"&&FILE.test(f.path)&&/^[a-f0-9]{64}$/.test(f.sha256)&&Number.isSafeInteger(f.bytes)&&f.bytes>0);
 });
}
export async function serveFactoryCorpus(request,env,{authorize=verifyCorpusAccess}={}){
 if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers:{...HEADERS,Allow:"GET, HEAD"}});
 const hostname=new URL(request.url).hostname;
 const previewHost=hostname==="motornote-preview.phillipstg.workers.dev"||hostname==="preview-v22-factory-intelligence-claude-manual.phillipstg.workers.dev"||/^[a-f0-9]{8}-claude-manual\.phillipstg\.workers\.dev$/.test(hostname);
 const diagnostic=env.FACTORY_ACCESS_DIAGNOSTICS==="true"&&previewHost;
 const build=diagnostic&&typeof env.FACTORY_BUILD_ID==="string"&&/^[a-f0-9]{40}$/.test(env.FACTORY_BUILD_ID)?env.FACTORY_BUILD_ID:null;
 // Identity contains no corpus or credentials; the outer Access gate still applies.
 if(new URL(request.url).pathname==="/api/factory-corpus/build")return build?new Response(null,{status:204,headers:{...HEADERS,"x-motornote-corpus-build":build,"x-motornote-corpus-implementation":"jwks-v2"}}):fail(404);
 const result=authorize===verifyCorpusAccess?await corpusAccessResult(request,env):(await authorize(request,env)?"ok":"denied");
 if(result!=="ok"){
  // Only an explicitly enabled preview version emits a bounded reason code.
  return new Response(null,{status:403,headers:diagnostic?{...HEADERS,"x-motornote-corpus-auth":result,...(build?{"x-motornote-corpus-build":build,"x-motornote-corpus-implementation":"jwks-v2"}:{})}:HEADERS});
 }
 const path=new URL(request.url).pathname.slice("/api/factory-corpus/".length);
 const parts=path.split("/");
 const manifestRequest=path==="manifest.json";
 if(!manifestRequest&&(parts.length!==2||!VEHICLES.includes(parts[0])||!FILE.test(parts[1])))return fail(404);
 try{
  const obj=await env.MANUALS.get(PREFIX+"manifest.json");
  if(!obj||obj.size>1024*1024)return fail(503);
  const bytes=await obj.arrayBuffer(),m=JSON.parse(new TextDecoder().decode(bytes));
  if(!validManifest(m))return fail(503);
  if(manifestRequest)return new Response(request.method==="HEAD"?null:bytes,{headers:HEADERS});
  const entry=m.vehicles[parts[0]].files.find(f=>f.path===parts[1]);
  if(!entry)return fail(404);
  const data=await env.MANUALS.get(PREFIX+path);
  // Keep memory bounded; oversized shards need a separate streaming verification design.
  if(!data||data.size!==entry.bytes||entry.bytes>32*1024*1024)return fail(503);
  const body=await data.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",body)),x=>x.toString(16).padStart(2,"0")).join("");
  if(body.byteLength!==entry.bytes||hash!==entry.sha256)return fail(503);
  return new Response(request.method==="HEAD"?null:body,{headers:HEADERS});
 }catch{return fail(503);}
}
