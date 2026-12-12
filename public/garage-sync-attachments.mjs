// Verified byte transfer; intentionally independent of record application.
// Never overwrite existing local attachment bytes or acknowledge a record here.
const MAX=15*1024*1024,HASH=/^[a-f0-9]{64}$/;
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),n=>n.toString(16).padStart(2,"0")).join("");
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export async function describeAttachmentBytes(blob){
 if(!(blob instanceof Blob)||blob.size<1||blob.size>MAX)throw Error("Attachment exceeds verified transfer limit.");
 const bytes=await blob.arrayBuffer();
 if(bytes.byteLength!==blob.size)throw Error("Incomplete attachment bytes.");
 return {sha256:await digest(bytes),size:blob.size};
}
export function createAttachmentTransport({deviceId,fetcher=fetch}={}){
 if(!uuid.test(deviceId||""))throw Error("Registered device required.");
 const opts={credentials:"same-origin",redirect:"error",cache:"no-store"};
 const path=id=>"/api/garage-backup/sync/attachments/"+id;
 const headers={"x-backup-device-id":deviceId};
 async function upload(blob){
  const descriptor=await describeAttachmentBytes(blob);
  const response=await fetcher(path(descriptor.sha256),{...opts,method:"POST",headers:{...headers,"content-type":"application/octet-stream","x-sync-sha256":descriptor.sha256},body:blob});
  if(!response.ok)throw Error("Attachment upload unavailable ("+response.status+").");
  const receipt=await response.json();
  if(receipt.verified!==true||receipt.sha256!==descriptor.sha256||receipt.bytes!==descriptor.size)throw Error("Attachment receipt mismatch.");
  return descriptor;
 }
 async function download({sha256,size}){
  if(!HASH.test(sha256||"")||!Number.isSafeInteger(size)||size<1||size>MAX)throw Error("Invalid attachment descriptor.");
  const response=await fetcher(path(sha256),{...opts,headers});
  if(!response.ok||response.headers.get("x-sync-sha256")!==sha256||response.headers.get("content-type")!=="application/octet-stream")throw Error("Attachment retrieval unavailable.");
  const reader=response.body?.getReader();if(!reader)throw Error("Attachment response missing bytes.");
  const chunks=[];let total=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;total+=value.byteLength;if(total>size){await reader.cancel();throw Error("Attachment size mismatch.");}chunks.push(value);}}finally{reader.releaseLock();}
  if(total!==size)throw Error("Attachment size mismatch.");
  const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  if(await digest(bytes)!==sha256)throw Error("Attachment checksum mismatch.");
  return bytes.buffer;
 }
 return {upload,download};
}
