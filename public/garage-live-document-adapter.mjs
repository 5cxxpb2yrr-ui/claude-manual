// Staged adapter. Do not enable compact writes until all state consumers use
// the adapter, including journal creation, synchronization and recovery.
import {createLocalDocumentVault} from "./garage-document-vault.mjs";
import {planLiveDocumentStorage} from "./garage-live-document-storage.mjs";
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("Live state read aborted."));});
// Compare the exact physical row, not only the timestamp: compaction does
// not change logical record identity or the savedAt value.
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Read physical state before the write transaction. Only compact references
// require asynchronous vault access; no crypto or network waits inside IDB writes.
export const hasLiveDocumentReferences=state=>(state?.sourceDocuments||[]).some(row=>row?.source?.syncFileRef!==undefined);
export async function hydrateLiveDocumentState(db,state){
 return hasLiveDocumentReferences(state)?createLocalDocumentVault(db).hydrate(state):state;
}
export async function stageLiveDocumentState(db){
 const tx=db.transaction("state","readonly"),end=done(tx);
 const row=await request(tx.objectStore("state").get("current"));await end;
 const raw=row?.value;
 return {raw,full:await hydrateLiveDocumentState(db,raw)};
}
export function verifiedTransactionState(staged,raw){
 if(!same(staged.raw,raw))throw Error("Saved records changed during synchronization preparation. Retry from the current database.");
 return staged.full;
}
export function replaceLiveDocumentRow(db,expected,replacement){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("state","readwrite"),store=tx.objectStore("state");
  let failure;
  tx.oncomplete=()=>resolve(true);
  tx.onabort=()=>reject(failure||tx.error||Error("Live document transaction aborted."));
  const req=store.get("current");
  req.onsuccess=()=>{try{
   if(!same(req.result?.value,expected))throw Error("Saved records changed during document maintenance.");
   store.put({key:"current",value:replacement});
  }catch(e){failure=e;tx.abort();}};
 });
}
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
 // Explicit migration primitive for isolated lifecycle tests. The UI must not
 // call this until every direct IndexedDB consumer supports references.
 async function migrate(expectedSavedAt,{restore=false}={}){
  const raw=await readRaw();
  if(!raw||raw.savedAt!==expectedSavedAt)throw Error("Saved records changed. Reload before migrating.");
  const full=await vault.hydrate(raw);
  const plan=await planLiveDocumentStorage(full,vault);
  const next=restore?full:plan.compact;
  if(same(raw,next))return {...plan.report,changed:false};
  await replaceLiveDocumentRow(db,raw,next);
  return {...plan.report,changed:true,liveStateChanged:true,restore};
 }
 return {read,readRaw,prepare,migrate,hydrate:state=>vault.hydrate(state)};
}
