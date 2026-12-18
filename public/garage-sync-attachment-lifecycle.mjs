import {attachmentDescriptors,normalizeAttachmentState} from "./garage-sync-attachment-state.mjs";
import {createAttachmentTransport,describeAttachmentBytes} from "./garage-sync-attachments.mjs";
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("Attachment transaction aborted"));});
async function readRow(db,id){
 if(!db.objectStoreNames.contains("attachments"))return null;
 const tx=db.transaction("attachments","readonly"),end=done(tx),row=await request(tx.objectStore("attachments").get(id));await end;return row;
}
function blobOf(row){
 if(row?.bytes instanceof ArrayBuffer&&row.bytes.byteLength)return new Blob([row.bytes],{type:row.type||"application/octet-stream"});
 return row?.blob instanceof Blob?row.blob:null;
}
async function verifiedLocal(db,d){
 const row=await readRow(db,d.id);if(!row)return null;
 const blob=blobOf(row);
 if(!blob)throw Error("Existing attachment is unreadable. Original retained.");
 const actual=await describeAttachmentBytes(blob);
 if(actual.sha256!==d.sha256||actual.size!==d.size||blob.type!==d.type)throw Error("Existing attachment differs. Original retained.");
 return blob;
}
async function storeMissing(db,d,bytes){
 if(await verifiedLocal(db,d))return;
 const tx=db.transaction("attachments","readwrite"),end=done(tx),store=tx.objectStore("attachments");
 // add, not put: a concurrent writer must never be overwritten.
 store.add({id:d.id,bytes,name:d.name,type:d.type,createdAt:new Date().toISOString()});
 try{await end;}catch(e){if(!await verifiedLocal(db,d))throw e;}
 if(!await verifiedLocal(db,d))throw Error("Downloaded attachment could not be verified.");
}
export function createAttachmentLifecycle({db,deviceId,fetcher}){
 const transport=createAttachmentTransport({deviceId,fetcher}),uploaded=new Set();
 const readLocal=async id=>blobOf(await readRow(db,id));
 async function prepareBaseline(remote,local,{persist=false}={}){
  const a=await normalizeAttachmentState(remote),b=await normalizeAttachmentState(local,readLocal);
  if(persist)for(const d of b.files)await storeMissing(db,d,await d.blob.arrayBuffer());
  return {remote:a.state,local:b.state};
 }
 async function uploadBatch(batch){
  for(const op of batch.operations||[]){
   if(!["logs","projects"].includes(op.collection)||!op.after||!["create","update"].includes(op.kind))continue;
   for(const d of attachmentDescriptors({logs:[op.after]})){
    const blob=await verifiedLocal(db,d);if(!blob)throw Error("Original attachment unavailable. Record retained.");
    if(uploaded.has(d.sha256))continue;
    const receipt=await transport.upload(blob);
    if(receipt.sha256!==d.sha256||receipt.size!==d.size)throw Error("Attachment changed during upload.");
    uploaded.add(d.sha256);
   }
  }
 }
 async function prepareIncoming(state){
  for(const d of attachmentDescriptors(state)){
   if(await verifiedLocal(db,d))continue;
   const bytes=await transport.download(d);
   await storeMissing(db,d,bytes);
  }
 }
 return {prepareBaseline,uploadBatch,prepareIncoming};
}
