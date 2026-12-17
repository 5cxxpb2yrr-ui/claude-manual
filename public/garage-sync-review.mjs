import {createDocumentCodec,decodeDocumentPage} from "./garage-sync-document-codec.mjs";
import {createAttachmentTransport} from "./garage-sync-attachments.mjs";
// Explicit, read-only conflict review. No writes, acknowledgement, or automatic resolution.
import {planClientPull} from "./garage-sync-client.mjs";
import {validateSyncState} from "./garage-sync-validator.mjs";
import {CHECKPOINT_KEY} from "./garage-sync-storage.mjs";
import {scanJournal} from "./garage-sync-journal.mjs";
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const fields=new Set(["name","title","description","displayDescription","partNumber","quantity","reservedQuantity","unitCost","storageLocation","status","mileage","date","vehicleId","assignedVehicleId","unit"]);
function display(record,key){
 if(record==null)return "Record absent";
 if(!Object.prototype.hasOwnProperty.call(record,key))return "Not set";
 const value=record[key];
 if(value===null)return "Not set";
 return ["string","number","boolean"].includes(typeof value)?String(value).slice(0,200):"Structured value";
}
export function describeConflicts({localState,pending,page,deviceId}){
 const rows=[],seen=new Set();
 for(const entry of page.entries||[]){
  if(entry.deviceId===deviceId)continue;
  for(const op of entry.batch?.operations||[]){
   if(!["create","update","delete"].includes(op.kind)||typeof op.collection!=="string"||typeof op.recordId!=="string")continue;
   const matches=pending.flatMap(b=>(b.operations||[]).filter(l=>l.collection===op.collection&&l.recordId===op.recordId));
   if(!matches.length)continue;
   const key=JSON.stringify([entry.revision,op.collection,op.recordId]);if(seen.has(key))continue;seen.add(key);
   const local=(localState[op.collection]||[]).find(r=>String(r.id)===op.recordId),remote=op.after;
   const changed=[...new Set([...Object.keys(local||{}),...Object.keys(remote||{})])].filter(k=>k!=="id"&&!equal(local?.[k],remote?.[k]));
   rows.push({revision:entry.revision,collection:op.collection,recordId:op.recordId,localKind:matches.at(-1).kind,remoteKind:op.kind,protected:["inventory","inventoryLedger"].includes(op.collection),fields:changed.filter(k=>fields.has(k)).slice(0,12).map(k=>({name:k,local:display(local,k),server:display(remote,k)})),otherChanges:changed.filter(k=>!fields.has(k)).length});
   if(rows.length>=25)return rows;
  }
 }
 return rows;
}
export function reviewSyncPage(input){
 const result=planClientPull({...input,validateState:validateSyncState});
 if(result.status==="candidate")return {status:"compatible",revision:result.checkpoint.current.revision,remaining:result.pending.length,hasMore:result.hasMore,rows:[]};
 return {status:"review-required",code:result.conflict.code,reason:result.conflict.reason??"",differences:result.conflict.differences||[],diagnostic:result.conflict.diagnostic??null,rows:describeConflicts(input)};
}
async function readRawReviewSnapshot(db){
 return new Promise((resolve,reject)=>{
  if(!db){reject(Error("Local database unavailable"));return;}
  const tx=db.transaction(["state","meta"],"readonly"),s=tx.objectStore("state"),m=tx.objectStore("meta"),pending=[];
  const current=s.get("current"),checkpoint=m.get(CHECKPOINT_KEY);let error;
  tx.oncomplete=()=>resolve({localState:current.result?.value,checkpoint:checkpoint.result?.value,pending});
  tx.onabort=()=>reject(error||tx.error||Error("Conflict review read aborted"));
  scanJournal(m,slots=>{for(const slot of slots)if(slot.batch)pending.push(slot.batch);},e=>{error=e;tx.abort();});
 });
}
export async function readReviewSnapshot(db){
 const snapshot=await readRawReviewSnapshot(db);
 const state=snapshot.localState;
 if(state&&(state.sourceDocuments||[]).some(row=>row.source?.syncFileRef!==undefined)){
  const {createLocalDocumentVault}=await import("./garage-document-vault.mjs");
  snapshot.localState=await createLocalDocumentVault(db).hydrate(state);
 }
 return snapshot;
}
export async function inspectRemoteConflicts(db,deviceId,fetcher=fetch){
 const snapshot=await readReviewSnapshot(db);
 if(!snapshot.checkpoint)return {status:"baseline-required",rows:[]};
 if(!deviceId)throw Error("Register this device first.");
 const response=await fetcher("/api/garage-backup/sync/delta?documentWire=1&after="+encodeURIComponent(snapshot.checkpoint.current.revision),{credentials:"same-origin",redirect:"error",cache:"no-store",headers:{"x-backup-device-id":deviceId}});
 if(!response.ok){
  const ray=response.headers.get("cf-ray"),reference=ray&&/^[a-f0-9-]{1,64}$/i.test(ray)?" · Request "+ray:"";
  throw Error("Remote conflict review unavailable (HTTP "+response.status+" · sync/delta"+reference+"). Local changes retained.");
 }
 const raw=await response.json(),freshCodec=()=>createDocumentCodec(createAttachmentTransport({deviceId,fetcher}));
 const page=raw.documentWire===1?await decodeDocumentPage(raw,freshCodec(),{deviceId,pending:snapshot.pending,freshCodec}):raw;
 return reviewSyncPage({...snapshot,page,deviceId});
}
