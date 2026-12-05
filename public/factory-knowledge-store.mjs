// Dedicated browser-local knowledge storage. No network or localStorage fallback.
import {validateModule} from "./factory-knowledge.mjs";
const DB="motornote_factory_knowledge_v1";
function open(factory){
 return new Promise((resolve,reject)=>{
  if(!factory?.open){reject(Error("IndexedDB required"));return;}
  const r=factory.open(DB,1);
  r.onupgradeneeded=()=>{const db=r.result;if(!db.objectStoreNames.contains("modules"))db.createObjectStore("modules",{keyPath:["id","revision"]});};
  r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error("Close other knowledge tabs"));r.onsuccess=()=>resolve(r.result);
 });
}
async function transact(factory,mode,fn){
 const db=await open(factory);
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction("modules",mode);let value;
  tx.oncomplete=()=>resolve(value);tx.onerror=()=>reject(tx.error||Error("Knowledge transaction failed"));tx.onabort=()=>reject(tx.error||Error("Knowledge transaction aborted"));
  try{const req=fn(tx.objectStore("modules"));req.onsuccess=()=>{value=req.result;};}catch(e){tx.abort();reject(e);}
 });}finally{db.close();}
}
export async function importModule(module,{indexedDB=globalThis.indexedDB}={}){
 const validation=validateModule(module);
 if(!validation.valid)throw Error(validation.errors.join("; "));
 const copy=JSON.parse(JSON.stringify(module));
 // add, never put: a revision is immutable and cannot overwrite another.
 await transact(indexedDB,"readwrite",s=>s.add(copy));
 return {id:copy.id,revision:copy.revision};
}
export async function readModule(id,revision,{indexedDB=globalThis.indexedDB}={}){
 const result=await transact(indexedDB,"readonly",s=>s.get([id,revision]));
 if(result&&!validateModule(result).valid)throw Error("Stored module is invalid");
 return result||null;
}
export async function listModules({indexedDB=globalThis.indexedDB}={}){
 const all=await transact(indexedDB,"readonly",s=>s.getAll());
 return all.map(({id,revision,vehicleId,status})=>({id,revision,vehicleId,status}));
}
