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
export function createDocumentCodec({upload,download}){
 const cache=new Map();
 async function encode(row,{allowReference=false}={}){
  if(!row?.source)return row;
  const s=row.source;check(s);
  if(s.syncFileRef!==undefined){
   if(!allowReference||s.syncFileRef!==1||Object.hasOwn(s,"base64"))throw Error("Unexpected document reference.");
   return row;
  }
  const prior=cache.get(s.sha256);
  if(prior&&(prior.base64!==s.base64||prior.size!==s.size))throw Error("Conflicting original document bytes.");
  if(!prior){
   const blob=new Blob([bytesOf(s)],{type:s.type}),d=await describeAttachmentBytes(blob);
   if(d.sha256!==s.sha256||d.size!==s.size)throw Error("Original document checksum mismatch.");
   const receipt=await upload(blob,d);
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
 return {encodeBatch:(b,options)=>batch(b,r=>encode(r,options)),decodeBatch:b=>batch(b,decode),encodeState:(s,options)=>state(s,r=>encode(r,options)),decodeState:s=>state(s,decode)};
}
export async function decodeDocumentPage(page,codec){
 if(!page||!Array.isArray(page.entries))return page;
 const entries=[];for(const entry of page.entries)entries.push({...entry,batch:await codec.decodeBatch(entry.batch)});
 return {...page,entries};
}
