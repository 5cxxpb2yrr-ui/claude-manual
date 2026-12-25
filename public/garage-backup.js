(function(root){
"use strict";
const copy=x=>JSON.parse(JSON.stringify(x)),keys=["vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance"];
const validData=v=>typeof v==="string"&&/^data:(?:image\/(?:jpeg|png|webp|gif|heic|heif)|application\/pdf|application\/octet-stream);base64,[A-Za-z0-9+/]+={0,2}$/i.test(v);
const attachments=s=>[...(s.logs||[]),...(s.projects||[])].flatMap(r=>{
 if(r.attachments==null)return [];
 if(!Array.isArray(r.attachments))throw Error("Invalid attachment collection.");
 return r.attachments;
});
function validateAttachment(a){
 if(!a||typeof a!=="object"||Array.isArray(a))throw Error("Invalid attachment record.");
 for(const field of ["dataUrl","data"]){
  const value=a[field];
  if(value!=null&&value!==""&&!validData(value))throw Error("Invalid inline attachment.");
 }
 if(a.dataUrl&&a.data&&a.dataUrl!==a.data)throw Error("Conflicting inline attachment data.");
 if(!a.dataUrl&&!a.data){
  const key=a.storageKey??a.id;
  if(!["string","number"].includes(typeof key)||!String(key).trim()||(typeof key==="number"&&!Number.isFinite(key)))throw Error("Missing attachment reference.");
 }
}
function validateAttachments(state){
 for(const a of attachments(state))validateAttachment(a);
 // Receipt text is local evidence, not executable content. Keep old backups without it valid.
 for(const order of state.vendorOrders||[]){
  const value=order.receiptSearchText;
  if(value!=null&&(typeof value!=="string"||value.length>50000||!order.receiptSource||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)))throw Error("Invalid recognized receipt text.");
 }
}

function validateSourceDocuments(state){
 const docs=state.sourceDocuments;if(docs==null)return;
 if(!Array.isArray(docs))throw Error("Invalid source document collection.");
 const ids=new Set(),hashes=new Set();
 for(const d of docs){
  if(!d||!/^document-[a-f0-9]{64}$/.test(d.id)||ids.has(d.id)||!(/^[a-f0-9]{64}$/.test(d.textHash))||hashes.has(d.textHash)||typeof d.text!=="string"||!d.text.trim()||d.text.length>50000||!Array.isArray(d.links)||!d.links.length)throw Error("Invalid or duplicate source document.");
  ids.add(d.id);hashes.add(d.textHash);
  if(d.source){const a=d.source;if(Object.hasOwn(a,"syncFileRef"))throw Error("Portable backup cannot contain local document references.");const productPhoto=d.kind==="product-lookup"&&d.id==="document-"+d.textHash&&["image/jpeg","image/png","image/webp"].includes(a.type)&&a.size<=524288;if(!/^[a-f0-9]{64}$/.test(a.sha256)||(!productPhoto&&d.id!=="document-"+a.sha256)||typeof a.base64!=="string"||a.base64.length>20971520||typeof a.name!=="string"||!["application/pdf","image/jpeg","image/png","image/webp","image/heic","image/heif","text/plain","text/csv","text/tab-separated-values"].includes(a.type))throw Error("Invalid original document reference.");let bytes;try{bytes=atob(a.base64);}catch{throw Error("Invalid original document encoding.");}if(bytes.length!==a.size||btoa(bytes)!==a.base64||!bytes.length||bytes.length>15728640)throw Error("Invalid original document bytes.");}
  else if(d.id!=="document-"+d.textHash)throw Error("Invalid pasted document identity.");
  for(const l of d.links)if(!l||!["part","purchase","service","reminder"].includes(l.kind)||l.id==null||typeof l.label!=="string")throw Error("Invalid document record link.");
 }
}

function validateReminders(state){
 const vehicles=state.vehicles;
 if(!Array.isArray(vehicles)||!vehicles.some(v=>v&&Object.hasOwn(v,"motorNoteRemindersV1")))return 0;
 if(!root.MotorNoteReminders)throw Error("Reminder validation unavailable.");
 return root.MotorNoteReminders.readVehicles(vehicles).length;
}
// Only locally generated backups may resolve a compact original from the vault.
// Imported backups still pass candidate/inspect independently, with inline bytes.
async function portable(state,read,{hydrateLocalDocuments}={}){
 const hasReferences=value=>(value?.sourceDocuments||[]).some(row=>row?.source?.syncFileRef!==undefined);
 let full=state;
 if(hasReferences(state)){
  if(typeof hydrateLocalDocuments!=="function")throw Error("Portable backup requires verified local original files.");
  full=await hydrateLocalDocuments(copy(state));
  if(hasReferences(full))throw Error("Portable backup contains unresolved original files.");
 }
 const out=copy(full);
 validateReminders(out);
 validateAttachments(out);validateSourceDocuments(out);
 for(const a of attachments(out)){
 const inline=a.dataUrl||a.data;
 const data=validData(inline)?inline:await read(a.storageKey||a.id);
 if(!validData(data))throw Error("Missing or unsupported attachment: "+(a.name||a.id||"unknown"));
 a.dataUrl=data;delete a.data;delete a.storageKey;
 }
 return out;
}
function candidate(base,input,audit){
 if(Array.isArray(input))input={logs:input};
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid backup.");
 if(input.schemaVersion!=null&&Number(input.schemaVersion)>Number(base.schemaVersion))throw Error("Backup requires a newer version.");
 const d=copy(input),out=copy(base);
 for(const [alias,key] of [["serviceLogs","logs"],["partsInventory","inventory"]])if(d[alias]!==undefined){if(d[key]!==undefined)throw Error("Conflicting collections.");d[key]=d[alias];}
 if(!keys.some(k=>d[k]!==undefined))throw Error("No recognized collections.");
 for(const k of keys)if(d[k]!==undefined){if(!Array.isArray(d[k]))throw Error("Invalid collection: "+k);out[k]=d[k];}
 if(d.sourceDocuments!==undefined){out.sourceDocuments=d.sourceDocuments;}else if(keys.every(k=>d[k]!==undefined)){delete out.sourceDocuments;}
 if(d.maintenanceSetupVersion!==undefined){if(!Number.isInteger(d.maintenanceSetupVersion)||d.maintenanceSetupVersion<0)throw Error("Invalid setup version.");out.maintenanceSetupVersion=d.maintenanceSetupVersion;}
 if(d.inventory!==undefined&&d.inventoryLedger===undefined)out.inventoryLedger=[];
 if(d.inventoryLedger!==undefined&&d.inventory===undefined)throw Error("Ledger requires stock.");
 const ids=(rows,k)=>{const set=new Set();for(const r of rows){if(!r||typeof r!=="object"||r.id==null||String(r.id).trim()===""||set.has(String(r.id)))throw Error("Missing or duplicate "+k+" ID.");set.add(String(r.id));}return set;};
 const v=ids(out.vehicles,"vehicle");if(!v.size)throw Error("At least one vehicle is required.");
 for(const k of keys.filter(k=>!["vehicles","inventoryLedger"].includes(k)))ids(out[k],k);
 for(const r of [...out.logs,...out.projects,...out.maintenancePlans]){
 if(r.vehicleId==null||r.vehicleId===""){const n=String(r.vehicle||"").trim().toLowerCase(),matches=out.vehicles.filter(x=>n&&String(x.name||"").trim().toLowerCase()===n);if(matches.length===1)r.vehicleId=matches[0].id;}
 if(!v.has(String(r.vehicleId)))throw Error("Unknown vehicle on record "+r.id+".");
 }
 validateReminders(out);
 validateAttachments(out);validateSourceDocuments(out);
 for(const p of out.inventory){const q=Number(p.quantity),r=Number(p.reservedQuantity||0),c=Number(p.unitCost??0);if(![q,r,c].every(Number.isFinite)||q<0||r<0||r>q||c<0)throw Error("Invalid stock balance or cost.");}
 if(out.inventoryLedger.length){const issues=audit(out.inventoryLedger,out.inventory);if(issues.length)throw Error(issues.join("; "));}
 return out;
}
// Independent inspection: never merge missing collections from the live database
// and never resolve an attachment from local storage.
async function inspect(input,maxSchemaVersion,audit){
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("A complete portable backup is required.");
 if(!Number.isInteger(input.schemaVersion)||input.schemaVersion<1||input.schemaVersion>maxSchemaVersion)throw Error("Unsupported backup schema.");
 for(const k of keys)if(!Object.prototype.hasOwnProperty.call(input,k)||!Array.isArray(input[k]))throw Error("Missing or invalid backup collection: "+k);
 if(!Number.isInteger(input.maintenanceSetupVersion)||input.maintenanceSetupVersion<0)throw Error("Invalid setup version.");
 const checked=candidate({schemaVersion:maxSchemaVersion,...Object.fromEntries(keys.map(k=>[k,[]]))},input,audit);
 const files=attachments(checked);
 let attachmentBytes=0;
 for(const a of files){
  const data=a.dataUrl||a.data;
  if(!validData(data))throw Error("Backup attachment is not portable.");
  const encoded=data.slice(data.indexOf(",")+1);
  let decoded;try{decoded=atob(encoded);}catch{throw Error("Invalid attachment encoding.");}
  if(!decoded.length||btoa(decoded)!==encoded)throw Error("Invalid attachment encoding.");
  attachmentBytes+=decoded.length;
 }
 return {schemaVersion:input.schemaVersion,counts:Object.fromEntries(keys.map(k=>[k,checked[k].length])),attachments:files.length,attachmentBytes,reminderCount:validateReminders(checked),portable:true};
}
// Compare the exact selected snapshot with current local records before a manual restore.
const sha256=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
// Large snapshots preserve the exact portable JSON bytes in a bounded chunk
// transport. Browser validates the full portable state before upload and again
// before restore; the Worker verifies every chunk and whole-file SHA-256.
const largeChunkBytes=4*1024*1024,largeBackupMaxBytes=64*1024*1024;
async function uploadChunkedSnapshot(bytes,deviceHeaders={},progress=()=>{},fetcher=fetch){
 if(!(bytes instanceof Uint8Array)||bytes.length<=16*1024*1024||bytes.length>largeBackupMaxBytes)throw Error("Large backup exceeds the 64 MiB local review limit. Use manual JSON export.");
 const id=await sha256(bytes),chunks=[];
 for(let start=0;start<bytes.length;start+=largeChunkBytes){
  const part=bytes.subarray(start,Math.min(start+largeChunkBytes,bytes.length)),hash=await sha256(part);
  const response=await fetcher("/api/garage-backup/large-snapshots/chunks/"+hash,{method:"PUT",credentials:"same-origin",redirect:"error",headers:{"content-type":"application/octet-stream"},body:part});
  const result=await response.json();
  if(!response.ok||result.verified!==true||result.sha256!==hash||result.bytes!==part.length)throw Error(result.error||"Backup chunk not verified. Retry safely.");
  chunks.push({sha256:hash,bytes:part.length});progress(Math.min(start+part.length,bytes.length),bytes.length);
 }
 const response=await fetcher("/api/garage-backup/large-snapshots",{method:"POST",credentials:"same-origin",redirect:"error",headers:{"content-type":"application/json",...deviceHeaders},body:JSON.stringify({version:1,format:"portable-json-chunks",id,bytes:bytes.length,chunks})});
 const result=await response.json();
 if(!response.ok||result.verified!==true||result.id!==id||result.bytes!==bytes.length||result.format!=="portable-json-chunks")throw Error(result.error||"Complete large backup not verified.");
 return result;
}
async function downloadChunkedSnapshot(row,fetcher=fetch){
 if(!/^[a-f0-9]{64}$/.test(row?.id||"")||!Number.isSafeInteger(row.bytes)||row.bytes<=16*1024*1024||row.bytes>largeBackupMaxBytes)throw Error("Large backup size or identity invalid.");
 const base="/api/garage-backup/large-snapshots/"+row.id,options={credentials:"same-origin",redirect:"error",cache:"no-store"};
 const response=await fetcher(base,options),m=await response.json();
 if(!response.ok||m.version!==1||m.format!=="portable-json-chunks"||m.id!==row.id||m.bytes!==row.bytes||!Array.isArray(m.chunks)||m.chunks.length!==Math.ceil(row.bytes/largeChunkBytes))throw Error("Large backup manifest differs.");
 const bytes=new Uint8Array(row.bytes);
 for(let i=0;i<m.chunks.length;i++){
  const chunk=m.chunks[i],offset=i*largeChunkBytes,expected=Math.min(largeChunkBytes,row.bytes-offset);
  if(!/^[a-f0-9]{64}$/.test(chunk?.sha256||"")||chunk.bytes!==expected)throw Error("Large backup chunk descriptor invalid.");
  const r=await fetcher(base+"/chunk/"+i,options);
  if(!r.ok||r.headers.get("x-backup-chunk-sha256")!==chunk.sha256)throw Error("Large backup chunk unavailable.");
  const part=new Uint8Array(await r.arrayBuffer());if(part.length!==expected||await sha256(part)!==chunk.sha256)throw Error("Large backup chunk checksum differs.");
  bytes.set(part,offset);
 }
 if(await sha256(bytes)!==row.id)throw Error("Complete backup checksum differs.");
 return bytes;
}
async function restoreFingerprint(state){
 const snapshot={...state};delete snapshot.savedAt;
 return sha256(new TextEncoder().encode(JSON.stringify(snapshot)));
}
async function reviewCloudRestore(bytes,id,local,maxSchemaVersion,audit,{chunked=false}={}){
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.byteLength>(chunked?largeBackupMaxBytes:16*1024*1024)||!/^[a-f0-9]{64}$/.test(id)||await sha256(bytes)!==id)throw Error("Cloud backup checksum or size verification failed.");
 const raw=new TextDecoder("utf-8",{fatal:true}).decode(bytes),input=JSON.parse(raw),report=await inspect(input,maxSchemaVersion,audit);
 const localCounts={...Object.fromEntries(keys.map(k=>[k,(local[k]||[]).length])),sourceDocuments:(local.sourceDocuments||[]).length,attachments:attachments(local).length,reminders:validateReminders(local)};
 const incomingCounts={...report.counts,sourceDocuments:(input.sourceDocuments||[]).length,attachments:report.attachments,reminders:report.reminderCount};
 const comparison=Object.keys(localCounts).map(key=>({key,current:localCounts[key],incoming:incomingCounts[key]}));
 const losses=comparison.filter(row=>row.incoming<row.current).map(row=>row.key);
 const substantive=comparison.filter(row=>!["vehicles"].includes(row.key));
 const emptyBackup=substantive.every(row=>row.incoming===0),localPopulated=substantive.some(row=>row.current>0);
 return {raw,id,comparison,losses,blocked:emptyBackup&&localPopulated,localFingerprint:await restoreFingerprint(local),schemaVersion:report.schemaVersion,attachmentBytes:report.attachmentBytes};
}
// Local-only change journal: no transport or automatic merge is authorized.
const journalKeys=[...keys,"sourceDocuments"];
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// Hydration can restore base64 at a different object key position. Compare
// document values structurally while retaining exact equality for physical CAS.
const canonicalDocumentValue=x=>Array.isArray(x)?x.map(canonicalDocumentValue):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonicalDocumentValue(x[k])])):x;
const documentEqual=(a,b)=>equal(canonicalDocumentValue(a),canonicalDocumentValue(b));
function indexRows(rows){
 const indexed=new Map();
 for(const row of rows){if(!row||!["string","number"].includes(typeof row.id)||!String(row.id).trim()||indexed.has(String(row.id)))return null;indexed.set(String(row.id),row);}
 return indexed;
}
function buildChangeBatch(previous,next,{id,sequence,reason}){
 if(!previous)return null; // First persisted state is a baseline, not a series of creates.
 const operations=[];
 for(const collection of journalKeys){
  const before=previous[collection]||[],after=next[collection]||[];
  const compare=collection==="sourceDocuments"?documentEqual:equal;
  if(compare(before,after))continue;
  const old=indexRows(before),updated=indexRows(after);
  if(!old||!updated){operations.push({collection,kind:"replace-collection",before,after});continue;}
  for(const [recordId,row] of old){if(!updated.has(recordId))operations.push({collection,kind:"delete",recordId,before:row});}
  for(const [recordId,row] of updated){if(!old.has(recordId))operations.push({collection,kind:"create",recordId,after:row});else if(!compare(old.get(recordId),row))operations.push({collection,kind:"update",recordId,before:old.get(recordId),after:row});}
  const oldOrder=[...old.keys()],newOrder=[...updated.keys()];
  if(!equal(oldOrder,newOrder))operations.push({collection,kind:"order",before:oldOrder,after:newOrder});
 }
 for(const field of ["schemaVersion","maintenanceSetupVersion"]){if(!equal(previous[field],next[field]))operations.push({kind:"setting",field,before:previous[field]??null,after:next[field]??null});}
 if(!operations.length&&reason!=="Backup recovery")return null;
 if(typeof id!=="string"||!id||!Number.isSafeInteger(sequence)||sequence<1)throw Error("Invalid local change identity.");
 return copy({version:1,id,sequence,createdAt:next.savedAt,reason,reviewRequired:reason==="Backup recovery",operations});
}
// Both state and journal entries share one IndexedDB transaction. Existing schema is unchanged.
function persistJournaledState(db,state,reason,id,expectedSavedAt,prepared=null){
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta"],"readwrite"),store=tx.objectStore("state"),meta=tx.objectStore("meta");
  let failure,batch=null;
  tx.oncomplete=()=>resolve(batch);tx.onabort=()=>reject(failure||tx.error||Error("State and journal write aborted."));tx.onerror=()=>reject(failure||tx.error||Error("State and journal write failed."));
  const previous=store.get("current"),checkpoint=meta.get("sync-checkpoint-v1"),counter=meta.get("sync-journal-sequence-v1");
  counter.onsuccess=()=>{try{
   if((checkpoint.result||prepared)&&((previous.result?.value?.savedAt??null)!==(expectedSavedAt??null)))throw Error("Saved records changed on another tab or device. Reload before saving.");
   const last=counter.result?.value??0;
   if(!Number.isSafeInteger(last)||last<0||last>=Number.MAX_SAFE_INTEGER)throw Error("Invalid local journal sequence.");
   const raw=previous.result?.value;
   if(prepared && !equal(raw,prepared.raw))throw Error("Saved records changed during document preparation. Reload before saving.");
   if(!prepared && (raw?.sourceDocuments||[]).some(row=>row?.source?.syncFileRef!==undefined))throw Error("Compact documents require verified hydration before saving.");
   batch=buildChangeBatch(prepared?prepared.full:raw,state,{id,sequence:last+1,reason});
   if(batch){meta.add({key:"sync-journal-v1:"+id,value:batch});meta.put({key:"sync-journal-sequence-v1",value:batch.sequence});}
   store.put({key:"current",value:state});
  }catch(e){failure=e;tx.abort();}};
 });
}
// Read-only summary: do not expose record payloads or remove unacknowledged batches.
function summarizeJournal(rows,limit=20){
 const recent=[],seen=new Set();let batches=0,operations=0,reviewRequired=0,latestSequence=0;
 for(const row of rows){
  const b=row?.value;
  if(!b||b.version!==1||typeof b.id!=="string"||row.key!=="sync-journal-v1:"+b.id||!Number.isSafeInteger(b.sequence)||b.sequence<1||seen.has(b.sequence)||!Array.isArray(b.operations))throw Error("Invalid local change journal.");
  seen.add(b.sequence);batches++;operations+=b.operations.length;if(b.reviewRequired)reviewRequired++;
  latestSequence=Math.max(latestSequence,b.sequence);
  const counts={};for(const op of b.operations){const kind=op?.kind;if(!["create","update","delete","order","setting","replace-collection"].includes(kind))throw Error("Invalid journal operation.");counts[kind]=(counts[kind]||0)+1;}
  recent.push({id:b.id,sequence:b.sequence,createdAt:b.createdAt,reviewRequired:!!b.reviewRequired,count:b.operations.length,counts});
  recent.sort((a,b)=>b.sequence-a.sequence);if(recent.length>limit)recent.pop();
 }
 return {batches,operations,reviewRequired,latestSequence,recent};
}
async function readJournalSummary(db){
 if(!db)throw Error("IndexedDB unavailable; change journal not active.");
 const {scanJournal}=await import("./garage-sync-journal.mjs");
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("meta","readonly"),store=tx.objectStore("meta");
  let failure,result;
  tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(failure||tx.error||Error("Journal read aborted."));
  scanJournal(store,slots=>{result=summarizeJournal(slots.flatMap(slot=>slot.batch?[{key:"sync-journal-v1:"+slot.batch.id,value:{...slot.batch,operations:slot.batch.operations.map(op=>({kind:op?.kind}))}}]:[]));},e=>{failure=e;tx.abort();});
 });
}

