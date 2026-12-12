// Stable, content-addressed metadata shared by baseline, browser and Worker.
import {describeAttachmentBytes} from "./garage-sync-attachments.mjs";
const HASH=/^[a-f0-9]{64}$/,MAX=15*1024*1024;
const types=new Set(["image/jpeg","image/png","image/webp","image/gif","image/heic","image/heif","application/pdf","application/octet-stream"]);
export function attachmentsOf(state){
 const out=[];
 for(const r of [...(state?.logs||[]),...(state?.projects||[])]){
  if(r.attachments==null)continue;
  if(!Array.isArray(r.attachments))throw Error("Invalid attachment collection");
  out.push(...r.attachments);
 }
 return out;
}
export function descriptor(att){
 if(!att||typeof att.id!=="string"||!att.id||att.id.length>256||att.storageKey!==att.id||!HASH.test(att.syncSha256||"")||!Number.isSafeInteger(att.size)||att.size<1||att.size>MAX||!types.has(att.type)||att.dataUrl!=null||att.data!=null)throw Error("Attachment requires verified metadata");
 return {id:att.id,sha256:att.syncSha256,size:att.size,type:att.type,name:typeof att.name==="string"?att.name:"Attachment"};
}
export function attachmentDescriptors(state){
 const byId=new Map();
 for(const att of attachmentsOf(state)){
  const d=descriptor(att),prior=byId.get(d.id);
  if(prior&&(prior.sha256!==d.sha256||prior.size!==d.size||prior.type!==d.type))throw Error("Conflicting attachment identity");
  byId.set(d.id,d);
 }
 return [...byId.values()];
}
export function attachmentIssues(state){try{attachmentDescriptors(state);return [];}catch(e){return [e.message];}}
function inlineBlob(att){
 const data=att.dataUrl||att.data;
 if(typeof data!=="string")return null;
 const m=/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
 if(!m||!types.has(m[1])||m[2].length>Math.ceil(MAX/3)*4)throw Error("Invalid portable attachment");
 const raw=atob(m[2]);if(!raw.length||btoa(raw)!==m[2])throw Error("Invalid portable attachment bytes");
 return new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:m[1]});
}
// Do not discard any metadata except transport representation. The original
// backup stays immutable; local records are only replaced during confirmed adoption.
export async function normalizeAttachmentState(state,readLocal=async()=>null){
 // No transport fields to normalize: avoid cloning document-heavy states unnecessarily.
 if(!attachmentsOf(state).length)return {state,files:[]};
 const next=JSON.parse(JSON.stringify(state)),files=new Map();
 for(const att of attachmentsOf(next)){
  if(!att||typeof att.id!=="string"||!att.id||att.id.length>256||att.storageKey!=null&&att.storageKey!==att.id)throw Error("Legacy attachment identity requires review");
  const blob=inlineBlob(att)||await readLocal(att.id);
  if(!blob)throw Error("Original attachment unavailable: "+(att.name||att.id));
  const {sha256,size}=await describeAttachmentBytes(blob),type=att.type||blob.type||"application/octet-stream";
  if(!types.has(type)||blob.type&&blob.type!==type||att.syncSha256&&att.syncSha256!==sha256||att.size!=null&&Number(att.size)!==size)throw Error("Attachment metadata or bytes differ");
  const prior=files.get(att.id);
  if(prior&&(prior.sha256!==sha256||prior.type!==type))throw Error("Conflicting attachment identity");
  delete att.dataUrl;delete att.data;Object.assign(att,{storageKey:att.id,syncSha256:sha256,size,type});
  files.set(att.id,{...descriptor(att),blob});
 }
 attachmentDescriptors(next);
 return {state:next,files:[...files.values()]};
}
