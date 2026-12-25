// Drive mirror transport. No tokens are persisted by this module.
const API="https://www.googleapis.com/drive/v3";
const UPLOAD="https://www.googleapis.com/upload/drive/v3/files";
const LIMIT=16*1024*1024;
const idPattern=/^[a-zA-Z0-9_-]{1,200}$/;
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
const fields="id,name,parents,size,sha256Checksum,trashed,webViewLink,appProperties";
export async function mirrorDriveSnapshot({token,folderId,bytes,checksum,environment="preview"},fetcher=(url,options)=>fetch(url,options)){
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>LIMIT)throw Error("Invalid Drive backup input.");
 if(await digest(bytes)!==checksum)throw Error("Drive backup checksum mismatch.");
 return mirrorVerifiedUpload({token,folderId,length:bytes.length,checksum,environment,chunks:1,readChunk:async()=>bytes},fetcher);
}
// Manifest publication already verified full SHA-256; each part is verified
// again by the R2 reader before sending. Drive must verify exact final digest.
export async function mirrorDriveSnapshotChunks({token,folderId,manifest,readChunk,environment="preview"},fetcher=(url,options)=>fetch(url,options)){
 if(!manifest||manifest.format!=="portable-json-chunks"||!Number.isSafeInteger(manifest.bytes)||manifest.bytes<=LIMIT||manifest.bytes>64*1024*1024||!Array.isArray(manifest.chunks)||manifest.chunks.length!==Math.ceil(manifest.bytes/(4*1024*1024))||typeof readChunk!=="function")throw Error("Invalid Drive backup input.");
 return mirrorVerifiedUpload({token,folderId,length:manifest.bytes,checksum:manifest.id,environment,chunks:manifest.chunks.length,readChunk:async i=>{
  const part=await readChunk(i),item=manifest.chunks[i];
  if(!(part instanceof Uint8Array)||part.length!==Math.min(4*1024*1024,manifest.bytes-i*4*1024*1024)||part.length!==item.bytes||await digest(part)!==item.sha256)throw Error("Drive backup checksum mismatch.");
  return part;
 }},fetcher);
}
async function mirrorVerifiedUpload({token,folderId,length,checksum,environment,chunks,readChunk},fetcher){
 if(typeof token!=="string"||!token||!idPattern.test(folderId)||!/^[a-f0-9]{64}$/.test(checksum)||!["preview","production"].includes(environment))throw Error("Invalid Drive backup input.");
 const call=async(url,options={},stage="request")=>{
  let response;try{response=await fetcher(url,{...options,redirect:"manual",headers:{Authorization:"Bearer "+token,...options.headers},signal:AbortSignal.timeout(60000)});}catch(e){
   const reason=e?.name==="TimeoutError"||e?.name==="AbortError"?"timed out":"connection unavailable";
   throw Error("Google Drive "+stage+" "+reason+".");
  }
  if(response.status===308&&stage==="upload chunk")return response;
  if(response.status===308&&stage==="upload data")throw Error("Google Drive upload incomplete. Retry the existing R2 snapshot.");
  if(response.status>=300&&response.status<400)throw Error("Google Drive "+stage+" returned an unexpected redirect.");
  if(response.status===401)throw Error("Google Drive authorization expired.");
  if(response.status===403)throw Error("Google Drive folder permission or quota unavailable.");
  if(!response.ok)throw Error("Google Drive "+stage+" failed (HTTP "+response.status+").");
  return response;
 };
 const folder=await (await call(API+"/files/"+folderId+"?fields=id,mimeType,trashed,shared,capabilities(canAddChildren)",{},"folder verification")).json();
 if(folder.id!==folderId||folder.mimeType!=="application/vnd.google-apps.folder"||folder.trashed||folder.shared!==false||folder.capabilities?.canAddChildren!==true)throw Error("Select a private writable backup folder in Google Drive.");
 const valid=f=>f&&idPattern.test(f.id)&&!f.trashed&&f.parents?.includes(folderId)&&f.appProperties?.motorNoteSha256===checksum&&f.appProperties?.motorNoteEnvironment===environment&&Number(f.size)===length&&f.sha256Checksum===checksum;
 // Retry a previously completed upload without creating another copy.
 const q="'"+folderId+"' in parents and trashed = false and appProperties has { key='motorNoteSha256' and value='"+checksum+"' } and appProperties has { key='motorNoteEnvironment' and value='"+environment+"' }";
 const params=new URLSearchParams({q,fields:"nextPageToken,files("+fields+")",pageSize:"100"});
 const existing=await (await call(API+"/files?"+params,{},"snapshot lookup")).json();
 if(!Array.isArray(existing.files)||existing.nextPageToken)throw Error("Drive backup lookup incomplete.");
 if(existing.files.length){const found=existing.files.find(valid);if(!found)throw Error("Existing Drive backup failed verification; no file replaced.");return {id:found.id,bytes:length,checksum,verified:true,reused:true};}
 const name="motornote-"+environment+"-"+checksum+".json";
 const start=await call(UPLOAD+"?uploadType=resumable&fields="+encodeURIComponent(fields),{method:"POST",headers:{"content-type":"application/json; charset=utf-8","x-upload-content-type":"application/json","x-upload-content-length":String(length)},body:JSON.stringify({name,mimeType:"application/json",parents:[folderId],appProperties:{motorNoteSha256:checksum,motorNoteEnvironment:environment}})},"upload initiation");
 let session;try{session=new URL(start.headers.get("location"));}catch{throw Error("Invalid Drive upload session.");}
 if(session.origin!=="https://www.googleapis.com"||session.pathname!=="/upload/drive/v3/files"||session.username||session.password||session.hash||!session.searchParams.get("upload_id"))throw Error("Unexpected Drive upload session.");
 let offset=0,uploaded;
 for(let index=0;index<chunks;index++){
  const bytes=await readChunk(index),end=offset+bytes.byteLength-1;
  if(end>=length||index===chunks-1&&end!==length-1)throw Error("Drive backup checksum mismatch.");
  const final=index===chunks-1;
  const response=await call(session.href,{method:"PUT",headers:{"content-type":"application/json","content-range":"bytes "+offset+"-"+end+"/"+length},body:bytes},final?"upload data":"upload chunk");
  if(!final){if(response.status!==308||response.headers.get("range")!=="bytes=0-"+end)throw Error("Google Drive upload incomplete. Retry the existing R2 snapshot.");}
  else uploaded=await response.json();
  offset=end+1;
 }
 if(!idPattern.test(uploaded.id||""))throw Error("Drive did not return a backup identifier.");
 const stored=await (await call(API+"/files/"+uploaded.id+"?fields="+encodeURIComponent(fields),{},"checksum verification")).json();
 if(!valid(stored))throw Error("Stored Google Drive backup failed checksum verification.");
 return {id:stored.id,bytes:length,checksum,verified:true,reused:false};
}
