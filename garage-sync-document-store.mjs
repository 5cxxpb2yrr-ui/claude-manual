// Owner-scoped immutable original files share the verified attachment store.
import {createDocumentCodec} from "./public/garage-sync-document-codec.mjs";
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
export function createStoredDocumentCodec(bucket,owner){
 if(!/^[a-f0-9]{64}$/.test(owner))throw Error("Invalid document principal.");
 const key=id=>"sync-attachments/v1/"+owner+"/"+id;
 async function download(d){
  const object=await bucket.get(key(d.sha256));
  if(!object||object.size!==d.size)throw Error("Original document bytes unavailable.");
  const bytes=await object.arrayBuffer();
  if(bytes.byteLength!==d.size||await hash(bytes)!==d.sha256)throw Error("Original document integrity failure.");
  return bytes;
 }
 // R2 validates the supplied SHA-256 at PUT and exposes that native checksum
 // on HEAD. Never substitute user-defined metadata or ETag for a SHA-256.
 async function verify(d){
  if(typeof bucket.head==="function"){
   const stored=await bucket.head(key(d.sha256));
   if(!stored||stored.size!==d.size)throw Error("Original document bytes unavailable.");
   const checksum=stored.checksums?.sha256;
   if(checksum!==undefined){
    const actual=Array.from(new Uint8Array(checksum),b=>b.toString(16).padStart(2,"0")).join("");
    if(actual!==d.sha256)throw Error("Original document integrity failure.");
    return;
   }
  }
  await download(d);
 }
 async function upload(blob,d){
  const bytes=new Uint8Array(await blob.arrayBuffer());
  await bucket.put(key(d.sha256),bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:d.sha256,httpMetadata:{contentType:"application/octet-stream"}});
  await verify(d);return d;
 }
 return createDocumentCodec({upload,download,verify});
}
