import {comparableSyncState} from "./garage-sync-client.mjs";
import {stageLiveDocumentState,verifiedTransactionState} from "./garage-live-document-adapter.mjs";
import {SYNC_BASELINE_MAX_BYTES,sizeLabel} from "./garage-sync-limits.mjs";
// Local baseline adoption does not replace state or delete journal records.
import {CHECKPOINT_KEY} from "./garage-sync-storage.mjs";
import {scanJournal,BASELINE_COVERAGE_KEY} from "./garage-sync-journal.mjs";
const HASH=/^[a-f0-9]{64}$/;
const MAX=SYNC_BASELINE_MAX_BYTES;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const comparable=x=>JSON.stringify(canonical(comparableSyncState(x)));
export async function verifyBaselineBytes(bytes,snapshotId,validateState){
 if(!HASH.test(snapshotId||"")||typeof validateState!=="function"||!(bytes instanceof Uint8Array)||!bytes.length)throw Error("Invalid baseline download");
 if(bytes.length>MAX)throw Error("Baseline download is "+sizeLabel(bytes.length)+"; limit "+sizeLabel(MAX)+". Local records retained.");
 const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(actual!==snapshotId)throw Error("Baseline checksum mismatch");
 const state=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 if(state?.schemaVersion!==9||!Array.isArray(state.vehicles)||!Array.isArray(state.inventory)||!Array.isArray(state.inventoryLedger))throw Error("Unsupported baseline schema");
 const issues=validateState(state);
 if(!Array.isArray(issues)||issues.length)throw Error("Baseline integrity check failed");
 return state;
}
export async function adoptConfirmedBaseline(db,{bytes,snapshotId,receipt,confirmation,validateState,prepare}={}){
 if(!db||confirmation!=="ADOPT MATCHING BASELINE"||!HASH.test(snapshotId||"")||receipt?.snapshotId!==snapshotId||!["initialized","already-initialized"].includes(receipt.status)||!Number.isSafeInteger(receipt.revision)||receipt.revision<0)throw Error("Explicit verified baseline confirmation required");
 const raw=await verifyBaselineBytes(bytes,snapshotId,prepare?()=>[]:validateState);
 const prepared=prepare?await prepare(raw):null,state=prepared?.state??raw;
 if(validateState(state).length)throw Error("Normalized baseline integrity check failed");
 // A second device may already contain a verified later server state.
 // The session reconstructs it from the checksum-verified original and
 // validated delta pages. Never invent a revision from local record counts.
 const verified=prepared?.current??{revision:0,state,tombstones:[],applied:[]};
 if(!Number.isSafeInteger(verified.revision)||verified.revision<0||verified.revision>receipt.revision||!Array.isArray(verified.tombstones)||!Array.isArray(verified.applied)||comparable(verified.state)!==comparable(state))throw Error("Invalid verified adoption checkpoint.");

 const staged=await stageLiveDocumentState(db);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta"],"readwrite"),s=tx.objectStore("state"),m=tx.objectStore("meta");
  let failure,result;
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(failure||tx.error||Error("Baseline transaction aborted"));
  const current=s.get("current"),checkpoint=m.get(CHECKPOINT_KEY),coverage=m.get(BASELINE_COVERAGE_KEY),sequence=m.get("sync-journal-sequence-v1");
  const fail=code=>{result={status:"review-required",code};};
  scanJournal(m,slots=>{
   if(checkpoint.result){fail("checkpoint-already-exists");return;}
   if(coverage.result||slots.some(x=>x.envelope||x.covered)){fail("prior-sync-history");return;}
   const local=verifiedTransactionState(staged,current.result?.value);
   if(!local||prepared&&(local.savedAt!==prepared.original?.savedAt||comparable(local)!==comparable(prepared.original))||comparable(prepared?.local??local)!==comparable(state)){fail("local-baseline-mismatch");return;}
   const last=sequence.result?.value??0,ids=new Set(),sequences=new Set();
   if(!Number.isSafeInteger(last)||last<0){fail("invalid-journal-sequence");return;}
   for(const slot of slots){
    const b=slot.batch;
    if(!b||b.sequence>last||ids.has(b.id)||sequences.has(b.sequence)){fail("invalid-journal-sequence");return;}
    ids.add(b.id);sequences.add(b.sequence);
   }
   // Preserve the exact reconstructed checkpoint and cover only existing journal slots.
   if(prepared&&comparable(local)!==comparable(state))s.put({key:"current",value:{...state,savedAt:new Date(Math.max(Date.now(),(Date.parse(local.savedAt)||0)+1)).toISOString()}});
   m.add({key:CHECKPOINT_KEY,value:{sourceSnapshotId:snapshotId,current:verified}});
   m.add({key:BASELINE_COVERAGE_KEY,value:{version:1,sourceSnapshotId:snapshotId,throughSequence:last,coveredIds:[...ids],adoptedAt:new Date().toISOString()}});
   result={status:"adopted",revision:verified.revision,serverRevision:receipt.revision,coveredBatches:ids.size};
  },e=>{failure=e;tx.abort();});
 });
}

