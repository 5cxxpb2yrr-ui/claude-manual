// Immutable local originals in the existing attachments store. No record or
// checkpoint is rewritten by this preparation step.
import {createDocumentCodec} from "./garage-sync-document-codec.mjs";
import {describeAttachmentBytes} from "./garage-sync-attachments.mjs";
const key=sha=>"document-original-v1:"+sha;
const done=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error("Local original transaction aborted."));});
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const same=(a,b)=>a.byteLength===b.byteLength&&a.every((v,i)=>v===b[i]);
export function createLocalDocumentVault(db){
 if(!db?.objectStoreNames.contains("attachments"))throw Error("Local original storage unavailable.");
 async function read(sha){
  const tx=db.transaction("attachments","readonly"),end=done(tx);
  const result=await request(tx.objectStore("attachments").get(key(sha)));await end;return result;
 }
 async function download({sha256,size}){
  const row=await read(sha256);
  if(!row||row.id!==key(sha256)||row.sha256!==sha256||!(row.bytes instanceof ArrayBuffer)||row.bytes.byteLength!==size)throw Error("Verified local original unavailable.");
  const actual=await describeAttachmentBytes(new Blob([row.bytes]));
  if(actual.sha256!==sha256||actual.size!==size)throw Error("Local original checksum mismatch.");
  return row.bytes;
 }
 async function upload(blob,d){
  const actual=await describeAttachmentBytes(blob);
  if(actual.sha256!==d.sha256||actual.size!==d.size)throw Error("Local original checksum mismatch.");
  const bytes=await blob.arrayBuffer(),id=key(d.sha256);
  const prior=await read(d.sha256);
  if(prior){await download(d);return d;}
  const tx=db.transaction("attachments","readwrite"),end=done(tx),store=tx.objectStore("attachments");
  const existing=store.get(id);
  existing.onsuccess=()=>{
   if(existing.result){
    const r=existing.result;
    if(r.sha256!==d.sha256||!(r.bytes instanceof ArrayBuffer)||!same(new Uint8Array(r.bytes),new Uint8Array(bytes)))tx.abort();
   }else store.add({id,sha256:d.sha256,bytes,type:"application/octet-stream",createdAt:new Date().toISOString()});
  };
  await end;await download(d);return d;
 }
 async function prepare(state){
  const codec=createDocumentCodec({upload,download}),compact=await codec.encodeState(state),originals=new Map();let embeddedBytes=0;
  for(const row of state.sourceDocuments||[]){
   if(!row.source)continue;
   embeddedBytes+=row.source.base64.length;originals.set(row.source.sha256,row.source.size);
  }
  const verifiedBytes=[...originals.values()].reduce((a,b)=>a+b,0);
  return {compact,report:{documents:(state.sourceDocuments||[]).length,originals:originals.size,embeddedBytes,verifiedBytes,verified:true}};
 }
 async function hydrate(state){return createDocumentCodec({upload,download}).decodeState(state);}
 return {prepare,hydrate,download,prepareBatch:batch=>createDocumentCodec({upload,download}).encodeBatch(batch,{allowReference:true}),hydrateBatch:batch=>createDocumentCodec({upload,download}).decodeBatch(batch)};
}
