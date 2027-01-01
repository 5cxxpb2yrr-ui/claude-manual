// Direct Workers asset/version stage-only transport. No deployments, routing, Access,
// sync, backup, or secret-value endpoints. CLI preparation is credential-free; a later
// approved owner-ref runner is required for actual stage. See reviewed-preview-reconciliation.md.
import {createHash} from "node:crypto";
import {readFileSync,readdirSync,lstatSync,realpathSync,writeFileSync} from "node:fs";
import {resolve,relative,sep,extname} from "node:path";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {fingerprint,stageReviewedCandidate} from "./prepare-reviewed-preview-reconciliation.mjs";
const fail=code=>{throw Error(code);},sha=x=>createHash("sha256").update(x).digest("hex"),SHA=/^[a-f0-9]{40}$/,HEX=/^[a-f0-9]{64}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_FILE=25*1024*1024,MAX_TOTAL=128*1024*1024,MAX_FILES=10000,MAX_BUCKET=128*1024*1024;
const generated=new Set(["garage-icon-180.png","garage-icon-192.png","garage-icon-512.png","garage-sw.js","receipt-ocr-v6/tesseract.min.js","receipt-ocr-v6/worker.min.js","receipt-ocr-v6/tesseract-core-lstm.wasm.js","receipt-ocr-v6/tesseract-core-lstm.wasm","receipt-ocr-v6/eng.traineddata.gz","receipt-ocr-v6/tesseract-js-LICENSE.txt","receipt-ocr-v6/tesseract-js-core-LICENSE.txt","receipt-ocr-v6/-tesseract-js-data-eng-LICENSE.txt","garage-ui-v1/garage.css","garage-ui-v1/alpine.min.js","garage-ui-v1/zxing.min.js","garage-ui-v1/tailwindcss-LICENSE.txt","garage-ui-v1/alpinejs-LICENSE.txt","garage-ui-v1/zxing-LICENSE.txt"]);
const MIME={".html":"text/html; charset=utf-8",".js":"application/javascript; charset=utf-8",".mjs":"application/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",".webmanifest":"application/manifest+json",".txt":"text/plain; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".gif":"image/gif",".webp":"image/webp",".ico":"image/x-icon",".wasm":"application/wasm",".gz":"application/gzip",".pdf":"application/pdf",".woff2":"font/woff2",".woff":"font/woff",".map":"application/json"};
function filePath(root,name){const p=resolve(root,name);if(!name||name.includes("\\")||name.split("/").some(x=>!x||x==="."||x==="..")||!p.startsWith(root+sep)||realpathSync(p)!==p||!lstatSync(p).isFile())fail("asset-path-unverified");return p;}
export function buildDirectAssetPlan(root,tracked){
 root=realpathSync(root);if(!Array.isArray(tracked)||new Set(tracked).size!==tracked.length)fail("tracked-assets-unverified");
 const allowed=new Set([...tracked,...generated]),found=[],walk=dir=>{
  for(const entry of readdirSync(dir,{withFileTypes:true})){
   if(entry.name.startsWith("."))fail("hidden-asset-unreviewed");
   const p=resolve(dir,entry.name);if(entry.isSymbolicLink())fail("asset-symlink-rejected");
   if(entry.isDirectory())walk(p);else if(entry.isFile())found.push(relative(root,p).split(sep).join("/"));else fail("asset-type-unreviewed");
   if(found.length>MAX_FILES)fail("asset-count-limit");
  }
 };walk(root);
 if(tracked.some(p=>!found.includes(p))||found.some(p=>!allowed.has(p)))fail("asset-set-unreviewed");
 const manifest={},entries={};let total=0;
 for(const name of found.sort()){
  const p=filePath(root,name),size=lstatSync(p).size,ext=extname(name).toLowerCase();
  if(!MIME[ext]||size>MAX_FILE||total+size>MAX_TOTAL)fail("asset-limit-or-type");
  const bytes=readFileSync(p),digest=sha(bytes),hash=sha(Buffer.concat([bytes,Buffer.from("\0"+ext)])).slice(0,32);
  if(entries[hash]&&entries[hash].digest!==digest)fail("asset-hash-conflict");
  entries[hash]??={name,digest,size,mime:MIME[ext]};
  manifest["/"+name]={hash,size};total+=size;
 }
 if(!Object.keys(manifest).length)fail("empty-assets");
 return {root,manifest,entries,total,digest:fingerprint({manifest,entries,total})};
}
function exactBytes(plan,hash){const x=plan.entries[hash];if(!x)fail("unknown-asset-hash");const bytes=readFileSync(filePath(plan.root,x.name));if(bytes.length!==x.size||sha(bytes)!==x.digest)fail("asset-bytes-changed");return bytes;}
function verifyPlan(plan){for(const [path,{hash,size}] of Object.entries(plan.manifest)){const name=path.slice(1),bytes=readFileSync(filePath(plan.root,name));if(bytes.length!==size||sha(bytes)!==plan.entries[hash]?.digest)fail("asset-bytes-changed");}}
function bundleBytes(path,expected){if(!HEX.test(expected||"")||realpathSync(path)!==resolve(path)||!lstatSync(path).isFile()||lstatSync(path).size>MAX_FILE)fail("worker-bundle-unverified");const b=readFileSync(path);if(!b.length||sha(b)!==expected)fail("worker-bundle-changed");return b;}
function token(s){return typeof s==="string"&&s.length>0&&s.length<=16384&&!/\s/.test(s);}
export function createDirectTransport({accountId,workerId,apiToken,plan,bundlePath,bundleSha,fetchImpl=fetch}){
 if(!/^[a-f0-9]{32}$/.test(accountId||"")||!/^[a-f0-9]{32}$/.test(workerId||"")||!token(apiToken))fail("cloudflare-credentials-required");
 const base="https://api.cloudflare.com/client/v4/accounts/"+accountId+"/workers",script=base+"/scripts/claude-manual",worker=base+"/workers/"+workerId;
 // Paths are constants or verified UUIDs only. No redirect following, error bodies, logs or retry.
 const call=async(url,{method="GET",body,auth=apiToken,statuses=[200]}={})=>{
  let r,raw;try{r=await fetchImpl(url,{method,headers:{Authorization:"Bearer "+auth,...(typeof body==="string"?{"Content-Type":"application/json"}:{})},body,redirect:"error",signal:AbortSignal.timeout(120000)});raw=await r.json();}catch{fail("cloudflare-transport-error");}
  if(!statuses.includes(r.status)||raw?.success!==true||!raw.result)fail("cloudflare-stage-rejected");
  return {status:r.status,result:raw.result};
 };
 const get=async path=>(await call(script+path)).result;
 const readOnlyState=async()=>{const identity=(await call(worker)).result;if(identity.id!==workerId||identity.name!=="claude-manual")fail("worker-identity-changed");const deployment=await get("/deployments"),latest=await get("/versions?per_page=2"),settings=await get("/settings"),subdomain=await get("/subdomain");const activeId=deployment?.deployments?.[0]?.versions?.[0]?.version_id,previewId=latest?.items?.[0]?.id;if(!UUID.test(activeId||"")||!UUID.test(previewId||""))fail("version-identity-invalid");return {worker:{id:identity.id,name:identity.name},deployment,latest,settings,subdomain,active:await get("/versions/"+activeId),preview:await get("/versions/"+previewId)};};
 let completion=null,staged=false,attempted=false;
 return {readOnlyState,async stageAssets(){
  if(staged)fail("asset-session-already-used");staged=true;verifyPlan(plan);bundleBytes(bundlePath,bundleSha);
  const {result}=await call(script+"/assets-upload-session",{method:"POST",body:JSON.stringify({manifest:plan.manifest}),statuses:[200,201]});
  if(!token(result.jwt)||!Array.isArray(result.buckets)||result.buckets.length>MAX_FILES)fail("asset-session-invalid");
  const requested=new Set();
  for(const bucket of result.buckets){if(!Array.isArray(bucket)||!bucket.length)fail("asset-bucket-invalid");let size=0;for(const hash of bucket){if(typeof hash!=="string"||!Object.hasOwn(plan.entries,hash)||requested.has(hash))fail("asset-bucket-unreviewed");requested.add(hash);size+=plan.entries[hash].size;if(size>MAX_BUCKET)fail("asset-bucket-limit");}}
  if(!result.buckets.length){completion=result.jwt;return completion;}
  for(const [i,bucket] of result.buckets.entries()){
   const form=new FormData();for(const hash of bucket){const bytes=exactBytes(plan,hash);form.append(hash,new Blob([bytes.toString("base64")],{type:plan.entries[hash].mime}),hash);}
   const last=i===result.buckets.length-1,uploaded=await call(base+"/assets/upload?base64=true",{method:"POST",body:form,auth:result.jwt,statuses:[last?201:202]});
   if(last?!token(uploaded.result.jwt):Object.keys(uploaded.result).length!==0)fail("asset-completion-invalid");
   if(last)completion=uploaded.result.jwt;
  }
  verifyPlan(plan);return completion;
 },async postVersion(metadata){
  if(attempted||!completion||metadata?.assets?.jwt!==completion)fail("version-stage-not-authorized");attempted=true;verifyPlan(plan);
  const bundle=bundleBytes(bundlePath,bundleSha);
  // Official Worker-ID JSON API is the only version endpoint that accepts a pinned
  // inherit.version_id. The older script-name multipart API rejects it (10057).
  const payload={...metadata,modules:[{name:"worker.js",content_type:"application/javascript+module",content_base64:bundle.toString("base64")}]};
  const {result}=await call(worker+"/versions?deploy=false",{method:"POST",body:JSON.stringify(payload),statuses:[200,201]});
  if(!UUID.test(result.id||""))fail("version-upload-receipt-invalid");return {id:result.id};
 },async readOnlyCandidate(id){
  if(!UUID.test(id||""))fail("candidate-id-invalid");
  return {candidate:await get("/versions/"+id),latest:await get("/versions?per_page=2"),deployment:await get("/deployments"),settings:await get("/settings"),subdomain:await get("/subdomain")};
 }};
}
const git=(...a)=>execFileSync("git",a,{encoding:"utf8",maxBuffer:16*1024*1024}).trim();
function mainIdentity(){const e=process.env,ev=JSON.parse(readFileSync(e.GITHUB_EVENT_PATH,"utf8")),sha=e.GITHUB_SHA,owner="5cxxpb2yrr-ui",repo=owner+"/claude-manual",branch="production-reconcile-stage/"+sha;if(e.GITHUB_REPOSITORY!==repo||e.GITHUB_REPOSITORY_OWNER!==owner||e.GITHUB_ACTOR!==owner||e.GITHUB_EVENT_NAME!=="create"||ev.repository?.full_name!==repo||ev.ref_type!=="branch"||ev.ref!==branch||e.GITHUB_REF!=="refs/heads/"+branch||!SHA.test(sha)||git("rev-parse","HEAD")!==sha||git("ls-remote","origin","refs/heads/main").split(/\s+/)[0]!==sha||git("ls-remote","origin",e.GITHUB_REF).split(/\s+/)[0]!==sha)fail("owner-exact-stage-ref-required");return sha;}
function currentBuild(bundlePath){
 const tracked=git("ls-files","-z","public").split("\0").filter(Boolean).map(p=>p.slice("public/".length));
 const plan=buildDirectAssetPlan("public",tracked),bundleSha=sha(readFileSync(bundlePath));bundleBytes(bundlePath,bundleSha);
 return {plan,bundleSha,summary:{manifestSha:plan.digest,bundleSha,files:Object.keys(plan.manifest).length,total:plan.total}};
}
async function cli(){
 const [mode,bundlePath,proofPath,receiptPath]=process.argv.slice(2);
 if(mode==="--prepare"&&process.argv.length===5){if(process.env.CLOUDFLARE_API_TOKEN)fail("credential-free-prepare-required");const {summary}=currentBuild(bundlePath);writeFileSync(proofPath,JSON.stringify(summary),{flag:"wx",mode:0o600});console.log("Prepared bounded asset manifest and exact bundle proof.");return;}
 if(mode!=="--stage"||process.argv.length!==6)fail("stage-mode-invalid");
 // Not wired to any Actions workflow. The future separately approved exact owner
 // ref and private proof file must be used, never a manual unreviewed invocation.
 const mainSha=mainIdentity(),proof=JSON.parse(readFileSync(proofPath,"utf8")),{plan,bundleSha,summary}=currentBuild(bundlePath);
 if(proof.reviewed?.mainSha!==mainSha||proof.manifestSha!==summary.manifestSha||proof.bundleSha!==bundleSha)fail("approved-build-proof-mismatch");
 const config=JSON.parse(readFileSync("wrangler.jsonc","utf8").replace(/^\s*\/\/.*$/gm,"")),transport=createDirectTransport({accountId:process.env.CLOUDFLARE_ACCOUNT_ID,workerId:proof.reviewed.workerId,apiToken:process.env.CLOUDFLARE_API_TOKEN,plan,bundlePath,bundleSha});
 const post=transport.postVersion.bind(transport);transport.postVersion=async metadata=>{if(mainIdentity()!==mainSha)fail("owner-exact-stage-ref-required");return post(metadata);};
 const result=await stageReviewedCandidate({reviewed:proof.reviewed,config,approvedDigest:proof.reconciliationDigest,transport});writeFileSync(receiptPath,JSON.stringify(result),{flag:"wx",mode:0o600});console.log("Verified undeployed candidate receipt; prior active version retained.");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)try{await cli();}catch(e){const code=/^[a-z][a-z0-9-]{2,70}$/.test(e.message)?e.message:"unexpected-stage-error";console.error("Stage blocked: "+code);process.exitCode=1;}