// Read-only detail for a single pending batch. Do not expose inline files, notes,
// credentials or arbitrary nested record payloads in the diagnostic view.
function describeJournalBatch(batch){
 if(!batch||batch.version!==1||!Number.isSafeInteger(batch.sequence)||!Array.isArray(batch.operations))throw Error("Invalid journal batch.");
 const visible=new Set(["quantity","reservedQuantity","unit","unitCost","status","date","mileage","partNumber","storageLocation","assignedVehicleId","vehicleId","name","title","description","displayDescription","onHand","reserved"]);
 const display=v=>v===undefined?"Not present":v===null?"Not set":typeof v==="number"||typeof v==="boolean"?String(v):typeof v==="string"?v.slice(0,180):"Structured value";
 const label=r=>String(r?.displayDescription||r?.description||r?.name||r?.title||r?.serviceType||r?.partNumber||"").slice(0,180);
 return {id:batch.id,sequence:batch.sequence,createdAt:batch.createdAt,reason:String(batch.reason||"Saved change").slice(0,180),reviewRequired:batch.reviewRequired===true,count:batch.operations.length,operations:batch.operations.map((op,i)=>{
  const row={index:i+1,kind:op.kind,collection:op.collection||op.field||"Settings",recordId:op.recordId||"",label:label(op.after)||label(op.before),changes:[],otherFields:[],protected:["inventory","inventoryLedger","sourceDocuments"].includes(op.collection)};
  if(op.kind==="order"||op.kind==="replace-collection"){row.summary=(Array.isArray(op.before)?op.before.length:0)+" → "+(Array.isArray(op.after)?op.after.length:0)+" records";return row;}
  if(op.kind==="setting"){row.changes=[{field:op.field,before:display(op.before),after:display(op.after)}];return row;}
  const before=op.before||{},after=op.after||{};
  const fields=[...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>k!=="id"&&!equal(before[k],after[k]));
  for(const k of fields){if(visible.has(k))row.changes.push({field:k,before:display(before[k]),after:display(after[k])});else if(op.collection==="inventoryLedger"&&["before","after","delta"].includes(k)){for(const q of ["onHand","reserved"]){if(before[k]?.[q]!==undefined||after[k]?.[q]!==undefined)row.changes.push({field:k+"."+q,before:display(before[k]?.[q]),after:display(after[k]?.[q])});}}else row.otherFields.push(k);}
  return row;
 })};
}
async function readJournalBatch(db,sequence){
 if(!db||!Number.isSafeInteger(sequence)||sequence<1)throw Error("Select a journal batch.");
 const {scanJournal}=await import("./garage-sync-journal.mjs");
 return new Promise((resolve,reject)=>{
  const tx=db.transaction("meta","readonly"),store=tx.objectStore("meta");let result,failure;
  tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(failure||tx.error||Error("Journal detail read aborted."));
  scanJournal(store,slots=>{try{const matches=slots.filter(slot=>slot.batch?.sequence===sequence);if(matches.length!==1)throw Error("Batch no longer pending. Refresh the journal.");result=describeJournalBatch(matches[0].batch);}catch(e){failure=e;tx.abort();}},e=>{failure=e;tx.abort();});
 });
}
const api={portable,candidate,attachments,validData,inspect,restoreFingerprint,reviewCloudRestore,uploadChunkedSnapshot,downloadChunkedSnapshot,largeBackupMaxBytes,buildChangeBatch,persistJournaledState,summarizeJournal,readJournalSummary,describeJournalBatch,readJournalBatch};root.MotorNoteBackup=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
