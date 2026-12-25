// CI operator only: no deploy, R2 mutate credentials, or private plan in git.
// The approved plan is sealed in encrypted temporary Worker bindings.
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {randomBytes,createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
const REPO="5cxxpb2yrr-ui/claude-manual",OWNER="5cxxpb2yrr-ui";
const TOKEN_BINDING="FORWARD_OPERATOR_TOKEN_SHA256";
const sha=s=>createHash("sha256").update(s).digest("hex");
const reject=()=>{throw Error("Forward operator guard rejected");};
export function parseForwardRef({repository,actor,owner,eventName,event,sha:commit,ref}={}){
 if(repository!==REPO||actor!==OWNER||owner!==OWNER||eventName!=="create"||event?.ref_type!=="branch"||event?.repository?.full_name!==REPO)return reject();
 const m=/^forward-copy\/([a-f0-9]{40})\/([a-f0-9]{16,32})$/.exec(event.ref||"");
 if(!m||commit!==m[1]||ref!=="refs/heads/"+event.ref)return reject();
 return {sha:m[1],nonce:m[2],ref:event.ref,worker:"motornote-forward-"+m[2]+"-claude-manual",origin:"https://motornote-forward-"+m[2]+"-claude-manual.phillipstg.workers.dev"};
}
export function verifyOperatorBindings(bindings,job){
 if(!Array.isArray(bindings)||new Set(bindings.map(b=>b.name)).size!==bindings.length)return reject();
 const map=new Map(bindings.map(b=>[b.name,b]));
 const text=(name,value)=>map.get(name)?.type==="plain_text"&&map.get(name).text===value;
 const secret=name=>map.get(name)?.type==="secret_text";
 if(!text("OPERATOR_BUILD_SHA",job.sha)||!text("OPERATOR_NONCE",job.nonce)||!text("OPERATOR_ORIGIN",job.origin)||
    map.get("SOURCE")?.type!=="r2_bucket"||map.get("SOURCE").bucket_name!=="motornote-backups-preview"||
    map.get("DESTINATION")?.type!=="r2_bucket"||map.get("DESTINATION").bucket_name!=="motornote-backups"||
    !secret(TOKEN_BINDING)||!secret("FORWARD_APPROVAL_SHA256"))return reject();
 const expiry=Number(map.get("OPERATOR_EXPIRES_AT")?.text);
 if(!Number.isSafeInteger(expiry)||expiry<=Date.now()||expiry>Date.now()+24*60*60*1000||!text("OPERATOR_EXPIRES_AT",String(expiry)))return reject();
 const count=Number(map.get("FORWARD_PLAN_PART_COUNT")?.text);
 if(!Number.isSafeInteger(count)||count<1||count>16||!text("FORWARD_PLAN_PART_COUNT",String(count)))return reject();
 const allowed=new Set(["OPERATOR_BUILD_SHA","OPERATOR_NONCE","OPERATOR_ORIGIN","OPERATOR_EXPIRES_AT","SOURCE","DESTINATION","FORWARD_PLAN_PART_COUNT","FORWARD_APPROVAL_SHA256",TOKEN_BINDING,"FACTORY_ACCESS_ISSUER","FACTORY_ACCESS_AUD","FACTORY_ACCESS_DIAGNOSTICS"]);
 for(let i=0;i<count;i++){if(!secret("FORWARD_PLAN_PART_"+i))return reject();allowed.add("FORWARD_PLAN_PART_"+i);}
 if([...map.keys()].some(k=>!allowed.has(k)))return reject();
 if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(map.get("FACTORY_ACCESS_ISSUER")?.text||"")||!/^[a-f0-9]{64}$/.test(map.get("FACTORY_ACCESS_AUD")?.text||""))return reject();
 return true;
}
export function verifyReadyReceipt(r,job){
 if(r?.status!=="operator-ready"||r.reviewedSha!==job.sha||r.nonce!==job.nonce||r.productionActivationAuthorized!==false||
 !Number.isSafeInteger(r.sourceRevision)||!Number.isSafeInteger(r.destinationRevision)||r.sourceRevision<=r.destinationRevision||
 !Array.isArray(r.copyIndices)||r.copyIndices.length>40||new Set(r.copyIndices).size!==r.copyIndices.length||
 !r.copyIndices.every(i=>Number.isSafeInteger(i)&&i>=0&&i<40))return reject();
 return r;
}
function assertPinned(job){
 const read=(...args)=>execFileSync("git",args,{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
 if(read("rev-parse","HEAD")!==job.sha)return reject();
 const main=read("ls-remote","--exit-code","origin","refs/heads/main"),created=read("ls-remote","--exit-code","origin","refs/heads/"+job.ref);
 if(main!==job.sha+"\trefs/heads/main"||created!==job.sha+"\trefs/heads/"+job.ref)return reject();
}
async function run(){
 const env=process.env,event=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,"utf8")),job=parseForwardRef({repository:env.GITHUB_REPOSITORY,actor:env.GITHUB_ACTOR,owner:env.GITHUB_REPOSITORY_OWNER,eventName:env.GITHUB_EVENT_NAME,event,sha:env.GITHUB_SHA,ref:env.GITHUB_REF});
 assertPinned(job);
 if(!/^[a-f0-9]{32}$/.test(env.CLOUDFLARE_ACCOUNT_ID||"")||!env.CLOUDFLARE_API_TOKEN||!env.MOTORNOTE_ACCESS_CLIENT_ID||!env.MOTORNOTE_ACCESS_CLIENT_SECRET)return reject();
 const base="https://api.cloudflare.com/client/v4/accounts/"+env.CLOUDFLARE_ACCOUNT_ID+"/workers/scripts/"+job.worker;
 const api=async(path,body)=>{
  const r=await fetch(base+path,{method:body?"PUT":"GET",headers:{Authorization:"Bearer "+env.CLOUDFLARE_API_TOKEN,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(90000)});
  const value=await r.json();if(!r.ok||value.success!==true)throw Error("Cloudflare operator API refused");return value.result;
 };
 // The root provisioned exact reviewed code separately and bound this
 // build/nonce; verify temporary Worker name, exact two R2 buckets, secret
 // binding names, and absence of any unrelated binding before token update.
 verifyOperatorBindings((await api("/settings")).bindings,job);
 const anonymous=await fetch(job.origin+"/sealed-step",{method:"POST",headers:{"Content-Type":"application/json",Origin:job.origin},body:"{}",redirect:"manual",signal:AbortSignal.timeout(30000)});
 if(![302,303,307,308,401,403].includes(anonymous.status))throw Error("Protected operator anonymous denial unverified");
 const bearer=randomBytes(32).toString("hex");
 const putHash=async hash=>api("/secrets",{name:TOKEN_BINDING,text:hash,type:"secret_text"});
 const call=async(step,index)=>{
  const body={reviewedSha:job.sha,nonce:job.nonce,step,...(index===undefined?{}:{index})};
  const r=await fetch(job.origin+"/sealed-step",{method:"POST",headers:{"Content-Type":"application/json",Origin:job.origin,Authorization:"Bearer "+bearer,"CF-Access-Client-Id":env.MOTORNOTE_ACCESS_CLIENT_ID,"CF-Access-Client-Secret":env.MOTORNOTE_ACCESS_CLIENT_SECRET},body:JSON.stringify(body),redirect:"manual",signal:AbortSignal.timeout(180000)});
  if(!r.ok)throw Error("Operator step blocked: "+step+" HTTP "+r.status);
  const v=await r.json();
  if(v?.reviewedSha!==job.sha||v?.nonce!==job.nonce||v?.productionActivationAuthorized!==false)throw Error("Operator receipt identity mismatch");
  return v;
 };
 let tokenAttempted=false,published=false;
 try{
  assertPinned(job);tokenAttempted=true;await putHash(sha(bearer));verifyOperatorBindings((await api("/settings")).bindings,job);
  // Read-only preflight may wait for secret propagation; mutating actions
  // are never retried here. A lost publish response needs independent audit.
  let ready=null;
  for(let i=0;i<12;i++){try{ready=verifyReadyReceipt(await call("status"),job);break;}catch{if(i===11)throw Error("Sealed operator authorization unavailable");await new Promise(r=>setTimeout(r,5000));}}
  if((await call("retain")).status!=="rollback-retained")throw Error("Rollback retention not verified");
  console.log("Exact predecessor retained; no head publication yet.");
  for(const [n,index] of ready.copyIndices.entries()){
   const r=await call("copy",index);if(r.status!=="immutable-verified"||r.index!==index)throw Error("Immutable copy receipt mismatch");
   console.log("Immutable object verified "+(n+1)+"/"+ready.copyIndices.length);
  }
  assertPinned(job);
  const result=await call("publish");
  if(result.status!=="head-published-review-required"||result.revision!==ready.sourceRevision)throw Error("Head publication requires independent audit");
  published=true;
  console.log("Exact head published last. Independent post-copy review required; production synchronization remains disabled.");
 }finally{
  if(tokenAttempted){
   // No bearer is printed, stored, or returned. Rotate to an unknown random
   // value so the temporary endpoint is locked until reviewed cleanup.
   try{await putHash(sha(randomBytes(32).toString("hex")));console.log("Temporary invocation bearer revoked; retain Worker until independent review.");}
   catch{throw Error("Operator token revocation unverified; remove temporary Worker safely before any further action.");}
  }
 }
 if(!published)throw Error("Forward publication unverified");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 run().catch(e=>{const msg=String(e.message||"");const safe=/^(Forward operator guard rejected|Cloudflare operator API refused|Protected operator anonymous denial unverified|Operator step blocked: (status|retain|copy|publish) HTTP \d{3}|Operator receipt identity mismatch|Sealed operator authorization unavailable|Rollback retention not verified|Immutable copy receipt mismatch|Head publication requires independent audit|Operator token revocation unverified; remove temporary Worker safely before any further action\.|Forward publication unverified)$/.test(msg)?msg:"Private forward operator stopped; independent review required.";console.error(safe);process.exitCode=1;});
}
