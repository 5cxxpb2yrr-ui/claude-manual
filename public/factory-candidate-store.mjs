// Explicitly downloaded factory reference pages, independent of owner state and reviewed modules.
// Locally cached evidence is not a substitute for original source or fresh authorization.
import {CORPUS_REVISION,buildCandidateReference} from "./factory-corpus-adapter.mjs";
const DB="motornote_factory_candidates_v1",STORE="sources";
const MAX_SOURCE=2*1024*1024,MAX_TOTAL=16*1024*1024,MAX_COUNT=128;
const hex=/^[a-f0-9]{64}$/;
const assert=(v,m)=>{if(!v)throw Error(m);};
const keyOf=(vehicle,sourceId)=>[CORPUS_REVISION,vehicle,sourceId];
// Charge the actual UTF-8 payload or recorded size, whichever is greater.
// Damaged metadata cannot bypass the quota; malformed payloads remain removable.
function accountedBytes(record){
 const payload=typeof record?.json==="string"?new TextEncoder().encode(record.json).byteLength:MAX_SOURCE;
 const declared=Number.isSafeInteger(record?.bytes)&&record.bytes>0?record.bytes:0;
 return Math.max(payload,declared);
}
const totalBytes=rows=>rows.reduce((n,row)=>Math.min(Number.MAX_SAFE_INTEGER,n+accountedBytes(row)),0);
async function digest(s){const bytes=new TextEncoder().encode(s);return {size:bytes.length,hash:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("")};}
function validate(pack){
 assert(pack?.schemaVersion===1&&pack.corpusRevision===CORPUS_REVISION&&pack.status==="review-required"&&pack.executionEnabled===false,"Invalid offline candidate revision or authorization");
 assert(/^evidence-\d{4}\.json$/.test(pack.shard||"")&&hex.test(pack.shardSha256||""),"Missing shard provenance");
 const ref=buildCandidateReference(pack.vehicleId,pack.row);
 assert(ref.id===pack.sourceId,"Offline source identity mismatch");
 return ref;
}
function open(factory){
 return new Promise((resolve,reject)=>{
  if(!factory?.open){reject(Error("IndexedDB required"));return;}
  const req=factory.open(DB,1);
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE,{keyPath:["corpusRevision","vehicleId","sourceId"]});};
  req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error("Close other factory reference tabs"));req.onsuccess=()=>resolve(req.result);
 });
}
async function transaction(factory,mode,fn){
 const db=await open(factory);
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,mode);let result;
  tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error||Error("Candidate storage failed"));tx.onabort=()=>reject(tx.error||Error("Candidate storage aborted"));
  const fail=e=>{try{tx.abort();}catch{}reject(e);};
  try{fn(tx.objectStore(STORE),v=>{result=v;},fail);}catch(e){fail(e);}
 });}finally{db.close();}
}
async function decode(record){
 assert(typeof record?.json==="string"&&record.json.length<=MAX_SOURCE&&Number.isSafeInteger(record.bytes)&&record.bytes>0&&record.bytes<=MAX_SOURCE&&hex.test(record.localSha256||""),"Offline evidence integrity mismatch");
 const {size,hash}=await digest(record.json);
 assert(size===record.bytes&&size<=MAX_SOURCE&&hash===record.localSha256,"Offline evidence integrity mismatch");
 const pack=JSON.parse(record.json),ref=validate(pack);
 assert(pack.vehicleId===record.vehicleId&&pack.sourceId===record.sourceId&&pack.corpusRevision===record.corpusRevision,"Offline metadata mismatch");
 return {pack,ref};
}
export function createFactoryCandidateStore({indexedDB=globalThis.indexedDB}={}){
 async function save(pack){
  const ref=validate(pack),json=JSON.stringify(pack),{size,hash}=await digest(json);
  assert(size<=MAX_SOURCE,"Selected source exceeds offline page limit");
  const record={corpusRevision:CORPUS_REVISION,vehicleId:pack.vehicleId,sourceId:pack.sourceId,title:ref.source.title,bytes:size,localSha256:hash,json};
  return transaction(indexedDB,"readwrite",(s,done,fail)=>{
   // The quota and duplicate checks share the same read/write transaction.
   const req=s.getAll();
   req.onsuccess=()=>{
    const all=req.result,existing=all.find(x=>x.corpusRevision===record.corpusRevision&&x.vehicleId===record.vehicleId&&x.sourceId===record.sourceId);
    if(existing){
     // An explicit verified download can repair damage only when the stored hash or payload matches.
     if(existing.localSha256!==hash&&existing.json!==json){fail(Error("Offline revision conflict"));return;}
     if(existing.localSha256===hash&&existing.json===json&&existing.bytes===size&&existing.title===record.title){done({sourceId:record.sourceId,alreadySaved:true});return;}
     const otherBytes=totalBytes(all.filter(x=>x!==existing));
     if(otherBytes+size>MAX_TOTAL){fail(Error("Offline factory storage full; remove saved references"));return;}
     const repair=s.put(record);repair.onsuccess=()=>done({sourceId:record.sourceId,alreadySaved:false});return;
    }
    if(all.length>=MAX_COUNT||totalBytes(all)+size>MAX_TOTAL){fail(Error("Offline factory storage full; remove saved references"));return;}
    const add=s.add(record);add.onsuccess=()=>done({sourceId:record.sourceId,alreadySaved:false});
   };
  });
 }
 // This is the application evidence-payload budget, not the browser's physical disk usage.
 // Both vehicles, obsolete revisions and damaged copies count until explicitly removed.
 async function usage(){
  return transaction(indexedDB,"readonly",(s,done)=>{
   const r=s.getAll();r.onsuccess=()=>{
    const rows=r.result,bytes=totalBytes(rows);
    done({count:rows.length,bytes,maxCount:MAX_COUNT,maxBytes:MAX_TOTAL,maxSourceBytes:MAX_SOURCE,remainingCount:Math.max(0,MAX_COUNT-rows.length),remainingBytes:Math.max(0,MAX_TOTAL-bytes),obsoleteCount:rows.filter(row=>row.corpusRevision!==CORPUS_REVISION).length});
   };
  });
 }
 async function read(vehicle,sourceId){
  const record=await transaction(indexedDB,"readonly",(s,done)=>{const r=s.get(keyOf(vehicle,sourceId));r.onsuccess=()=>done(r.result);});
  if(!record)return null;
  const {pack,ref}=await decode(record);
  return {...ref,offline:true,shardProvenance:{file:pack.shard,sha256:pack.shardSha256},sourceVerification:"cached-candidate"};
 }
 async function list(vehicle){
  const all=await transaction(indexedDB,"readonly",(s,done)=>{const r=s.getAll();r.onsuccess=()=>done(r.result);});
  // Do not advertise unreadable or tampered entries as saved. Keep them removable by key.
  const valid=[];
  for(const record of all.filter(x=>x.corpusRevision===CORPUS_REVISION&&x.vehicleId===vehicle)){
   try{const {ref}=await decode(record);valid.push({sourceId:ref.id,title:ref.source.title,bytes:record.bytes});}catch{/* Explicit removal or verified redownload is required. */}
  }
  return valid;
 }
 async function remove(vehicle,sourceId){return transaction(indexedDB,"readwrite",(s,done)=>{const r=s.delete(keyOf(vehicle,sourceId));r.onsuccess=()=>done(true);});}
 // Old revisions remain quarantined by their distinct storage keys. Return metadata only.
 function requireVehicle(vehicle){assert(["scion-xb","subaru-crosstrek"].includes(vehicle),"Unknown factory vehicle");}
 async function listObsolete(vehicle){
  requireVehicle(vehicle);
  return transaction(indexedDB,"readonly",(s,done)=>{
   const r=s.getAll();r.onsuccess=()=>{
    const groups=new Map();
    for(const row of r.result){
     if(row.vehicleId!==vehicle||row.corpusRevision===CORPUS_REVISION||typeof row.corpusRevision!=="string")continue;
     const revision=row.corpusRevision,group=groups.get(revision)||{revision,count:0,bytes:0};
     group.count++;group.bytes=Math.min(Number.MAX_SAFE_INTEGER,group.bytes+accountedBytes(row));
     groups.set(revision,group);
    }
    done([...groups.values()].sort((a,b)=>a.revision.localeCompare(b.revision)));
   };
  });
 }
 // Explicit, revision-scoped cleanup. Never remove the pinned revision or the other vehicle.
 async function removeObsolete(vehicle,revision){
  requireVehicle(vehicle);
  assert(typeof revision==="string"&&revision.length>0&&revision!==CORPUS_REVISION,"Cannot remove current corpus as obsolete");
  return transaction(indexedDB,"readwrite",(s,done)=>{
   const r=s.openCursor();let removed=0;
   r.onsuccess=()=>{
    const cursor=r.result;
    if(!cursor){done({removed});return;}
    const row=cursor.value;
    if(row.vehicleId===vehicle&&row.corpusRevision===revision){cursor.delete();removed++;}
    cursor.continue();
   };
  });
 }
 // Delete only the exact selected revision/vehicle/source tuple, never a Garage record.
 async function removeEntry(revision,vehicle,sourceId){
  assert([revision,vehicle,sourceId].every(v=>typeof v==="string"&&v.length>0),"Invalid saved reference key");
  return transaction(indexedDB,"readwrite",(s,done)=>{
   const key=[revision,vehicle,sourceId],r=s.get(key);
   r.onsuccess=()=>{
    if(!r.result){done({removed:false});return;}
    const del=s.delete(key);del.onsuccess=()=>done({removed:true});
   };
  });
 }
 // Delete a confirmed snapshot of keys in one transaction. Newly added keys are not targeted.
 async function removeEntries(entries){
  assert(Array.isArray(entries)&&entries.length>0&&entries.length<=MAX_COUNT,"Invalid cleanup selection");
  const keys=entries.map(e=>{
   const key=[e?.revision,e?.vehicleId,e?.sourceId];
   assert(key.every(v=>typeof v==="string"&&v.length>0),"Invalid saved reference key");
   return key;
  });
  const targets=new Set(keys.map(key=>JSON.stringify(key)));
  return transaction(indexedDB,"readwrite",(s,done)=>{
   const r=s.openCursor();let removed=0;
   r.onsuccess=()=>{
    const cursor=r.result;
    if(!cursor){done({removed});return;}
    if(targets.has(JSON.stringify(cursor.primaryKey))){cursor.delete();removed++;}
    cursor.continue();
   };
  });
 }
 // Device-wide inventory, including damaged and obsolete rows. Never return raw evidence.
 async function inventory(){
  const rows=await transaction(indexedDB,"readonly",(s,done)=>{const r=s.getAll();r.onsuccess=()=>done(r.result);});
  const entries=[];
  for(const row of rows){
   let status="obsolete",title="";
   if(row.corpusRevision===CORPUS_REVISION){
    try{const {ref}=await decode(row);status="healthy";title=ref.source.title;}catch{status="damaged";}
   }
   entries.push({revision:row.corpusRevision,vehicleId:row.vehicleId,sourceId:row.sourceId,title,status,bytes:accountedBytes(row)});
  }
  const bytes=totalBytes(rows);
  return {entries,count:rows.length,bytes,maxCount:MAX_COUNT,maxBytes:MAX_TOTAL,remainingCount:Math.max(0,MAX_COUNT-rows.length),remainingBytes:Math.max(0,MAX_TOTAL-bytes)};
 }
 // Deliberate download only. No automatic fallback on 401/403 or integrity failure.
 async function download(adapter,vehicle,sourceId){
  const pack=await adapter.prepareOfflineSource(vehicle,sourceId);if(!pack)return null;
  assert(pack.vehicleId===vehicle&&pack.sourceId===sourceId,"Offline source identity mismatch");
  return save(pack);
 }
 return Object.freeze({download,read,list,remove,listObsolete,removeObsolete,usage,inventory,removeEntry,removeEntries});
}
