// Candidate-only adapter for the staged V22 compiler output.
// No owner data writes, no executable plans, no whole-corpus downloads.
export const CORPUS_REVISION="70d788ce5f08a97b009edb80148b02ef01805f7b";
const ROOTS=Object.freeze({"scion-xb":"scion-service-manual/2006 Scion xB Standard","subaru-crosstrek":"subaru-service-manual/2019 Subaru Crosstrek Limited"});
const LIMIT=32*1024*1024;
const hex=/^[a-f0-9]{64}$/;
const array=v=>Array.isArray(v);
const assert=(v,m)=>{if(!v)throw Error(m);};
const known=v=>Object.hasOwn(ROOTS,v);
const copy=v=>JSON.parse(JSON.stringify(v));
const safePath=p=>typeof p==="string"&&!/[\\?#:\u0000-\u001f]/.test(p)&&p.split("/").every(x=>x&&x!=="."&&x!=="..");
const pageId=(v,n)=>v+":page:"+n;
function sourceNumber(vehicle,id){
 if(typeof id!=="string"||!id.startsWith(vehicle+":page:"))return null;
 const n=id.slice((vehicle+":page:").length);
 return /^[1-9]\d*$/.test(n)&&Number.isSafeInteger(Number(n))?Number(n):null;
}
function manualUrl(vehicle,path,anchor=""){
 assert(known(vehicle)&&safePath(path),"Invalid source path");
 return "/m/"+ROOTS[vehicle].split("/").map(encodeURIComponent).join("/")+"/"+path.split("/").map(encodeURIComponent).join("/")+(anchor?"#"+encodeURIComponent(anchor):"");
}
function checkManifest(m){
 assert(m?.schemaVersion===1&&m.corpusRevision===CORPUS_REVISION&&m.status==="candidate-only"&&m.executionEnabled===false,"Invalid corpus revision or authorization");
 assert(Object.keys(m.vehicles||{}).length===2,"Invalid vehicle manifest");
 for(const v of Object.keys(ROOTS)){
  const x=m.vehicles[v];assert(x?.manualRoot===ROOTS[v]&&array(x.files),"Invalid vehicle root");
  const names=new Set();
  for(const f of x.files){
   assert(typeof f?.path==="string"&&/^(?:evidence-\d{4}|table-alias-candidates|component-scope-index|source-warnings|relationship-validation|relationship-candidates|relationships-\d{4}|source-directory|dtc-index)\.json$/.test(f.path)&&hex.test(f.sha256||"")&&Number.isSafeInteger(f.bytes)&&f.bytes>0&&!names.has(f.path),"Invalid manifest entry");
   names.add(f.path);
  }
  assert(names.has("evidence-0000.json")&&names.has("component-scope-index.json")&&names.has("dtc-index.json"),"Missing lookup files");
 }
 return m;
}
async function readBytes(response,max,expected){
 assert(response.ok&&!response.redirected&&response.status===200,"Protected corpus unavailable");
 assert(/^application\/json\b/i.test(response.headers.get("content-type")||""),"Unexpected corpus response");
 const length=response.headers.get("content-length");
 if(length!==null){const n=Number(length);assert(Number.isSafeInteger(n)&&n>=0&&n<=max,"Corpus response too large");}
 assert(response.body?.getReader,"Streaming response required");
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;assert(total<=max,"Corpus response too large");chunks.push(value);}
 }catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 if(expected!==undefined)assert(total===expected,"Corpus byte count mismatch");
 const out=new Uint8Array(total);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return out;
}
async function hash(raw){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),v=>v.toString(16).padStart(2,"0")).join("");}
function checkRows(vehicle,rows){
 assert(array(rows)&&rows.length>0&&rows.length<=250,"Invalid evidence shard");
 let previous=0;
 for(const row of rows){
  const s=row?.source;
  assert(s&&Number.isSafeInteger(s.page)&&s.page>previous&&s.id===pageId(vehicle,s.page)&&s.path==="pages/"+s.page+".html"&&hex.test(s.sha256||"")&&s.review==="candidate"&&array(row.tables)&&array(row.passages),"Invalid or foreign evidence source");
  previous=s.page;
 }
 return rows;
}
// DOM evidence identifiers are compiler identities, not native HTML anchors.
export function buildCandidateReference(vehicle,row){
 checkRows(vehicle,[row]);
 const s=row.source;
 const proc=s.procedure??null,diag=s.diagnostic??null;
 const checkRecord=r=>assert(r?.sourceId===s.id&&r.review==="candidate"&&r.executionEnabled===false&&typeof r.id==="string"&&r.id.startsWith(s.id+":"),"Unsafe candidate record");
 for(const r of [...(s.technicalRecords||[]),...(s.figureTorqueRecords||[]),...(proc?[proc]:[]),...(diag?[diag]:[])])checkRecord(r);
 const diagrams=(s.diagrams||[]).map(d=>({...copy(d),url:d.assetExists&&safePath(d.path)?manualUrl(vehicle,d.path):null}));
 const anchors=new Set(s.anchors||[]);
 return {
  schemaVersion:1,vehicleId:vehicle,corpusRevision:CORPUS_REVISION,id:s.id,status:"review-required",executionEnabled:false,
  source:{id:s.id,page:s.page,title:s.title,path:s.path,sha256:s.sha256,scope:copy(s.scope||[]),breadcrumbs:copy(s.breadcrumbs||[]),url:manualUrl(vehicle,s.path),anchors:[...anchors]},
  procedure:copy(proc),technicalRecords:copy(s.technicalRecords||[]),figureTorqueRecords:copy(s.figureTorqueRecords||[]),
  diagnostic:copy(diag),diagrams,illustrationRelationships:copy(s.illustrationRelationships||[]),tables:copy(row.tables),passages:copy(row.passages),
  references:(s.links||[]).map(l=>{const n=sourceNumber(vehicle,l.targetId);return {...copy(l),url:n&&l.targetExists?manualUrl(vehicle,"pages/"+n+".html",l.anchor||""):null};}),
  blockers:["Factory extraction is candidate evidence; verify vehicle applicability, procedure order, fastener identity and all conditions against the source before use."]
 };
}
export function createFactoryCorpusAdapter({fetcher=(url,opts)=>globalThis.fetch(url,opts)}={}){
 let manifestPromise=null;
 const directories=new Map();
 async function get(path,max,entry){
  const response=await fetcher("/api/factory-corpus/"+path,{method:"GET",credentials:"same-origin",redirect:"error",cache:"no-store",headers:{Accept:"application/json"}});
  const raw=await readBytes(response,max,entry?.bytes);
  if(entry)assert(await hash(raw)===entry.sha256,"Corpus hash mismatch");
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
 }
 function manifest(){
  if(!manifestPromise)manifestPromise=get("manifest.json",1024*1024).then(checkManifest).catch(e=>{manifestPromise=null;throw e;});
  return manifestPromise;
 }
 async function file(vehicle,name){
  assert(known(vehicle),"Unknown vehicle");
  const m=await manifest(),entry=m.vehicles[vehicle].files.find(f=>f.path===name);
  assert(entry,"File absent from pinned manifest");
  assert(entry.bytes<=LIMIT,"Corpus object requires partitioned retrieval");
  return get(vehicle+"/"+name,entry.bytes,entry);
 }
 async function lookup(vehicle,kind,value){
  assert(known(vehicle),"Unknown vehicle");
  const scopes=kind==="scope";
  assert(scopes?array(value)&&value.length>0&&value.every(x=>typeof x==="string"&&x.trim()):kind==="dtc"&&typeof value==="string"&&/^[PCBU][0-9A-F]{4}$/i.test(value),"Invalid lookup");
  const rows=await file(vehicle,scopes?"component-scope-index.json":"dtc-index.json");
  assert(array(rows),"Invalid lookup index");
  const result=[];
  for(const row of rows){
   assert(array(row.sourceIds)&&row.sourceIds.every(id=>sourceNumber(vehicle,id)!==null),"Foreign lookup identity");
   if(scopes){
    assert(array(row.scope)&&row.scope.every(x=>typeof x==="string"),"Invalid scope index");
    if(value.length<=row.scope.length&&value.every((x,i)=>x.trim().toLowerCase()===row.scope[i].trim().toLowerCase()))result.push({scope:copy(row.scope),sourceIds:copy(row.sourceIds)});
   }else{
    assert(typeof row.code==="string","Invalid DTC index");
    if(row.code===value.toUpperCase())result.push({code:row.code,sourceIds:copy(row.sourceIds)});
   }
  }
  return result;
 }
 // Directory entries are manifest-hashed and exact source identities.
 async function directory(vehicle){
  const m=await manifest(),files=m.vehicles[vehicle].files;
  if(!files.some(f=>f.path==="source-directory.json"))return null;
  if(!directories.has(vehicle)){
   directories.set(vehicle,file(vehicle,"source-directory.json").then(dir=>{
    assert(dir?.schemaVersion===1&&dir.vehicleId===vehicle&&dir.review==="candidate"&&dir.executionEnabled===false&&Number.isSafeInteger(dir.relationshipCount)&&dir.relationshipCount>=0&&dir.sources&&typeof dir.sources==="object"&&!array(dir.sources),"Invalid source directory");
    const listed=new Map(files.map(f=>[f.path,f]));
    for(const [id,row] of Object.entries(dir.sources)){
     assert(sourceNumber(vehicle,id)!==null&&row&&/^evidence-\d{4}\.json$/.test(row.evidence)&&listed.has(row.evidence)&&array(row.relationships)&&new Set(row.relationships).size===row.relationships.length&&row.relationships.every(n=>/^relationships-\d{4}\.json$/.test(n)&&listed.has(n)&&listed.get(n).bytes<=2*1024*1024),"Invalid source directory entry");
    }
    if(Number.isSafeInteger(m.vehicles[vehicle].counts?.pages))assert(Object.keys(dir.sources).length===m.vehicles[vehicle].counts.pages,"Incomplete source directory");
    return dir;
   }).catch(e=>{directories.delete(vehicle);throw e;}));
  }
  return directories.get(vehicle);
 }
 function relationshipSources(vehicle,r){
  assert(r&&typeof r.sourceId==="string"&&sourceNumber(vehicle,r.sourceId)!==null&&r.executionEnabled!==true,"Invalid relationship source");
  const ids=[r.sourceId];
  if(r.targetId!==undefined){assert(sourceNumber(vehicle,r.targetId)!==null,"Foreign relationship target");ids.push(r.targetId);}
  const procedureSource=p=>{
   assert(typeof p==="string"&&p.endsWith(":procedure"),"Invalid procedure identity");
   const id=p.slice(0,-":procedure".length);assert(sourceNumber(vehicle,id)!==null,"Foreign procedure identity");return id;
  };
  if(r.candidateProcedureIds!==undefined){assert(array(r.candidateProcedureIds),"Invalid procedure candidates");for(const p of r.candidateProcedureIds)ids.push(procedureSource(p));}
  if(r.operationCandidates!==undefined){assert(array(r.operationCandidates),"Invalid operation candidates");for(const op of r.operationCandidates){assert(op&&op.executionEnabled===false,"Unsafe operation candidate");ids.push(procedureSource(op.procedureId));}}
  return ids;
 }
 // Bounded, explicitly paged cross-reference retrieval. No legacy whole-index download.
 async function loadRelationships(vehicle,id,{partitionOffset=0,partitionLimit=1}={}){
  assert(known(vehicle)&&sourceNumber(vehicle,id)!==null,"Invalid or foreign source ID");
  assert(Number.isSafeInteger(partitionOffset)&&partitionOffset>=0&&Number.isSafeInteger(partitionLimit)&&partitionLimit>=1&&partitionLimit<=2,"Invalid relationship page");
  const dir=await directory(vehicle);
  if(!dir)return {status:"partitioned-release-required",executionEnabled:false,records:[],nextOffset:null};
  const entry=Object.hasOwn(dir.sources,id)?dir.sources[id]:null;
  if(!entry)return {status:"source-not-found",executionEnabled:false,records:[],nextOffset:null};
  const records=[];
  for(const name of entry.relationships.slice(partitionOffset,partitionOffset+partitionLimit)){
   const rows=await file(vehicle,name);assert(array(rows),"Invalid relationship partition");
   for(const r of rows){
    const ids=relationshipSources(vehicle,r);
    assert(ids.every(s=>Object.hasOwn(dir.sources,s)),"Dangling relationship identity");
    if(ids.includes(id))records.push({...copy(r),executionEnabled:false,review:"candidate"});
   }
  }
  const next=partitionOffset+partitionLimit;
  return {status:"review-required",executionEnabled:false,records,nextOffset:next<entry.relationships.length?next:null,partitionCount:entry.relationships.length};
 }
 async function findSource(vehicle,id){
  assert(known(vehicle),"Unknown vehicle");
  const page=sourceNumber(vehicle,id);assert(page!==null,"Invalid or foreign source ID");
  const m=await manifest();
  const dir=await directory(vehicle);
  if(dir){
   if(!Object.hasOwn(dir.sources,id))return null;
   const shard=dir.sources[id].evidence,rows=checkRows(vehicle,await file(vehicle,shard)),row=rows.find(r=>r.source.id===id);
   assert(row,"Source directory evidence mismatch");return {row,shard};
  }
  const shards=m.vehicles[vehicle].files.filter(f=>/^evidence-\d{4}\.json$/.test(f.path)).map(f=>f.path).sort();
  assert(shards.length>0&&shards.every((s,i)=>s==="evidence-"+String(i).padStart(4,"0")+".json"),"Noncontiguous evidence shard catalog");
  // Compiler sorts numeric pages before batching; binary search tolerates missing page numbers.
  // Keep only one shard in scope at a time and never scan all shards.
  let lo=0,hi=shards.length-1;
  while(lo<=hi){
   const mid=Math.floor((lo+hi)/2),rows=checkRows(vehicle,await file(vehicle,shards[mid]));
   if(page<rows[0].source.page){hi=mid-1;continue;}
   if(page>rows.at(-1).source.page){lo=mid+1;continue;}
   const row=rows.find(r=>r.source.id===id);return row?{row,shard:shards[mid]}:null;
  }
  return null;
 }
 async function loadSource(vehicle,id){
  const found=await findSource(vehicle,id);return found?buildCandidateReference(vehicle,found.row):null;
 }
 // Explicit offline preparation: retain only the selected source, not the downloaded shard.
 async function prepareOfflineSource(vehicle,id){
  const found=await findSource(vehicle,id);if(!found)return null;
  buildCandidateReference(vehicle,found.row);
  const m=await manifest(),entry=m.vehicles[vehicle].files.find(f=>f.path===found.shard);
  return {schemaVersion:1,corpusRevision:CORPUS_REVISION,vehicleId:vehicle,sourceId:id,shard:found.shard,shardSha256:entry.sha256,row:copy(found.row),status:"review-required",executionEnabled:false};
 }
 // Prepare only the selected source's original raster illustrations for explicit local download.
 async function prepareOfflineFigures(vehicle,id){
  const found=await findSource(vehicle,id);if(!found)return null;
  const ref=buildCandidateReference(vehicle,found.row),root="/m/"+ROOTS[vehicle].split("/").map(encodeURIComponent).join("/")+"/images/";
  const diagrams=ref.diagrams||[];
  if(!diagrams.length)return {schemaVersion:1,corpusRevision:CORPUS_REVISION,vehicleId:vehicle,sourceId:id,figures:[]};
  const figures=diagrams.map(d=>{
   assert(d.assetExists===true&&typeof d.path==="string"&&safePath(d.path)&&d.path.startsWith("images/"),"Factory illustration asset unavailable");
   assert(typeof d.url==="string"&&d.url.startsWith(root)&&!/[?#]/.test(d.url),"Invalid factory illustration URL");
   const ext=d.path.split(".").at(-1).toLowerCase();
   assert(["gif","png","jpg","jpeg","webp"].includes(ext),"Unsupported factory illustration format");
   return {id:String(d.id||d.path),label:String(d.label||"Factory illustration"),path:d.path,url:d.url,extension:ext};
  });
  assert(new Set(figures.map(f=>f.path)).size===figures.length,"Duplicate factory illustration path");
  return {schemaVersion:1,corpusRevision:CORPUS_REVISION,vehicleId:vehicle,sourceId:id,figures};
 }
 return Object.freeze({manifest:async()=>copy(await manifest()),lookupScope:(vehicle,scope)=>lookup(vehicle,"scope",scope),lookupDtc:(vehicle,code)=>lookup(vehicle,"dtc",code),loadScopeIndex:async vehicle=>copy(await file(vehicle,"component-scope-index.json")),loadSource,prepareOfflineSource,prepareOfflineFigures,loadRelationships});
}
