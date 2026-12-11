import {SYNC_REVISION_MAX_BYTES,sizeLabel} from "./public/garage-sync-limits.mjs";
// Preview-only persistence primitive; deliberately not wired to HTTP or client acknowledgement.
import {planReconciliation} from "./garage-sync-reconcile.mjs";
const keyFor=user=>{if(!/^[a-f0-9]{64}$/.test(user))throw Error("Invalid sync principal");return "sync-revisions/v1/"+user+"/head.json";};
const MAX=SYNC_REVISION_MAX_BYTES;
const encode=value=>{const bytes=new TextEncoder().encode(JSON.stringify(value));if(bytes.byteLength>MAX)throw Error("Revision storage limit");return bytes;};
async function read(bucket,key){
 const object=await bucket.get(key);if(!object)return null;
 if(object.size>MAX)throw Error("Revision storage limit");
 const value=JSON.parse(await object.text());
 if(value.version!==1||!value.current||!Array.isArray(value.history)||!Number.isSafeInteger(value.current.revision)||value.current.revision!==value.history.length||!Array.isArray(value.current.applied)||!Array.isArray(value.current.tombstones))throw Error("Invalid stored revision");
 return {etag:object.etag,value};
}
export async function initializeRevision(bucket,user,state,validateState,source=null){
 const key=keyFor(user);
 if(typeof validateState!=="function"||!state||typeof state!=="object"||Array.isArray(state))throw Error("Invalid baseline");
 const issues=validateState(state);if(!Array.isArray(issues)||issues.length)throw Error("Invalid baseline");
 const bytes=encode({version:1,current:{revision:0,state,tombstones:[],applied:[]},history:[],...(source?{source}:{})});
 const written=await bucket.put(key,bytes,{onlyIf:{etagDoesNotMatch:"*"},httpMetadata:{contentType:"application/json"}});
 return {status:written?"initialized":"already-initialized"};
}
export async function readRevision(bucket,user){
 const stored=await read(bucket,keyFor(user));return stored?.value??null;
}
export async function persistRevision(bucket,user,batch,options){
 const key=keyFor(user);
 for(let attempt=0;attempt<5;attempt++){
  const stored=await read(bucket,key);
  if(!stored)return {status:"baseline-required"};
  const result=planReconciliation(stored.value.current,batch,options);
  if(result.status!=="candidate")return result;
  const value={...stored.value,current:result.next,history:[...stored.value.history,{revision:result.revision,deviceId:options.deviceId,batchId:batch.id,baseRevision:options.baseRevision}]};
  let bytes;try{bytes=encode(value);}catch(e){if(e.message!=="Revision storage limit")throw e;return {status:"review-required",conflict:{code:"revision-capacity",limitBytes:MAX},error:"Revision history has reached its "+sizeLabel(MAX)+" storage budget. Pending operations retained."};}
  const written=await bucket.put(key,bytes,{onlyIf:{etagMatches:stored.etag},httpMetadata:{contentType:"application/json"}});
  if(written)return {status:"committed",revision:result.revision};
 }
 return {status:"retry-required"};
}
