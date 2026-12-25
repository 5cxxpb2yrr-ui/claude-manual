// Deliberately not referenced by any Wrangler configuration or production app.
// Temporary, explicitly authorized operator only. Existing Access wildcard
// protection AND a one-time operator bearer secret are mandatory.
import {verifyCorpusAccess} from "../factory-corpus-gateway.mjs";
import {executeForwardCopy} from "../garage-sync-forward-operator.mjs";
import {executeForwardStep} from "../garage-sync-forward-bounded.mjs";
const HASH=/^[a-f0-9]{64}$/;
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
const eq=(a,b)=>{if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let result=0;for(let i=0;i<a.length;i++)result|=a.charCodeAt(i)^b.charCodeAt(i);return result===0;};
const reply=(status,value)=>new Response(JSON.stringify(value),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
async function readBounded(request){
 const max=64*1024,d=request.headers.get("content-length");
 if(d!==null&&(!/^\d+$/.test(d)||Number(d)>max))throw Error("size");
 const reader=request.body?.getReader();if(!reader)throw Error("body");
 const out=new Uint8Array(max);let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;if(size+value.byteLength>max){await reader.cancel();throw Error("size");}out.set(value,size);size+=value.byteLength;}}
 finally{reader.releaseLock();}
 if(!size||d!==null&&Number(d)!==size)throw Error("body");
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(out.subarray(0,size)));
}
export async function serveForwardOperator(request,env,{authenticate=verifyCorpusAccess,execute=executeForwardCopy,executeStep=executeForwardStep}={}){
 const url=new URL(request.url);
 const origin=env.OPERATOR_ORIGIN,approvalHash=env.FORWARD_APPROVAL_SHA256,tokenHash=env.FORWARD_OPERATOR_TOKEN_SHA256;
 if(typeof origin!=="string"||!/^https:\/\/motornote-forward-[a-z0-9-]+-claude-manual\.phillipstg\.workers\.dev$/.test(origin)||
  !HASH.test(approvalHash||"")||!HASH.test(tokenHash||"")||!env.SOURCE||!env.DESTINATION)return reply(503,{error:"Operator unavailable."});
 const sealed=typeof env.OPERATOR_BUILD_SHA==="string";
 const paths=sealed?["/sealed-step"]:["/execute","/step"];
 if(url.origin!==origin||!paths.includes(url.pathname)||request.method!=="POST"||request.headers.get("origin")!==origin||request.headers.get("sec-fetch-site")==="cross-site")return reply(404,{error:"Not found."});
 if(!await authenticate(request,env))return reply(403,{error:"Access authorization required."});
 const token=request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 if(!token||!eq(await sha(new TextEncoder().encode(token)),tokenHash))return reply(403,{error:"Operator authorization required."});
 if(!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")||""))return reply(415,{error:"Private JSON plan required."});
 let input;try{
  const requestInput=await readBounded(request);
  if(sealed){
   const build=env.OPERATOR_BUILD_SHA,nonce=env.OPERATOR_NONCE,count=Number(env.FORWARD_PLAN_PART_COUNT),expires=Number(env.OPERATOR_EXPIRES_AT);
   if(!/^[a-f0-9]{40}$/.test(build)||! /^[a-f0-9]{16,32}$/.test(nonce||"")||
      origin!=="https://motornote-forward-"+nonce+"-claude-manual.phillipstg.workers.dev"||
      !Number.isSafeInteger(expires)||expires<=Date.now()||expires>Date.now()+24*60*60*1000||String(expires)!==env.OPERATOR_EXPIRES_AT||
      !Number.isSafeInteger(count)||count<1||count>16||String(count)!==env.FORWARD_PLAN_PART_COUNT||
      requestInput.reviewedSha!==build||requestInput.nonce!==nonce||
      !["status","retain","copy","publish"].includes(requestInput.step)||
      Object.keys(requestInput).some(k=>!["reviewedSha","nonce","step","index"].includes(k))||
      (requestInput.step==="copy"?!Number.isSafeInteger(requestInput.index):Object.hasOwn(requestInput,"index")))throw Error("sealed request identity");
   let planText="";
   for(let i=0;i<count;i++){const part=env["FORWARD_PLAN_PART_"+i];if(typeof part!=="string"||!part.length||new TextEncoder().encode(part).length>4096)throw Error("sealed plan unavailable");planText+=part;}
   if(new TextEncoder().encode(planText).length>64*1024)throw Error("sealed plan too large");
   const privatePlan=JSON.parse(planText);
   input={...privatePlan,step:requestInput.step,index:requestInput.index};
  }else input=requestInput;
 }catch{return reply(400,{error:"Invalid operator plan."});}
 if(!HASH.test(input?.owner||"")||!eq(input?.approval?.authorizationSha256,approvalHash))return reply(403,{error:"Plan not authorized."});
 // Source interface has no put/delete methods. Destination permits only
 // content-addressed immutable writes, the exact private rollback key, and
 // a native CAS on the one expected owner head. No other R2 operation is exposed.
 const owner=input.owner,headKey="sync-revisions/v1/"+owner+"/head.json",recovery=input.plan?.retainOldHeadAt;
 const allowImmutable=new Set(input.plan?.immutable?.filter(row=>row.key==="v1/"+owner+"/"+row.sha256||row.key==="sync-attachments/v1/"+owner+"/"+row.sha256).map(row=>row.key)||[]);
 if(recovery!=="migration-recovery/v1/"+owner+"/"+input.plan?.destinationHead?.sha256+".json")return reply(400,{error:"Invalid recovery identity."});
 const source={get:key=>env.SOURCE.get(key),head:key=>env.SOURCE.head(key),list:opts=>env.SOURCE.list(opts)};
 const destination={get:key=>env.DESTINATION.get(key),head:key=>env.DESTINATION.head(key),put:(key,bytes,options)=>{
  const condition=options?.onlyIf;
  if(key===headKey){if(!condition?.etagMatches||condition.etagMatches!==input.plan.destinationHead.etag||condition.etagDoesNotMatch!==undefined)throw Error("Head CAS required");}
  else if(!(key===recovery||allowImmutable.has(key))||condition?.etagDoesNotMatch!=="*"||condition.etagMatches!==undefined)throw Error("Create-only immutable write required");
  return env.DESTINATION.put(key,bytes,options);
 }};
 try{
  const result=await (url.pathname==="/execute"?execute:executeStep)({...input,source,destination});
  const safeResult=sealed?{...result,reviewedSha:env.OPERATOR_BUILD_SHA,nonce:env.OPERATOR_NONCE}:result;
  return reply(["operator-ready","forward-copy-verified","rollback-retained","immutable-verified","head-published-review-required"].includes(result.status)?200:409,safeResult);
 }catch{return reply(502,{error:"Operator outcome requires independent verification."});}
}
export default {fetch:(request,env)=>serveForwardOperator(request,env)};