export const MAIN_ADOPTION_ARCHIVE_KEY="sync-main-adoption-archive-v1";
const exact=x=>JSON.stringify(canonical(x));
// Old local state, physical journal/resolution rows and every original attachment
// are archived in the SAME transaction as the switch. Quota/constraint/abort
// leaves the active database and all journal slots unchanged.

const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const byteView=x=>x instanceof ArrayBuffer?new Uint8Array(x):ArrayBuffer.isView(x)?new Uint8Array(x.buffer,x.byteOffset,x.byteLength):null;
const equalStored=(a,b)=>{
 const x=byteView(a),y=byteView(b);
 if(x||y)return !!x&&!!y&&x.length===y.length&&x.every((v,i)=>v===y[i]);
 if(a instanceof Blob||b instanceof Blob)throw Error("Legacy Blob storage needs independent archive review.");
 if(a===b)return true;
 if(!a||!b||typeof a!=="object"||typeof b!=="object"||Array.isArray(a)!==Array.isArray(b))return false;
 const ka=Object.keys(a).sort(),kb=Object.keys(b).sort();
 return ka.length===kb.length&&ka.every((k,i)=>k===kb[i]&&equalStored(a[k],b[k]));
};
async function archiveDigest(value){
 const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
 async function summarize(x){
  const b=byteView(x);if(b)return {type:"binary",size:b.byteLength,sha256:await hash(b)};
  if(x instanceof Blob)throw Error("Legacy Blob storage needs independent archive review.");
  if(Array.isArray(x))return Promise.all(x.map(summarize));
  if(x&&typeof x==="object"){const o={};for(const k of Object.keys(x).sort())o[k]=await summarize(x[k]);return o;}
  return x;
 }
 return hash(new TextEncoder().encode(JSON.stringify(await summarize(value))));
}
export async function captureMainArchive(db){
 if(!db.objectStoreNames.contains("attachments"))throw Error("Original attachment storage unavailable.");
 const tx=db.transaction(["state","meta","attachments"],"readonly"),end=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
 const [stateRows,metaRows,attachmentRows]=await Promise.all(["state","meta","attachments"].map(k=>req(tx.objectStore(k).getAll())));await end;
 const rows={stateRows,metaRows,attachmentRows};
 return {rows,fingerprint:await archiveDigest(rows)};
}
export function verifyArchiveAfterPreparation(before,after){
 if(!equalStored(before.stateRows,after.stateRows)||!equalStored(before.metaRows,after.metaRows)||before.attachmentRows.some(r=>!equalStored(r,after.attachmentRows.find(x=>x.id===r.id))))throw Error("Local archive changed during attachment preparation. Review again.");
}
export async function adoptReviewedMain(db,{current,snapshotId,expectedLocal,expectedPending,archiveBefore,archiveAfter,validateState,confirmed}={}){
 if(confirmed!==true||!HASH.test(snapshotId||"")||!current||!Number.isSafeInteger(current.revision)||current.revision<1||current.applied?.length!==current.revision||validateState(current.state).length||!db.objectStoreNames.contains("attachments"))throw Error("Explicit verified Main review required.");
 const staged=await stageLiveDocumentState(db);
 if(!staged.full||exact(staged.full)!==exact(expectedLocal))throw Error("Local data changed. Review again.");
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta","attachments"],"readwrite"),state=tx.objectStore("state"),meta=tx.objectStore("meta"),attachments=tx.objectStore("attachments");
  let failure,result;
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(failure||tx.error||Error("Main adoption archive transaction aborted. Local records retained."));
  const active=state.get("current"),allState=state.getAll(),allMeta=meta.getAll(),allAttachments=attachments.getAll();
  const fail=e=>{failure=e;tx.abort();};
  scanJournal(meta,slots=>{try{
   const local=verifiedTransactionState(staged,active.result?.value);
   if(exact(local)!==exact(expectedLocal)||exact(slots.flatMap(x=>x.batch?[x.batch]:[]).sort((a,b)=>a.sequence-b.sequence))!==exact(expectedPending.slice().sort((a,b)=>a.sequence-b.sequence)))throw Error("Local records or journal changed. Review again.");
   if(!equalStored(archiveAfter,{stateRows:allState.result,metaRows:allMeta.result,attachmentRows:allAttachments.result}))throw Error("Local archive changed during switch. Review again.");
   const rows=allMeta.result;if(rows.some(r=>[CHECKPOINT_KEY,BASELINE_COVERAGE_KEY,MAIN_ADOPTION_ARCHIVE_KEY].includes(r.key)))throw Error("Existing baseline or archive requires separate review.");
   const last=rows.find(r=>r.key==="sync-journal-sequence-v1")?.value??0;
   if(!Number.isSafeInteger(last)||last<0||slots.some(x=>x.envelope||x.covered||!x.batch||x.batch.sequence>last))throw Error("Existing journal requires separate review. No records replaced.");
   const ids=slots.map(x=>x.batch.id);
   const createdAt=new Date().toISOString();
   meta.add({key:MAIN_ADOPTION_ARCHIVE_KEY,value:{version:1,createdAt,sourceSnapshotId:snapshotId,adoptedRevision:current.revision,stateRows:archiveBefore.stateRows,metaRows:archiveBefore.metaRows,attachmentRows:archiveBefore.attachmentRows}});
   state.put({key:"current",value:{...current.state,savedAt:new Date(Math.max(Date.now(),(Date.parse(local.savedAt)||0)+1)).toISOString()}});
   meta.add({key:CHECKPOINT_KEY,value:{sourceSnapshotId:snapshotId,current}});
   meta.add({key:BASELINE_COVERAGE_KEY,value:{version:1,sourceSnapshotId:snapshotId,throughSequence:last,coveredIds:ids,adoptedAt:createdAt}});
   result={status:"main-adopted",revision:current.revision,archivedBatches:ids.length,archivedAttachments:archiveBefore.attachmentRows.length};
  }catch(e){fail(e);}},fail);
 });
}
export async function readMainAdoptionArchive(db){
 return new Promise((resolve,reject)=>{const tx=db.transaction("meta","readonly"),r=tx.objectStore("meta").get(MAIN_ADOPTION_ARCHIVE_KEY);r.onsuccess=()=>resolve(r.result?.value??null);r.onerror=()=>reject(r.error);});
}
export async function mainAdoptionArchiveBlob(db){
 const a=await readMainAdoptionArchive(db);if(!a)throw Error("No preserved Main archive on this device.");
 const encode=async x=>{
  if(x instanceof Blob||x instanceof ArrayBuffer||ArrayBuffer.isView(x)){
   const bytes=new Uint8Array(x instanceof Blob?await x.arrayBuffer():x instanceof ArrayBuffer?x:x.buffer.slice(x.byteOffset,x.byteOffset+x.byteLength));
   let s="";for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));
   return {encoding:"base64",type:x instanceof Blob?x.type:"application/octet-stream",bytes:btoa(s)};
  }
  if(Array.isArray(x))return Promise.all(x.map(encode));
  if(x&&typeof x==="object"){const o={};for(const k of Object.keys(x))o[k]=await encode(x[k]);return o;}
  return x;
 };
 return new Blob([JSON.stringify(await encode(a))],{type:"application/json"});
}
