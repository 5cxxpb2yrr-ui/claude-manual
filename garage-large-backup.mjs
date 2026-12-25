// Chunked portable backup transport. Whole payload never buffers in Worker.
// Small v1 portable snapshots and synchronization baseline limits are unchanged.
const HASH=/^[a-f0-9]{64}$/;
export const LARGE_BACKUP_CHUNK_BYTES=4*1024*1024;
export const LARGE_BACKUP_MAX_BYTES=64*1024*1024;
const MIN=16*1024*1024,MAX_MANIFEST=8192;
const headers={"cache-control":"private, no-store","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin"};
const json=(status,value)=>new Response(JSON.stringify(value),{status,headers:{...headers,"content-type":"application/json; charset=utf-8"}});
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const sha=async bytes=>hex(await crypto.subtle.digest("SHA-256",bytes));
const chunkKey=(user,hash)=>"backup-chunks/v1/"+user+"/"+hash;
const manifestKey=(user,id)=>"backup-chunk-manifests/v1/"+user+"/"+id;
const manifestPrefix=user=>"backup-chunk-manifests/v1/"+user+"/";
const devicePattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validName=n=>typeof n==="string"&&n.trim()&&n.length<=48&&!/[\u0000-\u001f\u007f]/.test(n);
async function bounded(request,max){
 const d=request.headers.get("content-length");
 if(d!==null&&(!/^\d+$/.test(d)||Number(d)>max))throw Error("size");
 const reader=request.body?.getReader();if(!reader)throw Error("body");
 // Fixed upper bound; no array of fragments or full portable payload.
 const out=new Uint8Array(max);let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;if(size+value.byteLength>max){await reader.cancel();throw Error("size");}out.set(value,size);size+=value.byteLength;}}
 finally{reader.releaseLock();}
 if(!size||d!==null&&Number(d)!==size)throw Error("body");
 return out.subarray(0,size);
}
function checkedManifest(raw){
 if(!raw||raw.version!==1||raw.format!=="portable-json-chunks"||!HASH.test(raw.id||"")||!Number.isSafeInteger(raw.bytes)||raw.bytes<=MIN||raw.bytes>LARGE_BACKUP_MAX_BYTES||!Array.isArray(raw.chunks)||raw.chunks.length!==Math.ceil(raw.bytes/LARGE_BACKUP_CHUNK_BYTES))throw Error("manifest");
 const chunks=raw.chunks.map((c,i)=>{
  const size=Math.min(LARGE_BACKUP_CHUNK_BYTES,raw.bytes-i*LARGE_BACKUP_CHUNK_BYTES);
  if(!c||!HASH.test(c.sha256||"")||c.bytes!==size)throw Error("manifest");
  return {sha256:c.sha256,bytes:size};
 });
 return {version:1,format:"portable-json-chunks",id:raw.id,bytes:raw.bytes,chunks};
}
async function verifiedChunk(bucket,user,chunk){
 const object=await bucket.get(chunkKey(user,chunk.sha256));
 if(!object||object.size!==chunk.bytes)throw Error("missing chunk");
 const bytes=new Uint8Array(await object.arrayBuffer());
 if(bytes.length!==chunk.bytes||await sha(bytes)!==chunk.sha256)throw Error("chunk checksum");
 return bytes;
}
export async function getLargeBackupManifest(bucket,user,id){
 if(!HASH.test(user||"")||!HASH.test(id||""))throw Error("manifest identity");
 const object=await bucket.get(manifestKey(user,id));if(!object)return null;
 if(object.size>MAX_MANIFEST)throw Error("manifest size");
 const manifest=checkedManifest(JSON.parse(await object.text()));
 if(manifest.id!==id||object.customMetadata?.backupSha256!==id||Number(object.customMetadata?.backupBytes)!==manifest.bytes)throw Error("manifest identity");
 return {manifest,object};
}
export async function readLargeBackupChunk(bucket,user,manifest,index){
 if(!Number.isSafeInteger(index)||index<0||index>=manifest.chunks.length)throw Error("chunk index");
 return verifiedChunk(bucket,user,manifest.chunks[index]);
}
const defaultHasher=()=>{
 // Native Cloudflare stream hashes incrementally without retaining bytes.
 if(typeof crypto.DigestStream!=="function")throw Error("Streaming digest unavailable");
 const stream=new crypto.DigestStream("SHA-256"),writer=stream.getWriter();
 return {update:bytes=>writer.write(bytes),finish:async()=>{await writer.close();return hex(await stream.digest);},abort:()=>writer.abort()};
};
export async function serveLargeBackup(request,bucket,user,path,{makeHasher=defaultHasher}={}){
 if(!HASH.test(user||""))return json(403,{error:"Backup identity unavailable."});
 const url=new URL(request.url),method=request.method;
 if(method!=="GET"&&(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site"))return json(403,{error:"Same-origin backup request required."});
 try{
  const chunkUpload=/^large-snapshots\/chunks\/([a-f0-9]{64})$/.exec(path);
  if(chunkUpload&&method==="PUT"){
   if(request.headers.get("content-type")!=="application/octet-stream")return json(415,{error:"Binary backup chunk required."});
   const id=chunkUpload[1],bytes=await bounded(request,LARGE_BACKUP_CHUNK_BYTES);
   if(await sha(bytes)!==id)return json(400,{error:"Backup chunk checksum mismatch."});
   const result=await bucket.put(chunkKey(user,id),bytes,{onlyIf:{etagDoesNotMatch:"*"},sha256:id,httpMetadata:{contentType:"application/octet-stream"}});
   await verifiedChunk(bucket,user,{sha256:id,bytes:bytes.byteLength});
   return json(result?201:200,{sha256:id,bytes:bytes.byteLength,verified:true});
  }
  if(path==="large-snapshots"&&method==="POST"){
   if(!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")||""))return json(415,{error:"JSON manifest required."});
   const raw=await bounded(request,MAX_MANIFEST),manifest=checkedManifest(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)));
   const deviceId=request.headers.get("x-backup-device-id"),encoded=request.headers.get("x-backup-device-name");
   let name;try{name=encoded===null?null:decodeURIComponent(encoded);}catch{return json(400,{error:"Invalid device identity."});}
   if((deviceId!==null||encoded!==null)&&(!devicePattern.test(deviceId||"")||!validName(name)))return json(400,{error:"Invalid device identity."});
   const hasher=makeHasher();
   try{
    for(const part of manifest.chunks)await hasher.update(await verifiedChunk(bucket,user,part));
    if(await hasher.finish()!==manifest.id)return json(400,{error:"Complete backup checksum mismatch."});
   }catch{await hasher.abort?.().catch(()=>{});return json(409,{error:"Backup chunks are incomplete or unverified. Retry the backup."});}
   // No unverified manifest becomes visible. Semantic portable validation is
   // performed on the device before upload and again before any restore.
   const encodedManifest=new TextEncoder().encode(JSON.stringify(manifest));
   const saved=await bucket.put(manifestKey(user,manifest.id),encodedManifest,{onlyIf:{etagDoesNotMatch:"*"},sha256:await sha(encodedManifest),httpMetadata:{contentType:"application/json"},customMetadata:{backupSha256:manifest.id,backupBytes:String(manifest.bytes),...(deviceId?{deviceId,deviceName:name.trim()}:{})}});
   const stored=await getLargeBackupManifest(bucket,user,manifest.id);
   if(!stored||JSON.stringify(stored.manifest)!==JSON.stringify(manifest))return json(502,{error:"Stored backup manifest verification failed."});
   return json(saved?201:200,{id:manifest.id,bytes:manifest.bytes,format:manifest.format,uploadedAt:stored.object.uploaded.toISOString(),verified:true,validation:"complete-byte-checksum"});
  }
  if(path==="large-snapshots"&&method==="GET"){
   const list=await bucket.list({prefix:manifestPrefix(user),limit:100,cursor:url.searchParams.get("cursor")||undefined,include:["customMetadata"]});
   const items=list.objects.flatMap(object=>{
    const id=object.key.slice(manifestPrefix(user).length),m=object.customMetadata||{},bytes=Number(m.backupBytes);
    return HASH.test(id)&&m.backupSha256===id&&Number.isSafeInteger(bytes)&&bytes>MIN&&bytes<=LARGE_BACKUP_MAX_BYTES?[{id,bytes,format:"portable-json-chunks",uploadedAt:object.uploaded.toISOString(),...(devicePattern.test(m.deviceId||"")&&validName(m.deviceName)?{deviceId:m.deviceId,deviceName:m.deviceName}:{})}]:[];
   });
   return json(200,{items,cursor:list.truncated?list.cursor:null});
  }
  const match=/^large-snapshots\/([a-f0-9]{64})(?:\/chunk\/(\d+))?$/.exec(path);
  if(match&&method==="GET"){
   const stored=await getLargeBackupManifest(bucket,user,match[1]);if(!stored)return json(404,{error:"Backup not found."});
   if(match[2]===undefined)return json(200,stored.manifest);
   const index=Number(match[2]);if(!Number.isSafeInteger(index)||index<0||index>=stored.manifest.chunks.length)return json(404,{error:"Backup chunk not found."});
   const bytes=await readLargeBackupChunk(bucket,user,stored.manifest,index);
   return new Response(bytes,{headers:{...headers,"content-type":"application/octet-stream","x-backup-chunk-sha256":stored.manifest.chunks[index].sha256}});
  }
  return json(405,{error:"Unsupported large backup operation."});
 }catch(e){return json(e.message==="size"?413:400,{error:"Large backup data unavailable or invalid. Existing backups retained."});}
}
