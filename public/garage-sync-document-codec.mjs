// Lossless document transport. Only sourceDocuments.source.base64 is replaced.
// Local records, portable exports and operation identity stay unchanged.
import {describeAttachmentBytes} from "./garage-sync-attachments.mjs";
const MAX=15*1024*1024,HASH=/^[a-f0-9]{64}$/;
const types=new Set(["application/pdf","image/jpeg","image/png","image/webp","image/heic","image/heif","text/plain","text/csv","text/tab-separated-values"]);
function check(source){
 if(!source||!HASH.test(source.sha256||"")||!Number.isSafeInteger(source.size)||source.size<1||source.size>MAX||!types.has(source.type)||typeof source.name!=="string")throw Error("Invalid original document descriptor.");
}
function base64(bytes){
 let binary="";for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
 return btoa(binary);
}
function bytesOf(source){
 check(source);
 if(typeof source.base64!=="string"||source.base64.length!==4*Math.ceil(source.size/3)||!(/^[A-Za-z0-9+/]+={0,2}$/).test(source.base64))throw Error("Invalid original document encoding.");
 const raw=atob(source.base64),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
 if(bytes.length!==source.size||base64(bytes)!==source.base64)throw Error("Original document size or encoding mismatch.");
 return bytes;
}
export function createDocumentCodec({upload,download,verify}){
 const cache=new Map();
 async function remember(s){
  const prior=cache.get(s.sha256);
  if(prior){
   if(prior.base64!==s.base64||prior.size!==s.size)throw Error("Conflicting original document bytes.");
   return null;
  }
  const blob=new Blob([bytesOf(s)],{type:s.type}),d=await describeAttachmentBytes(blob);
  if(d.sha256!==s.sha256||d.size!==s.size)throw Error("Original document checksum mismatch.");
  return {blob,d};
 }
 async function encode(row,{allowReference=false}={}){
  if(!row?.source)return row;
  const s=row.source;check(s);
  if(s.syncFileRef!==undefined){
   if(!allowReference||s.syncFileRef!==1||Object.hasOwn(s,"base64"))throw Error("Unexpected document reference.");
   return row;
  }
  const verified=await remember(s);
  if(verified){
   const {blob,d}=verified,receipt=await upload(blob,d);
   if(receipt.sha256!==d.sha256||receipt.size!==d.size)throw Error("Original document upload receipt mismatch.");
   cache.set(s.sha256,{base64:s.base64,size:s.size});
  }
  const {base64:discard,...metadata}=s;
  return {...row,source:{...metadata,syncFileRef:1}};
 }
 async function decode(row){
  if(!row?.source||row.source.syncFileRef===undefined)return row;
  const s=row.source;check(s);
  if(s.syncFileRef!==1||Object.hasOwn(s,"base64"))throw Error("Invalid original document reference.");
  let data=cache.get(s.sha256);
  if(!data){
   const bytes=new Uint8Array(await download({sha256:s.sha256,size:s.size}));
   const d=await describeAttachmentBytes(new Blob([bytes]));
   if(d.sha256!==s.sha256||d.size!==s.size)throw Error("Original document checksum mismatch.");
   data={base64:base64(bytes),size:bytes.length};cache.set(s.sha256,data);
  }
  if(data.size!==s.size)throw Error("Conflicting original document size.");
  const {syncFileRef:discard,...metadata}=s;
  return {...row,source:{...metadata,base64:data.base64}};
 }
 async function batch(batch,transform){
  const operations=[];
  for(const op of batch.operations||[]){
   if(op.collection!=="sourceDocuments"||!["create","update","delete"].includes(op.kind)){operations.push(op);continue;}
   const next={...op};
   for(const field of ["before","after"])if(Object.hasOwn(op,field))next[field]=await transform(op[field]);
   operations.push(next);
  }
  return {...batch,operations};
 }
 async function state(state,transform){
  if(!Array.isArray(state.sourceDocuments))return state;
  const rows=[];for(const row of state.sourceDocuments)rows.push(await transform(row));
  return {...state,sourceDocuments:rows};
 }
 async function seedBatch(b){
  for(const op of b.operations||[]){
   if(op.collection!=="sourceDocuments"||!["create","update","delete"].includes(op.kind))continue;
   for(const row of [op.before,op.after]){
    const s=row?.source;if(!s?.base64)continue;
    check(s);await remember(s);cache.set(s.sha256,{base64:s.base64,size:s.size});
   }
  }
 }
 // Verify immutable originals directly in binary form. Unrelated revisions
 // must not expand them to base64 and upload them again.
 async function verifyCompactState(state){
  const checked=new Map();
  for(const row of state.sourceDocuments||[]){
   if(!row?.source)continue;
   const s=row.source;check(s);
   if(s.syncFileRef!==1||Object.hasOwn(s,"base64"))throw Error("Expected compact original document reference.");
   if(checked.has(s.sha256)){if(checked.get(s.sha256)!==s.size)throw Error("Conflicting original document size.");continue;}
   if(verify)await verify({sha256:s.sha256,size:s.size});
   else{
    const bytes=await download({sha256:s.sha256,size:s.size}),d=await describeAttachmentBytes(new Blob([bytes]));
    if(d.sha256!==s.sha256||d.size!==s.size)throw Error("Original document checksum mismatch.");
   }
   checked.set(s.sha256,s.size);
  }
 }
 async function verifyCompactBatch(b){
  const rows=[];
  for(const op of b.operations||[]){
   if(op.collection!=="sourceDocuments"||!["create","update","delete"].includes(op.kind))continue;
   for(const field of ["before","after"])if(Object.hasOwn(op,field))rows.push(op[field]);
  }
  if(rows.some(row=>row?.source&&(row.source.syncFileRef!==1||Object.hasOwn(row.source,"base64"))))return false;
  await verifyCompactState({sourceDocuments:rows});return true;
 }
 return {verifyCompactBatch,encodeBatch:(b,options)=>batch(b,r=>encode(r,options)),decodeBatch:b=>batch(b,decode),encodeState:(s,options)=>state(s,r=>encode(r,options)),decodeState:s=>state(s,decode),seedBatch,verifyCompactState};
}
export async function decodeDocumentPage(page,codec,{deviceId,pending,freshCodec}={}){
 if(!page||!Array.isArray(page.entries))return page;
 const entries=[];
 for(const entry of page.entries){
  const own=deviceId&&entry.deviceId===deviceId?pending?.find(b=>b.id===entry.id):null;
  let decoder=codec;
  // Reuse verified local bytes only for this device's matching receipt. Keep
  // remote entries on the download path and compare the full receipt downstream.
  if(own&&freshCodec){decoder=freshCodec();await decoder.seedBatch(own);}
  entries.push({...entry,batch:await decoder.decodeBatch(entry.batch)});
 }
 return {...page,entries};
}
