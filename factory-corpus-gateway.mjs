// Candidate corpus gateway. Disabled until an Access issuer and audience are configured.
export const REVISION="50a60feab004afb5984d48ce4d27bec05e752186";
export const PREFIX="knowledge/v22/candidates/"+REVISION+"/46787352186-1/";
const VEHICLES=["scion-xb","subaru-crosstrek"];
const FILE=/^(?:evidence-\d{4}|table-alias-candidates|component-scope-index|source-warnings|relationship-validation|relationship-candidates|dtc-index)\.json$/;
const HEADERS={"content-type":"application/json; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin"};
const fail=(status)=>new Response(null,{status,headers:HEADERS});
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));
const json=s=>JSON.parse(new TextDecoder().decode(decode(s)));
export async function verifyCorpusAccess(request,env,fetcher=fetch,now=Date.now()/1000){
 const issuer=env.FACTORY_ACCESS_ISSUER,aud=env.FACTORY_ACCESS_AUD;
 if(typeof issuer!=="string"||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||typeof aud!=="string"||!aud)return false;
 const token=request.headers.get("Cf-Access-Jwt-Assertion");
 if(!token||token.length>16384)return false;
 try{
  const parts=token.split(".");if(parts.length!==3)return false;
  const [h,p,s]=parts,header=json(h),claims=json(p);
  if(header.alg!=="RS256"||typeof header.kid!=="string"||claims.iss!==issuer||!Array.isArray(claims.aud)||!claims.aud.includes(aud)||!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.iat)||claims.iat>now+60||(claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now)))return false;
  const response=await fetcher(issuer+"/cdn-cgi/access/certs",{redirect:"error"});
  if(!response.ok)return false;
  const {keys}=await response.json();
  const key=keys.find(k=>k.kid===header.kid&&k.kty==="RSA");
  if(!key)return false;
  const imported=await crypto.subtle.importKey("jwk",key,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  return await crypto.subtle.verify("RSASSA-PKCS1-v1_5",imported,decode(s),new TextEncoder().encode(h+"."+p));
 }catch{return false;}
}
export function validManifest(m){
 return m?.schemaVersion===1&&m.corpusRevision===REVISION&&m.status==="candidate-only"&&m.executionEnabled===false&&Object.keys(m.vehicles||{}).length===2&&VEHICLES.every(v=>{
  const files=m.vehicles[v]?.files;
  return Array.isArray(files)&&files.length>0&&new Set(files.map(f=>f.path)).size===files.length&&files.every(f=>typeof f.path==="string"&&FILE.test(f.path)&&/^[a-f0-9]{64}$/.test(f.sha256)&&Number.isSafeInteger(f.bytes)&&f.bytes>0);
 });
}
export async function serveFactoryCorpus(request,env,{authorize=verifyCorpusAccess}={}){
 if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers:{...HEADERS,Allow:"GET, HEAD"}});
 if(!await authorize(request,env))return fail(403);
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
