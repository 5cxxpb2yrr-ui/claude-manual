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
 async function upload(blob,d){
  const bytes=new Uint8Array(await blob.arrayBuffer());
  await bucket.put(key(d.sha256),bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:d.sha256,httpMetadata:{contentType:"application/octet-stream"}});
  await download(d);return d;
 }
 return createDocumentCodec({upload,download});
}
