// Temporary read-only protected activation verifier. No put/delete method,
// arbitrary object key, public content, or production activation endpoint.
import {verifyCorpusAccess} from "../factory-corpus-gateway.mjs";
import {approvalCheck,validateActivationEnvelope,verifyActivationMetadata,validateHead,SOURCE,DEST,MAX_RECEIPT,MAX_HEAD,MAX_OBJECT} from "../garage-activation-evidence.mjs";
const HASH=/^[a-f0-9]{64}$/,enc=new TextEncoder(),hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const sha=async b=>hex(await crypto.subtle.digest("SHA-256",b));
const equal=(a,b)=>{if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length)return false;let r=0;for(let i=0;i<a.length;i++)r|=a.charCodeAt(i)^b.charCodeAt(i);return r===0;};
const reply=(status,v)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json","cache-control":"private, no-store","x-content-type-options":"nosniff"}});
const parse=b=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(b));
async function body(req){let reader=req.body?.getReader();if(!reader)throw Error("body");let n=0,parts=[];try{while(true){let {done,value}=await reader.read();if(done)break;n+=value.length;if(n>32*1024){await reader.cancel();throw Error("size");}parts.push(value);}}finally{reader.releaseLock();}let bytes=new Uint8Array(n),i=0;for(const v of parts){bytes.set(v,i);i+=v.length;}return parse(bytes);}
function adapter(env){const bucket=name=>name===SOURCE?env.SOURCE:name===DEST?env.DESTINATION:null;
 return {read:async(name,key,max,expected)=>{
  const object=await bucket(name)?.get(key);if(!object||!Number.isSafeInteger(object.size)||object.size<1||object.size>max||expected&&(object.etag!==expected.etag||object.size!==expected.bytes))throw Error("object moved");
  const bytes=new Uint8Array(await object.arrayBuffer());if(bytes.length!==object.size)throw Error("object truncated");return bytes;
 },list:async(name,prefix)=>{const r=await bucket(name)?.list({prefix,limit:1000});if(!r||r.truncated||!Array.isArray(r.objects))throw Error("incomplete list");return r.objects.map(x=>({key:x.key,bytes:x.size,etag:x.etag}));}};
}
export async function serveActivationVerifier(request,env,{authenticate=verifyCorpusAccess}={}){
 const nonce=env.VERIFIER_NONCE,build=env.VERIFIER_BUILD_SHA,origin=env.VERIFIER_ORIGIN,expires=Number(env.VERIFIER_EXPIRES_AT),revision=Number(env.VERIFIER_REVISION);
 if(!/^[a-f0-9]{16,32}$/.test(nonce||"")||!/^[a-f0-9]{40}$/.test(build||"")||origin!=="https://motornote-activate-"+nonce+"-claude-manual.phillipstg.workers.dev"||
 !Number.isSafeInteger(expires)||expires<=Date.now()||expires>Date.now()+24*3600000||!Number.isSafeInteger(revision)||revision<1||
 !["VERIFIER_APPROVAL_SHA256","VERIFIER_RECEIPT_SHA256","VERIFIER_HEAD_SHA256","VERIFIER_TOKEN_SHA256","VERIFIER_ATTESTATION_KEY"].every(k=>HASH.test(env[k]||""))||!env.SOURCE||!env.DESTINATION)return reply(503,{status:"verifier-unavailable"});
 const url=new URL(request.url);
 if(url.origin!==origin||url.pathname!=="/verify"||request.method!=="POST"||request.headers.get("origin")!==origin||request.headers.get("sec-fetch-site")==="cross-site")return reply(404,{status:"not-found"});
 if(!await authenticate(request,env))return reply(403,{status:"access-required"});
 const token=request.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];if(!token||!equal(await sha(enc.encode(token)),env.VERIFIER_TOKEN_SHA256))return reply(403,{status:"token-required"});
 let input;try{input=await body(request);if(input.reviewedSha!==build||input.nonce!==nonce||!["status","check","finish"].includes(input.step)||Object.keys(input).some(k=>!["reviewedSha","nonce","step","index","proofs"].includes(k)))throw Error("identity");}catch{return reply(400,{status:"request-rejected"});}
 let phase="approval";
 try{
  const {read,list}=adapter(env),markerKey="migration-activation/v1/"+nonce+"/approval.json",markerBytes=await read(DEST,markerKey,MAX_RECEIPT),markerSha=await sha(markerBytes);
  if(markerSha!==env.VERIFIER_APPROVAL_SHA256)throw Error("marker");
  const approval=approvalCheck(parse(markerBytes),{sha:build,nonce},Date.now());
  if(approval.receiptSha256!==env.VERIFIER_RECEIPT_SHA256||approval.expectedHeadSha256!==env.VERIFIER_HEAD_SHA256||approval.expectedRevision!==revision)throw Error("pin");
  phase="receipt";const receipt=await read(DEST,"migration-activation/v1/receipts/"+approval.receiptSha256+".json",MAX_RECEIPT);
  if(await sha(receipt)!==approval.receiptSha256)throw Error("receipt");
  const envelope=validateActivationEnvelope(parse(receipt),approval),{audit,v,recovery,required}=envelope;
  const checks=[{bucket:SOURCE,row:v.sourceHead,kind:"source-head"},{bucket:DEST,row:v.destinationHead,kind:"destination-head"},{bucket:DEST,row:recovery,kind:"recovery"},...required.flatMap(row=>[{bucket:SOURCE,row:{...row,etag:row.sourceEtag},kind:"original"},{bucket:DEST,row:{...row,etag:row.destinationEtag},kind:"original"}])];
  if(checks.length>45)throw Error("bounded checks");
  const base={reviewedSha:build,nonce,revision,headSha256:approval.expectedHeadSha256,receiptSha256:approval.receiptSha256,approvalSha256:markerSha};
  const secret=Uint8Array.from(env.VERIFIER_ATTESTATION_KEY.match(/../g),x=>parseInt(x,16)),hmac=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const sign=async(index,prefix)=>hex(await crypto.subtle.sign("HMAC",hmac,enc.encode(JSON.stringify({...base,index,prefix}))));
  if(input.step==="status"){
   phase="metadata";await verifyActivationMetadata(envelope,list);
   return reply(200,{status:"verifier-ready",...base,checks:checks.length,productionActivationAuthorized:false});
  }
  if(input.step==="check"){
   phase="checksum";const i=input.index;if(!Number.isSafeInteger(i)||i<0||i>=checks.length)throw Error("index");
   const {bucket,row,kind}=checks[i],bytes=await read(bucket,row.key,kind==="original"?MAX_OBJECT:MAX_HEAD,row);
   if(await sha(bytes)!==row.sha256)throw Error("checksum");
   let prefix=null;
   if(kind==="destination-head"){phase="history";const head=parse(bytes);validateHead(head,audit);prefix=await sha(enc.encode(JSON.stringify([head.history.slice(0,v.ancestorRevision),head.current.applied.slice(0,v.ancestorRevision)])));}
   if(kind==="recovery"){phase="recovery-history";const old=parse(bytes);if(old?.version!==1||old.current?.revision!==v.ancestorRevision||old.source?.snapshotId!==audit.baseline||!Array.isArray(old.history)||!Array.isArray(old.current.applied))throw Error("old");prefix=await sha(enc.encode(JSON.stringify([old.history,old.current.applied])));}
   return reply(200,{status:"check-verified",...base,index:i,prefix,signature:await sign(i,prefix),productionActivationAuthorized:false});
  }
  phase="attestations";if(!Array.isArray(input.proofs)||input.proofs.length!==checks.length)throw Error("missing checks");
  const seen=new Set(),prefixes=new Map();
  for(const p of input.proofs){if(!Number.isSafeInteger(p?.index)||p.index<0||p.index>=checks.length||seen.has(p.index)||!(p.prefix===null||HASH.test(p.prefix||""))||!equal(p.signature,await sign(p.index,p.prefix)))throw Error("forged check");seen.add(p.index);prefixes.set(p.index,p.prefix);}
  if(!HASH.test(prefixes.get(1)||"")||prefixes.get(1)!==prefixes.get(2))throw Error("recovery prefix");
  phase="metadata";await verifyActivationMetadata(envelope,list);
  const final=await read(DEST,markerKey,MAX_RECEIPT);if(await sha(final)!==markerSha)throw Error("marker moved");
  return reply(200,{status:"activation-evidence-verified",...base,audit,proof:{receiptSha256:approval.receiptSha256,approvalSha256:markerSha,revision},productionActivationAuthorized:false});
 }catch{return reply(409,{status:"verifier-blocked",stage:phase,productionActivationAuthorized:false});}
}
export default {fetch:(req,env)=>serveActivationVerifier(req,env)};
