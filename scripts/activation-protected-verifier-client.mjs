// CI fallback only when direct R2 read authorization is unavailable.
// Uses a separately approved, preprovisioned exact-host read-only verifier.
import {createHash,randomBytes} from "node:crypto";
const SHA=/^[a-f0-9]{64}$/,sha=x=>createHash("sha256").update(x).digest("hex"),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),fail=code=>{throw Error(code);};
export function verifyVerifierBindings(bindings,job){
 if(!Array.isArray(bindings)||new Set(bindings.map(b=>b.name)).size!==bindings.length)return fail("activation-verifier-bindings-unverified");
 const map=new Map(bindings.map(b=>[b.name,b])),plain=(name,value)=>map.get(name)?.type==="plain_text"&&map.get(name).text===value,secret=name=>map.get(name)?.type==="secret_text";
 const origin="https://motornote-activate-"+job.nonce+"-claude-manual.phillipstg.workers.dev",expiry=Number(map.get("VERIFIER_EXPIRES_AT")?.text),revision=Number(map.get("VERIFIER_REVISION")?.text);
 const names=["VERIFIER_BUILD_SHA","VERIFIER_NONCE","VERIFIER_ORIGIN","VERIFIER_EXPIRES_AT","VERIFIER_REVISION","SOURCE","DESTINATION","FACTORY_ACCESS_ISSUER","FACTORY_ACCESS_AUD","FACTORY_ACCESS_DIAGNOSTICS","VERIFIER_TOKEN_SHA256","VERIFIER_ATTESTATION_KEY","VERIFIER_APPROVAL_SHA256","VERIFIER_RECEIPT_SHA256","VERIFIER_HEAD_SHA256"];
 if([...map.keys()].some(k=>!names.includes(k))||!plain("VERIFIER_BUILD_SHA",job.sha)||!plain("VERIFIER_NONCE",job.nonce)||!plain("VERIFIER_ORIGIN",origin)||!Number.isSafeInteger(expiry)||expiry<=Date.now()||expiry>Date.now()+24*3600000||!plain("VERIFIER_EXPIRES_AT",String(expiry))||!Number.isSafeInteger(revision)||revision<1||!plain("VERIFIER_REVISION",String(revision))||
 map.get("SOURCE")?.type!=="r2_bucket"||map.get("SOURCE").bucket_name!=="motornote-backups-preview"||map.get("DESTINATION")?.type!=="r2_bucket"||map.get("DESTINATION").bucket_name!=="motornote-backups"||
 !["VERIFIER_TOKEN_SHA256","VERIFIER_ATTESTATION_KEY","VERIFIER_APPROVAL_SHA256","VERIFIER_RECEIPT_SHA256","VERIFIER_HEAD_SHA256"].every(secret)||
 !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(map.get("FACTORY_ACCESS_ISSUER")?.text||"")||!SHA.test(map.get("FACTORY_ACCESS_AUD")?.text||""))return fail("activation-verifier-bindings-unverified");
 return {origin,revision};
}
const identity=v=>({reviewedSha:v.reviewedSha,nonce:v.nonce,revision:v.revision,headSha256:v.headSha256,receiptSha256:v.receiptSha256,approvalSha256:v.approvalSha256});
export function verifyReady(v,job,revision){
 if(v?.status!=="verifier-ready"||v.reviewedSha!==job.sha||v.nonce!==job.nonce||v.revision!==revision||v.productionActivationAuthorized!==false||!["headSha256","receiptSha256","approvalSha256"].every(k=>SHA.test(v[k]||""))||!Number.isSafeInteger(v.checks)||v.checks<5||v.checks>45)return fail("activation-verifier-response-unverified");return identity(v);
}
export function verifyFinished(v,ready,priorProof){
 if(v?.status!=="activation-evidence-verified"||!same(identity(v),ready)||v.productionActivationAuthorized!==false||v.audit?.status!=="server-copy-verified"||v.audit.revision!==ready.revision||v.audit.receipts!==ready.revision||v.audit.sourceHeadSha256!==ready.headSha256||v.audit.destinationHeadSha256!==ready.headSha256||v.audit.sourceRetained!==true||v.audit.destinationDeviceReviewRequired!==true||!same(v.proof,{receiptSha256:ready.receiptSha256,approvalSha256:ready.approvalSha256,revision:ready.revision})||priorProof&&!same(v.proof,priorProof))return fail("activation-verifier-response-unverified");
 return {audit:v.audit,proof:v.proof};
}
export async function verifyViaProtectedWorker({job,env=process.env,priorProof=null,fetcher=fetch}={}){
 if(!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID||"")||!env.CLOUDFLARE_API_TOKEN)return fail("activation-verifier-credentials-unavailable");
 const accessId=env.MOTORNOTE_ACCESS_CLIENT_ID||env.MOTORNOTE_PRODUCTION_ACCESS_CLIENT_ID,accessSecret=env.MOTORNOTE_ACCESS_CLIENT_SECRET||env.MOTORNOTE_PRODUCTION_ACCESS_CLIENT_SECRET;
 if(!accessId||!accessSecret||!!env.MOTORNOTE_ACCESS_CLIENT_ID!==!!env.MOTORNOTE_ACCESS_CLIENT_SECRET)return fail("activation-verifier-credentials-unavailable");
 const name="motornote-activate-"+job.nonce+"-claude-manual",base="https://api.cloudflare.com/client/v4/accounts/"+env.CLOUDFLARE_ACCOUNT_ID+"/workers/scripts/"+name;
 const api=async(path,body)=>{try{const r=await fetcher(base+path,{method:body?"PUT":"GET",headers:{Authorization:"Bearer "+env.CLOUDFLARE_API_TOKEN,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(90000)});const v=await r.json();if(!r.ok||v.success!==true)return fail("activation-verifier-api-unavailable");return v.result;}catch{return fail("activation-verifier-api-unavailable");}};
 const {origin,revision}=verifyVerifierBindings((await api("/settings")).bindings,job);
 const anon=await fetcher(origin+"/verify",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},body:"{}",redirect:"manual",signal:AbortSignal.timeout(30000)});
 if(![302,303,307,308,401,403].includes(anon.status))return fail("activation-verifier-access-unverified");
 const bearer=randomBytes(32).toString("hex"),rotate=hash=>api("/secrets",{name:"VERIFIER_TOKEN_SHA256",text:hash,type:"secret_text"});
 let attempted=false;
 const call=async(step,payload={})=>{let r;try{r=await fetcher(origin+"/verify",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Authorization:"Bearer "+bearer,"CF-Access-Client-Id":accessId,"CF-Access-Client-Secret":accessSecret},body:JSON.stringify({reviewedSha:job.sha,nonce:job.nonce,step,...payload}),redirect:"manual",signal:AbortSignal.timeout(90000)});}catch{return fail("activation-verifier-request-blocked");}if([302,303,307,308,401,403].includes(r.status))return fail("activation-verifier-auth-denied");let v;try{v=await r.json();}catch{return fail("activation-verifier-request-blocked");}if(!r.ok){if(r.status===409&&v.status==="verifier-blocked"&&["approval","receipt","metadata","checksum","history","recovery-history","attestations"].includes(v.stage))return fail("activation-verifier-"+v.stage+"-blocked");return fail("activation-verifier-request-blocked");}return v;};
 try{attempted=true;await rotate(sha(bearer));verifyVerifierBindings((await api("/settings")).bindings,job);
  let v;for(let i=0;i<12;i++){try{v=await call("status");break;}catch(e){if(i===11||!["activation-verifier-auth-denied","activation-verifier-request-blocked"].includes(e.message))throw e;await new Promise(r=>setTimeout(r,5000));}}
  const ready=verifyReady(v,job,revision),proofs=[];
  for(let i=0;i<v.checks;i++){
   const p=await call("check",{index:i});
   if(p.status!=="check-verified"||p.index!==i||p.productionActivationAuthorized!==false||!same(identity(p),ready)||!SHA.test(p.signature||"")||!(p.prefix===null||SHA.test(p.prefix||"")))return fail("activation-verifier-response-unverified");
   proofs.push({index:i,prefix:p.prefix,signature:p.signature});
  }
  return verifyFinished(await call("finish",{proofs}),ready,priorProof);
 }finally{if(attempted){try{await rotate(sha(randomBytes(32).toString("hex")));}catch{throw Error("activation-verifier-token-revocation-unverified");}}}
}
