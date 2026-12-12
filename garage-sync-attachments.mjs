// Immutable, owner-scoped binary objects. Only invoked behind the protected
// preview registry's registered-device and feature gates.
const HASH=/^[a-f0-9]{64}$/;
const MAX=15*1024*1024;
const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),n=>n.toString(16).padStart(2,"0")).join("");
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin"};
const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{...headers,"content-type":"application/json"}});
async function bounded(request){
 const raw=request.headers.get("content-length");
 if(raw!==null&&(!/^\d+$/.test(raw)||Number(raw)>MAX))throw Error("size");
 const reader=request.body?.getReader();if(!reader)throw Error("body");
 const chunks=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX){await reader.cancel();throw Error("size");}chunks.push(value);}}finally{reader.releaseLock();}
 if(!length)throw Error("body");
 const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return bytes;
}
export async function serveSyncAttachment(request,bucket,owner,id){
 if(!HASH.test(owner||"")||!HASH.test(id||""))return json(400,{error:"Invalid attachment identity."});
 const key="sync-attachments/v1/"+owner+"/"+id;
 try{
  if(request.method==="POST"){
   const url=new URL(request.url);
   if(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site")return json(403,{error:"Same-origin upload required."});
   if(request.headers.get("content-type")!=="application/octet-stream")return json(415,{error:"Binary attachment required."});
   let bytes;try{bytes=await bounded(request);}catch(e){return json(e.message==="size"?413:400,{error:"Attachment is empty, too large or unreadable."});}
   if(await digest(bytes)!==id||request.headers.get("x-sync-sha256")!==id)return json(400,{error:"Attachment checksum mismatch."});
   const created=await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:id,httpMetadata:{contentType:"application/octet-stream"}});
   const object=await bucket.get(key);
   if(!object||object.size!==bytes.byteLength||await digest(await object.arrayBuffer())!==id)return json(502,{error:"Stored attachment verification failed."});
   return json(created?201:200,{sha256:id,bytes:object.size,verified:true});
  }
  if(request.method==="GET"){
   const object=await bucket.get(key);if(!object)return json(404,{error:"Attachment not found."});
   if(!Number.isSafeInteger(object.size)||object.size<1||object.size>MAX)return json(502,{error:"Invalid stored attachment size."});
   const bytes=await object.arrayBuffer();
   if(bytes.byteLength!==object.size||await digest(bytes)!==id)return json(502,{error:"Stored attachment verification failed."});
   return new Response(bytes,{headers:{...headers,"content-type":"application/octet-stream","content-disposition":"attachment","x-sync-sha256":id}});
  }
  return json(405,{error:"Unsupported attachment operation."});
 }catch{return json(503,{error:"Attachment storage unavailable. Local files retained."});}
}
