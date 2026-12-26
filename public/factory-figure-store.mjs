// Repair-scoped factory illustration packages. Separate from candidate JSON and owner data.
import {CORPUS_REVISION} from "./factory-corpus-adapter.mjs";
const DB="motornote_factory_figures_v1",STORE="packages";
const MAX_FIGURE=2*1024*1024,MAX_PACKAGE=8*1024*1024,MAX_PACKAGES=128,MAX_TOTAL=32*1024*1024;
const MIME=Object.freeze({gif:"image/gif",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp"});
const ROOTS=Object.freeze({
 "scion-xb":"/m/scion-service-manual/2006%20Scion%20xB%20Standard/",
 "subaru-crosstrek":"/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/"
});
const assert=(v,m)=>{if(!v)throw Error(m);};
const safeFigurePath=p=>typeof p==="string"&&p.startsWith("images/")&&!/[\\?#:\u0000-\u001f]/.test(p)&&p.split("/").every(x=>x&&x!=="."&&x!=="..");
const keyOf=(vehicle,sourceId)=>[CORPUS_REVISION,vehicle,sourceId];
async function digest(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");}
function open(factory){
 return new Promise((resolve,reject)=>{
  if(!factory?.open){reject(Error("IndexedDB required"));return;}
  const req=factory.open(DB,1);
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE,{keyPath:["corpusRevision","vehicleId","sourceId"]});};
  req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error("Close other offline illustration tabs"));req.onsuccess=()=>resolve(req.result);
 });
}
async function tx(factory,mode,fn){
 const db=await open(factory);
 try{return await new Promise((resolve,reject)=>{
  const t=db.transaction(STORE,mode);let value;
  t.oncomplete=()=>resolve(value);t.onerror=()=>reject(t.error||Error("Offline illustration storage failed"));t.onabort=()=>reject(t.error||Error("Offline illustration storage aborted"));
  const fail=e=>{try{t.abort();}catch{}reject(e);};
  try{fn(t.objectStore(STORE),v=>{value=v;},fail);}catch(e){fail(e);}
 });}finally{db.close();}
}
function validateManifest(pack,vehicle,sourceId){
 assert(pack?.schemaVersion===1&&pack.corpusRevision===CORPUS_REVISION&&pack.vehicleId===vehicle&&pack.sourceId===sourceId&&Array.isArray(pack.figures),"Invalid offline illustration package");
 assert(["scion-xb","subaru-crosstrek"].includes(vehicle),"Unknown factory vehicle");
 assert(pack.figures.length<=64,"Too many factory illustrations");
 const paths=new Set();
 for(const f of pack.figures){
  assert(f&&typeof f.id==="string"&&typeof f.label==="string"&&safeFigurePath(f.path),"Invalid factory illustration path");
  assert(Object.hasOwn(MIME,f.extension)&&f.path.toLowerCase().endsWith("."+f.extension),"Unsupported factory illustration format");
  const expected=ROOTS[vehicle]+f.path.split("/").map(encodeURIComponent).join("/");
  assert(typeof f.url==="string"&&f.url===expected,"Foreign or unsafe factory illustration URL");
  assert(!paths.has(f.path),"Duplicate factory illustration path");paths.add(f.path);
 }
}
async function readImage(fetcher,descriptor,origin){
 const url=new URL(descriptor.url,origin);
 assert(url.origin===origin&&url.username===""&&url.password===""&&!url.search&&!url.hash,"Foreign or unsafe factory illustration URL");
 assert(url.pathname.includes("/images/")&&url.pathname.endsWith("/"+descriptor.path.split("/").map(encodeURIComponent).join("/")),"Factory illustration escaped its manual image directory");
 const response=await fetcher(url.href,{method:"GET",credentials:"same-origin",redirect:"error",cache:"no-store",headers:{Accept:MIME[descriptor.extension]}});
 assert(response?.status===200&&response.ok&&!response.redirected,"Factory illustration unavailable");
 assert((response.headers.get("content-type")||"").split(";")[0].trim().toLowerCase()===MIME[descriptor.extension],"Factory illustration MIME mismatch");
 const length=response.headers.get("content-length");
 if(length!==null){const n=Number(length);assert(Number.isSafeInteger(n)&&n>0&&n<=MAX_FIGURE,"Factory illustration size limit exceeded");}
 assert(response.body?.getReader,"Streaming image response required");
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;assert(size>0&&size<=MAX_FIGURE,"Factory illustration size limit exceeded");chunks.push(value);}}
 catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 assert(size>0,"Empty factory illustration");
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
 const signature={
  gif:()=>size>=6&&String.fromCharCode(...bytes.subarray(0,6)).match(/^GIF8[79]a$/),
  png:()=>size>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v),
  jpg:()=>size>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255,
  jpeg:()=>size>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255,
  webp:()=>size>=12&&String.fromCharCode(...bytes.subarray(0,4))==="RIFF"&&String.fromCharCode(...bytes.subarray(8,12))==="WEBP"
 }[descriptor.extension]();
 assert(signature,"Factory illustration content signature mismatch");
 return {id:descriptor.id,label:descriptor.label,path:descriptor.path,extension:descriptor.extension,mime:MIME[descriptor.extension],size,sha256:await digest(bytes),bytes};
}
async function verify(record){
 assert(record?.corpusRevision===CORPUS_REVISION&&ROOTS[record.vehicleId]&&typeof record.sourceId==="string"&&record.sourceId.startsWith(record.vehicleId+":page:")&&/^[1-9]\\d*$/.test(record.sourceId.slice((record.vehicleId+":page:").length))&&Array.isArray(record.figures)&&record.figures.length===record.figureCount&&record.figureCount>0&&record.figureCount<=64,"Offline illustration integrity mismatch");
 let total=0;const paths=new Set();
 for(const f of record.figures){
  assert(f&&typeof f.id==="string"&&typeof f.label==="string"&&safeFigurePath(f.path)&&Object.hasOwn(MIME,f.extension)&&f.path.toLowerCase().endsWith("."+f.extension)&&f.mime===MIME[f.extension]&&!paths.has(f.path),"Offline illustration integrity mismatch");
  assert(f.bytes instanceof Uint8Array&&f.bytes.byteLength===f.size&&f.size>0&&f.size<=MAX_FIGURE&&await digest(f.bytes)===f.sha256,"Offline illustration integrity mismatch");
  paths.add(f.path);total+=f.size;
 }
 assert(Number.isSafeInteger(record.bytes)&&record.bytes===total&&total>0&&total<=MAX_PACKAGE,"Offline illustration integrity mismatch");
 return record;
}
export function createFactoryFigureStore({indexedDB=globalThis.indexedDB,fetcher=(url,opts)=>globalThis.fetch(url,opts),origin=globalThis.location?.origin}={}){
 async function save(adapter,vehicle,sourceId){
  assert(typeof origin==="string"&&/^https?:\/\//.test(origin),"Secure application origin required");
  const manifest=await adapter.prepareOfflineFigures(vehicle,sourceId);
  if(!manifest)return null;
  validateManifest(manifest,vehicle,sourceId);
  assert(manifest.figures.length>0,"No factory illustrations in selected source");
  const figures=[];let bytes=0;
  for(const descriptor of manifest.figures){const figure=await readImage(fetcher,descriptor,origin);bytes+=figure.size;assert(bytes<=MAX_PACKAGE,"Offline illustration package size limit exceeded");figures.push(figure);}
  const record={corpusRevision:CORPUS_REVISION,vehicleId:vehicle,sourceId,figureCount:figures.length,bytes,figures,savedAt:new Date().toISOString()};
  return tx(indexedDB,"readwrite",(s,done,fail)=>{
   const req=s.getAll();req.onsuccess=()=>{
    const all=req.result,old=all.find(x=>x.corpusRevision===CORPUS_REVISION&&x.vehicleId===vehicle&&x.sourceId===sourceId);
    const total=all.reduce((n,x)=>n+(Number.isSafeInteger(x.bytes)&&x.bytes>0&&x.bytes<=MAX_PACKAGE?x.bytes:MAX_PACKAGE),0)-(old?.bytes||0)+bytes;
    if((!old&&all.length>=MAX_PACKAGES)||total>MAX_TOTAL){fail(Error("Offline illustration storage full; remove saved packages"));return;}
    const put=s.put(record);put.onsuccess=()=>done({sourceId,figureCount:figures.length,bytes,alreadySaved:false});
   };
  });
 }
 async function read(vehicle,sourceId){
  const row=await tx(indexedDB,"readonly",(s,done)=>{const r=s.get(keyOf(vehicle,sourceId));r.onsuccess=()=>done(r.result);});
  if(!row)return null;
  const valid=await verify(row);
  return {vehicleId:vehicle,sourceId,figures:valid.figures.map(f=>({id:f.id,label:f.label,path:f.path,mime:f.mime,size:f.size,sha256:f.sha256,bytes:f.bytes.slice()})),bytes:valid.bytes,offlineReady:true};
 }
 async function list(vehicle){
  const rows=await tx(indexedDB,"readonly",(s,done)=>{const r=s.getAll();r.onsuccess=()=>done(r.result);});
  const out=[];
  for(const row of rows.filter(x=>x.vehicleId===vehicle&&x.corpusRevision===CORPUS_REVISION)){
   try{await verify(row);out.push({sourceId:row.sourceId,figureCount:row.figureCount,bytes:row.bytes,offlineReady:true});}catch{/* tampered packages are not advertised as ready */}
  }
  return out;
 }
 async function remove(vehicle,sourceId){return tx(indexedDB,"readwrite",(s,done)=>{const r=s.delete(keyOf(vehicle,sourceId));r.onsuccess=()=>done(true);});}
 async function inventory(){
  const rows=await tx(indexedDB,"readonly",(s,done)=>{const r=s.getAll();r.onsuccess=()=>done(r.result);});
  const bytes=rows.reduce((n,x)=>n+(Number.isSafeInteger(x.bytes)&&x.bytes>0&&x.bytes<=MAX_PACKAGE?x.bytes:MAX_PACKAGE),0);
  return {count:rows.length,bytes,maxCount:MAX_PACKAGES,maxBytes:MAX_TOTAL};
 }
 return Object.freeze({save,read,list,remove,inventory});
}
