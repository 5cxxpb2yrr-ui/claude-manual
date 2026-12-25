import {garageEnvironment} from "./garage-environment.mjs";
import {mirrorDriveSnapshot,mirrorDriveSnapshotChunks} from "./garage-drive-backup.mjs";
import {getLargeBackupManifest,readLargeBackupChunk} from "./garage-large-backup.mjs";
// Google OAuth connection. Refresh credentials stay encrypted at rest.
const CLIENT_ID="73978672613-r5snrpnbtkk21uneq7eudtr6f634sde5.apps.googleusercontent.com";
const SCOPE="https://www.googleapis.com/auth/drive.file";
const COOKIE="__Host-mn-drive-state";
const enc=new TextEncoder(),dec=new TextDecoder();
const headers={"cache-control":"private, no-store","content-type":"application/json; charset=utf-8","x-content-type-options":"nosniff","referrer-policy":"no-referrer"};
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers});
const redirect=(url,cookie)=>new Response(null,{status:303,headers:{...headers,location:url,...(cookie?{"set-cookie":cookie}:{})}});
const clear=COOKIE+"=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0";
const b64=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const configured=env=>typeof env.GOOGLE_DRIVE_CLIENT_SECRET==="string"&&env.GOOGLE_DRIVE_CLIENT_SECRET.length>=16&&typeof env.GOOGLE_DRIVE_ENCRYPTION_KEY==="string"&&/^[a-f0-9]{64}$/i.test(env.GOOGLE_DRIVE_ENCRYPTION_KEY);
async function key(env){return crypto.subtle.importKey("raw",Uint8Array.from(env.GOOGLE_DRIVE_ENCRYPTION_KEY.match(/../g),h=>parseInt(h,16)),{name:"AES-GCM"},false,["encrypt","decrypt"]);}
async function seal(data,env,aad){
 const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(aad)},await key(env),enc.encode(JSON.stringify(data)));
 return b64(iv)+"."+b64(new Uint8Array(cipher));
}
async function unseal(value,env,aad){
 if(typeof value!=="string"||value.length>16000)throw Error("Invalid encrypted credential.");
 const parts=value.split(".");if(parts.length!==2)throw Error("Invalid encrypted credential.");
 return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:unb64(parts[0]),additionalData:enc.encode(aad)},await key(env),unb64(parts[1]))));
}
const credentialKey=user=>"drive-credentials/v1/"+user;
const TOKEN_REASONS=new Set(["invalid_client","invalid_grant","redirect_uri_mismatch","unauthorized_client","invalid_scope","invalid_request","unsupported_grant_type","token-network","token-timeout","token-runtime","token-redirect","token-response-invalid","token-access-missing","token-http-400","token-http-401","token-http-403","token-http-429","token-http-5xx","token-http-other"]);
const tokenError=code=>Object.assign(Error("Google token exchange failed."),{safeCode:code});
async function exchange(params,env,fetcher){
 const body=new URLSearchParams({...params,client_id:CLIENT_ID,client_secret:env.GOOGLE_DRIVE_CLIENT_SECRET}).toString();
 let response;
 try{response=await fetcher("https://oauth2.googleapis.com/token",{method:"POST",redirect:"manual",headers:{"content-type":"application/x-www-form-urlencoded","accept":"application/json"},body,signal:AbortSignal.timeout(20000)});}
 catch(e){const code=e?.name==="TimeoutError"||e?.name==="AbortError"?"token-timeout":/illegal invocation/i.test(String(e?.message||""))?"token-runtime":"token-network";throw tokenError(code);}
 if(response.status>=300&&response.status<400)throw tokenError("token-redirect");
 if(!response.ok){let code=[400,401,403,429].includes(response.status)?"token-http-"+response.status:response.status>=500?"token-http-5xx":"token-http-other";try{const data=await response.json();if(TOKEN_REASONS.has(data.error))code=data.error;}catch{}throw tokenError(code);}
 let data;try{data=await response.json();}catch{throw tokenError("token-response-invalid");}
 if(typeof data?.access_token!=="string"||!data.access_token)throw tokenError("token-access-missing");return data;
}
const DRIVE_API="https://www.googleapis.com/drive/v3";
const ORIGINAL_FOLDER="1qVOk-66-bz1Qmf9v1ZnQNHRRhGdqaviD";
const FOLDER_FIELDS="id,name,mimeType,trashed,shared,capabilities(canAddChildren)";
const folderIdPattern=/^[a-zA-Z0-9_-]{1,200}$/;
const validFolder=f=>folderIdPattern.test(f?.id||"")&&f.mimeType==="application/vnd.google-apps.folder"&&f.trashed===false&&f.shared===false&&f.capabilities?.canAddChildren===true;
async function readCredential(env,user){
 const obj=await env.GARAGE_BACKUPS.get(credentialKey(user));if(!obj)throw Error("Connect Google Drive first.");
 const data=await unseal(await obj.text(),env,"credential:"+user);if(typeof data.refreshToken!=="string"||!data.refreshToken)throw Error("Reconnect Google Drive.");return data;
}
async function saveCredential(env,user,data){
 await env.GARAGE_BACKUPS.put(credentialKey(user),await seal(data,env,"credential:"+user));
}
async function driveRequest(token,path,options,fetcher){
 let response;try{response=await fetcher(DRIVE_API+path,{...options,redirect:"manual",headers:{Authorization:"Bearer "+token,...options?.headers},signal:AbortSignal.timeout(20000)});}catch{throw Error("Google Drive connection unavailable.");}
 if(response.status===403||response.status===404)throw Error("Google Drive has not granted access to this folder.");
 if(response.status===401)throw Error("Google Drive authorization expired. Reconnect your account.");
 if(!response.ok)throw Error("Google Drive request failed ("+response.status+").");return response.json();
}
async function verifySavedFolder(token,id,fetcher){
 if(!folderIdPattern.test(id||""))return {};
 const folder=await driveRequest(token,"/files/"+id+"?fields="+encodeURIComponent(FOLDER_FIELDS),{},fetcher);
 if(!validFolder(folder)||folder.id!==id)throw Error("Existing folder is not private and writable.");
 return {folderId:id,folderName:folder.name||"MotorNote Backups"};
}
async function chooseFolder(token,action,user,fetcher,environment){
 const read=id=>driveRequest(token,"/files/"+id+"?fields="+encodeURIComponent(FOLDER_FIELDS),{},fetcher);
 if(action==="existing"&&environment==="preview"){
  const folder=await read(ORIGINAL_FOLDER);if(!validFolder(folder)||folder.id!==ORIGINAL_FOLDER)throw Error("Existing folder is not private and writable.");return folder;
 }
 if(action!=="create"&&action!=="existing")throw Error("Select a backup folder action.");
 const q="trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='motorNoteOwner' and value='"+user+"' } and appProperties has { key='motorNoteEnvironment' and value='"+environment+"' }";
 const params=new URLSearchParams({q,fields:"nextPageToken,files("+FOLDER_FIELDS+")",pageSize:"100"});
 const result=await driveRequest(token,"/files?"+params,{},fetcher);
 if(!Array.isArray(result.files)||result.nextPageToken)throw Error("Drive folder lookup incomplete.");
 if(result.files.length){const folder=result.files.find(validFolder);if(!folder)throw Error("Existing app backup folder is not private and writable.");return folder;}
 if(action==="existing")throw Error("Select a private production folder by creating it first.");
 const created=await driveRequest(token,"/files?fields="+encodeURIComponent(FOLDER_FIELDS),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:environment==="production"?"MotorNote Backups (Production)":"MotorNote Backups (App)",mimeType:"application/vnd.google-apps.folder",appProperties:{motorNoteOwner:user,motorNoteEnvironment:environment}})},fetcher);
 if(!folderIdPattern.test(created?.id||""))throw Error("Google did not return a folder identifier.");const folder=await read(created.id);if(!validFolder(folder)||folder.id!==created.id)throw Error("New folder failed privacy verification.");return folder;
}
export async function serveDriveOAuth(request,env,user,path,{fetcher=(url,options)=>fetch(url,options),now=Date.now()}={}){
 const url=new URL(request.url);
 const environment=garageEnvironment(url,env);
 const ORIGIN=url.origin,CALLBACK=ORIGIN+"/api/garage-backup/drive/callback";
 if(!environment||!env.GARAGE_BACKUPS||!(/^[a-f0-9]{64}$/.test(user)))return reply(403,{error:"Drive connection unavailable."});
 if(path==="drive/status"&&request.method==="GET"){
  if(!configured(env))return reply(200,{configured:false,connected:false});
  try{const object=await env.GARAGE_BACKUPS.get(credentialKey(user));if(!object)return reply(200,{configured:true,connected:false});const data=await unseal(await object.text(),env,"credential:"+user);return reply(200,{configured:true,connected:typeof data.refreshToken==="string"&&!!data.refreshToken,...(folderIdPattern.test(data.folderId||"")?{folderId:data.folderId,folderName:data.folderName}: {})});}catch{return reply(503,{error:"Drive connection could not be read."});}
 }
 if(["drive/check","drive/folder","drive/mirror"].includes(path)&&request.method==="POST"){
  if(!configured(env))return reply(503,{error:"Google OAuth secrets are not configured."});
  if(request.headers.get("origin")!==ORIGIN||request.headers.get("sec-fetch-site")==="cross-site")return reply(403,{error:"Same-origin request required."});
  if(!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")||""))return reply(415,{error:"JSON required."});
  try{
   const input=await request.text();if(input.length>1024)return reply(400,{error:"Invalid backup request."});const data=JSON.parse(input);
   const credential=await readCredential(env,user);
   const refreshed=await exchange({grant_type:"refresh_token",refresh_token:credential.refreshToken},env,fetcher);
   if(path==="drive/check"){
    if(refreshed.refresh_token)await saveCredential(env,user,{...credential,refreshToken:refreshed.refresh_token});
    const folder=await verifySavedFolder(refreshed.access_token,credential.folderId,fetcher);
    return reply(200,{configured:true,connected:true,verified:true,...folder});
   }
   if(path==="drive/folder"){
    const folder=await chooseFolder(refreshed.access_token,data.action,user,fetcher,environment);
    await saveCredential(env,user,{...credential,refreshToken:refreshed.refresh_token||credential.refreshToken,folderId:folder.id,folderName:folder.name||"MotorNote Backups"});
    return reply(200,{folderId:folder.id,folderName:folder.name||"MotorNote Backups",verified:true});
   }
   if(!folderIdPattern.test(credential.folderId||""))return reply(409,{error:"Authorize a backup folder first."});
   if(!/^[a-f0-9]{64}$/.test(data.id||""))return reply(400,{error:"Invalid R2 snapshot identifier."});
   const stored=await env.GARAGE_BACKUPS.get("v1/"+user+"/"+data.id);
   const large=stored?null:await getLargeBackupManifest(env.GARAGE_BACKUPS,user,data.id);
   if(!stored&&!large)return reply(404,{error:"R2 backup not found."});
   if(stored&&stored.size>16*1024*1024)return reply(413,{error:"Legacy snapshot exceeds Drive mirror limit."});
   if(refreshed.refresh_token)await saveCredential(env,user,{...credential,refreshToken:refreshed.refresh_token});
   const result=large?await mirrorDriveSnapshotChunks({token:refreshed.access_token,folderId:credential.folderId,manifest:large.manifest,readChunk:index=>readLargeBackupChunk(env.GARAGE_BACKUPS,user,large.manifest,index),environment},fetcher):await mirrorDriveSnapshot({token:refreshed.access_token,folderId:credential.folderId,bytes:new Uint8Array(await stored.arrayBuffer()),checksum:data.id,environment},fetcher);
   return reply(200,result);
  }catch(e){
   if(e?.safeCode==="invalid_grant"||e?.message?.startsWith("Google Drive authorization expired"))
    return reply(409,{reconnectRequired:true,error:"Google authorization expired or was revoked. Select Reconnect Google Drive."});
   const error=TOKEN_REASONS.has(e?.safeCode)?"Google authorization refresh failed ("+e.safeCode+"). Reconnect if authorization expired.":typeof e?.message==="string"&&/^(Google Drive |Google did not |Google authorization |Connect Google |Reconnect Google |Select a |Existing |New folder |Drive |Stored Google |Invalid Drive |Unexpected Drive )/.test(e.message)?e.message:"Google Drive operation failed.";
   return reply(502,{error});
  }
 }
 if(!configured(env))return reply(503,{error:"Google OAuth secrets are not configured."});
 if(path==="drive/connect"&&request.method==="POST"){
  if(request.headers.get("origin")!==ORIGIN)return reply(403,{error:"Same-origin request required."});
  const state=random(),verifier=random(),challenge=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(verifier))));
  const sealed=await seal({state,verifier,expires:now+600000},env,"state:"+user);
  const target=new URL("https://accounts.google.com/o/oauth2/v2/auth");
  target.search=new URLSearchParams({client_id:CLIENT_ID,redirect_uri:CALLBACK,response_type:"code",scope:SCOPE,access_type:"offline",prompt:"consent",state,code_challenge:challenge,code_challenge_method:"S256"}).toString();
  return redirect(target.href,COOKIE+"="+sealed+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600");
 }
 if(path==="drive/callback"&&request.method==="GET"){
  let reason="callback";
  try{
   if(url.searchParams.has("error")){reason="consent-denied";throw Error("Authorization declined.");}
   const cookie=(request.headers.get("cookie")||"").split(/;\s*/).find(s=>s.startsWith(COOKIE+"="))?.slice(COOKIE.length+1);
   reason="state-cookie-missing";if(!cookie)throw Error("Missing state cookie.");
   reason="state-cookie-invalid";const data=await unseal(cookie,env,"state:"+user);
   reason="state-expired";if(data.expires<now)throw Error("Authorization expired.");
   reason="state-mismatch";if(data.state!==url.searchParams.get("state")||!url.searchParams.get("code"))throw Error("Invalid authorization response.");
   reason="token-exchange";const token=await exchange({grant_type:"authorization_code",code:url.searchParams.get("code"),redirect_uri:CALLBACK,code_verifier:data.verifier},env,fetcher);
   reason="refresh-token-missing";if(typeof token.refresh_token!=="string"||!token.refresh_token)throw Error("Offline permission not granted.");
   reason="scope-missing";if(!String(token.scope||"").split(/\s+/).includes(SCOPE))throw Error("Drive permission not granted.");
   reason="credential-storage";
   const previous=await env.GARAGE_BACKUPS.get(credentialKey(user));
   let folder={};
   if(previous){
    const saved=await unseal(await previous.text(),env,"credential:"+user);
    reason="folder-verification";
    folder=await verifySavedFolder(token.access_token,saved.folderId,fetcher);
   }
   reason="credential-storage";
   const encrypted=await seal({...folder,refreshToken:token.refresh_token},env,"credential:"+user);
   await env.GARAGE_BACKUPS.put(credentialKey(user),encrypted);
   const stored=await env.GARAGE_BACKUPS.get(credentialKey(user));if(!stored||(await unseal(await stored.text(),env,"credential:"+user)).refreshToken!==token.refresh_token)throw Error("Credential readback failed.");
   return redirect(ORIGIN+"/garage?drive=connected",clear);
  }catch(e){const safe=TOKEN_REASONS.has(e?.safeCode)?e.safeCode:reason;return redirect(ORIGIN+"/garage?drive=connection-failed&driveReason="+safe,clear);}
 }
 return reply(405,{error:"Unsupported Drive operation."});
}
