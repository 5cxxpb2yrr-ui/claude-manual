import {garageEnvironment,productionReady,productionRevisionReceipt} from "./garage-environment.mjs";
import {serveSyncRegistry} from "./garage-sync-registry.mjs";
import {serveDriveOAuth} from "./garage-drive-oauth.mjs";
import {verifyCorpusAccess} from "./factory-corpus-gateway.mjs";
const LIMIT=16*1024*1024;
const headers={"content-type":"application/json; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff","cross-origin-resource-policy":"same-origin"};
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),v=>v.toString(16).padStart(2,"0")).join("");
const idPattern=/^[a-f0-9]{64}$/;
async function owner(request,env){
 if(!await verifyCorpusAccess(request,env))return null;
 try{
 const token=request.headers.get("Cf-Access-Jwt-Assertion"),p=token.split(".")[1],claims=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(p.length/4)*4,"=")),c=>c.charCodeAt(0))));
 if(typeof claims.sub!=="string"||!claims.sub||typeof claims.email!=="string"||!claims.email||claims.type!=="app")return null;
 return sha(new TextEncoder().encode(claims.iss+"\n"+claims.sub));
 }catch{return null;}
}
async function readBounded(request){
 const declared=request.headers.get("content-length");
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>LIMIT))throw new Error("size");
 const reader=request.body?.getReader();if(!reader)throw new Error("body");
 const chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>LIMIT){await reader.cancel();throw new Error("size");}chunks.push(value);}}
 finally{reader.releaseLock();}
 const data=new Uint8Array(size);let offset=0;for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.byteLength;}return data;
}
const devicePattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validName=n=>typeof n==="string"&&n.trim().length>0&&n.length<=48&&!/[\u0000-\u001f\u007f]/.test(n);
const deviceInfo=o=>devicePattern.test(o.customMetadata?.deviceId||"")&&validName(o.customMetadata?.deviceName)?{deviceId:o.customMetadata.deviceId,deviceName:o.customMetadata.deviceName}:{};
const collections=["vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance"];
export async function serveGarageBackup(request,env,{identify=owner}={}){
 const url=new URL(request.url),path=url.pathname.slice("/api/garage-backup/".length);
 const environment=garageEnvironment(url,env);
 if(!environment||environment==="preview"&&!env.GARAGE_BACKUPS||environment==="production"&&env.GARAGE_BACKUPS)return reply(503,{error:"Cloud backup not configured on this origin."});
 const user=await identify(request,env);if(!user||!idPattern.test(user))return reply(403,{error:"Sign in with your personal Access account."});
 let verifiedProductionStatus=null;
 if(environment==="production"){
  if(path==="sync/revisions"&&request.method==="GET"){
   verifiedProductionStatus=await productionRevisionReceipt(env.GARAGE_PRODUCTION_BACKUPS,user,env,{statusOnly:true});
   if(!verifiedProductionStatus)return reply(503,{error:"Production migration verification required."});
  }else if(!await productionReady(env.GARAGE_PRODUCTION_BACKUPS,user,env))return reply(503,{error:"Production migration verification required."});
  env={...env,GARAGE_BACKUPS:env.GARAGE_PRODUCTION_BACKUPS};
 }
 if(path.startsWith("drive/"))return serveDriveOAuth(request,env,user,path);
 const bucket=env.GARAGE_BACKUPS,prefix="v1/"+user+"/";
 try{
 // Device registration is separate from immutable recovery snapshots.
 if(path.startsWith("sync/"))return await serveSyncRegistry(request,env,user,path,{verifiedProductionStatus});
 const devicePrefix="devices/v1/"+user+"/";
 const activityPrefix="device-activity/v1/"+user+"/";
 if(path==="devices"&&request.method==="GET"){
  const list=await bucket.list({prefix:devicePrefix,limit:100,cursor:url.searchParams.get("cursor")||undefined,include:["customMetadata"]});
  const items=await Promise.all(list.objects.filter(o=>devicePattern.test(o.key.slice(devicePrefix.length))&&validName(o.customMetadata?.deviceName)).map(async o=>{
   const id=o.key.slice(devicePrefix.length),activity=await bucket.get(activityPrefix+id);
   return {id,name:o.customMetadata.deviceName,registeredAt:o.uploaded.toISOString(),...(activity?{lastContactAt:activity.uploaded.toISOString()}:{})};
  }));
  return reply(200,{items,cursor:list.truncated?list.cursor:null});
 }
 if(path==="devices"&&request.method==="POST"){
  if(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site")return reply(403,{error:"Same-origin device registration required."});
  const id=request.headers.get("x-backup-device-id");let name;
  try{name=decodeURIComponent(request.headers.get("x-backup-device-name")||"");}catch{return reply(400,{error:"Invalid device name."});}
  if(!devicePattern.test(id||"")||!validName(name))return reply(400,{error:"Invalid device identity."});
  const key=devicePrefix+id,data=new TextEncoder().encode(JSON.stringify({id,name:name.trim()})),digest=await sha(data);
  const created=await bucket.put(key,data,{onlyIf:{etagDoesNotMatch:"*"},sha256:digest,httpMetadata:{contentType:"application/json"},customMetadata:{deviceName:name.trim()}});
  const stored=await bucket.get(key);
  if(!stored||!validName(stored.customMetadata?.deviceName))return reply(502,{error:"Device registration verification failed."});
  return reply(created?201:200,{id,name:stored.customMetadata.deviceName,registeredAt:stored.uploaded.toISOString()});
 }
 if(path==="devices/contact"&&request.method==="POST"){
  if(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site")return reply(403,{error:"Same-origin device contact required."});
  const id=request.headers.get("x-backup-device-id");
  if(!devicePattern.test(id||""))return reply(400,{error:"Invalid device identity."});
  if(!await bucket.get(devicePrefix+id))return reply(404,{error:"Device not registered."});
  const data=new TextEncoder().encode(id),key=activityPrefix+id;
  await bucket.put(key,data,{sha256:await sha(data),httpMetadata:{contentType:"text/plain"}});
  const stored=await bucket.get(key);
  if(!stored)return reply(502,{error:"Device contact verification failed."});
  return reply(200,{id,lastContactAt:stored.uploaded.toISOString()});
 }
 if(path==="status"&&request.method==="GET")return reply(200,{configured:true,maxBytes:LIMIT,environment});
 if(path==="snapshots"&&request.method==="GET"){
  const cursor=url.searchParams.get("cursor")||undefined;
  const list=await bucket.list({prefix,limit:100,cursor,include:["customMetadata"]});
  return reply(200,{items:list.objects.map(o=>({id:o.key.slice(prefix.length),bytes:o.size,uploadedAt:o.uploaded.toISOString(),...deviceInfo(o)})).sort((a,b)=>b.uploadedAt.localeCompare(a.uploadedAt)),cursor:list.truncated?list.cursor:null});
 }
 if(path==="snapshots"&&request.method==="POST"){
  if(request.headers.get("origin")!==url.origin||request.headers.get("sec-fetch-site")==="cross-site")return reply(403,{error:"Same-origin backup request required."});
  if(!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")||""))return reply(415,{error:"JSON backup required."});
  let data;try{data=await readBounded(request);}catch(e){return reply(e.message==="size"?413:400,{error:"Backup exceeds limit or cannot be read."});}
  let state;try{state=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));}catch{return reply(400,{error:"Invalid JSON backup."});}
  if(!Number.isInteger(state?.schemaVersion)||state.schemaVersion<1||state.schemaVersion>9||!collections.every(k=>Array.isArray(state[k]))||!state.vehicles.length)return reply(400,{error:"Complete portable backup required."});
  const id=await sha(data);
  if(request.headers.get("x-backup-sha256")!==id)return reply(400,{error:"Backup checksum mismatch."});
  const deviceId=request.headers.get("x-backup-device-id"),encodedName=request.headers.get("x-backup-device-name");
  let deviceName;try{deviceName=encodedName===null?null:decodeURIComponent(encodedName);}catch{return reply(400,{error:"Invalid backup device name."});}
  if((deviceId!==null||encodedName!==null)&&(!devicePattern.test(deviceId||"")||!validName(deviceName)))return reply(400,{error:"Invalid backup device identity."});
  const key=prefix+id;
  const saved=await bucket.put(key,data,{onlyIf:{etagDoesNotMatch:"*"},sha256:id,httpMetadata:{contentType:"application/json"},...(deviceId?{customMetadata:{deviceId,deviceName:deviceName.trim()}}:{})});
  // Verify the stored bytes even on an idempotent retry; never overwrite an existing object.
  const stored=await bucket.get(key);
  if(!stored||stored.size!==data.byteLength||await sha(await stored.arrayBuffer())!==id)return reply(502,{error:"Stored backup verification failed."});
  return reply(saved?201:200,{id,bytes:stored.size,uploadedAt:stored.uploaded.toISOString(),...deviceInfo(stored),verified:true});
 }
 if(request.method==="GET"&&path.startsWith("snapshots/")){
  const id=path.slice("snapshots/".length);if(!idPattern.test(id))return reply(404,{error:"Backup not found."});
  const stored=await bucket.get(prefix+id);if(!stored)return reply(404,{error:"Backup not found."});
  if(stored.size>LIMIT)return reply(502,{error:"Backup exceeds verified retrieval limit."});
  const data=await stored.arrayBuffer();if(await sha(data)!==id)return reply(502,{error:"Stored backup verification failed."});
  return new Response(data,{headers:{...headers,"content-disposition":'attachment; filename="motornote-backup-'+id.slice(0,12)+'.json"',"x-backup-sha256":id}});
 }
 return reply(405,{error:"Unsupported backup operation."});
 }catch{return reply(503,{error:"Cloud backup storage unavailable."});}
}
