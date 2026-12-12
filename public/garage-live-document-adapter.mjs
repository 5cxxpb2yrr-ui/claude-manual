// Staged adapter. Do not enable compact writes until all state consumers use
// the adapter, including journal creation, synchronization and recovery.
import {createLocalDocumentVault} from "./garage-document-vault.mjs";
import {planLiveDocumentStorage} from "./garage-live-document-storage.mjs";
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("Live state read aborted."));});
export function createLiveDocumentAdapter(db){
 const vault=createLocalDocumentVault(db);
 async function readRaw(){
  const tx=db.transaction("state","readonly"),end=done(tx);
  const row=await request(tx.objectStore("state").get("current"));await end;return row?.value??null;
 }
 async function read(){
  const raw=await readRaw();return raw===null?null:vault.hydrate(raw);
 }
 async function prepare(expectedSavedAt){
  const raw=await readRaw();
  if(!raw||raw.savedAt!==expectedSavedAt)throw Error("Saved records changed. Reload before preparing compaction.");
  const plan=await planLiveDocumentStorage(raw,vault);
  const latest=await readRaw();
  if(JSON.stringify(latest)!==JSON.stringify(raw))throw Error("Saved records changed during compaction preparation.");
  return plan;
 }
 return {read,readRaw,prepare,hydrate:state=>vault.hydrate(state)};
}
