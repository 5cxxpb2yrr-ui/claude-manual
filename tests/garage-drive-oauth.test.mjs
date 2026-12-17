import test from "node:test";
import assert from "node:assert/strict";
import {serveDriveOAuth} from "../garage-drive-oauth.mjs";
const origin="https://motornote-preview.phillipstg.workers.dev",root=origin+"/api/garage-backup/",user="a".repeat(64),other="b".repeat(64);
const scope="https://www.googleapis.com/auth/drive.file";
const fixture=()=>{const map=new Map();const env={GOOGLE_DRIVE_CLIENT_SECRET:"synthetic-secret-not-real",GOOGLE_DRIVE_ENCRYPTION_KEY:"ab".repeat(32),GARAGE_BACKUPS:{async get(k){return map.has(k)?{text:async()=>map.get(k)}:null;},async put(k,v){map.set(k,v);}}};return {env,map};};
const connect=()=>new Request(root+"drive/connect",{method:"POST",headers:{origin}});
const status=()=>new Request(root+"drive/status");
test("OAuth connect is fail-closed without secrets or same-origin user action",async()=>{
 const {env}=fixture();
 assert.deepEqual(await (await serveDriveOAuth(status(),{GARAGE_BACKUPS:env.GARAGE_BACKUPS},user,"drive/status")).json(),{configured:false,connected:false});
 const r=await serveDriveOAuth(new Request(root+"drive/connect",{method:"POST",headers:{origin:"https://foreign.invalid"}}),env,user,"drive/connect");assert.equal(r.status,403);
});
test("OAuth PKCE callback persists only encrypted credentials and isolates owners",async()=>{
 const {env,map}=fixture(),now=1000000;
 const begin=await serveDriveOAuth(connect(),env,user,"drive/connect",{now});
 assert.equal(begin.status,303);const location=new URL(begin.headers.get("location"));
 assert.equal(location.origin,"https://accounts.google.com");assert.equal(location.searchParams.get("scope"),scope);assert.equal(location.searchParams.get("access_type"),"offline");assert.equal(location.searchParams.get("code_challenge_method"),"S256");
 const cookie=begin.headers.get("set-cookie");assert.match(cookie,/HttpOnly; SameSite=Lax/);
 const state=location.searchParams.get("state");const callback=(s=state)=>new Request(root+"drive/callback?code=fixture-code&state="+encodeURIComponent(s),{headers:{cookie:cookie.split(";")[0]}});
 const fetcher=async(url,opts)=>{assert.equal(url,"https://oauth2.googleapis.com/token");assert.equal(opts.redirect,"manual");assert.equal(typeof opts.body,"string");const form=new URLSearchParams(opts.body);assert.equal(form.get("code"),"fixture-code");assert.equal(form.get("redirect_uri"),root+"drive/callback");const h=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(form.get("code_verifier")))).toString("base64url");assert.equal(h,location.searchParams.get("code_challenge"));return Response.json({access_token:"temporary-token",refresh_token:"private-refresh-token",scope});};
 for(const [request,who,t] of [[callback("bad"),user,now],[callback(),other,now],[callback(),user,now+600001]]){
  const denied=await serveDriveOAuth(request,env,who,"drive/callback",{now:t,fetcher:async()=>{throw Error("must not exchange invalid callback");}});assert.match(denied.headers.get("location"),/connection-failed/);assert.equal(map.size,0);
 }
 const complete=await serveDriveOAuth(callback(),env,user,"drive/callback",{now,fetcher});assert.match(complete.headers.get("location"),/drive=connected/);assert.match(complete.headers.get("set-cookie"),/Max-Age=0/);assert.equal(map.size,1);assert.ok(![...map.values()][0].includes("private-refresh-token"));assert.ok(![...map.values()][0].includes("temporary-token"));
 assert.deepEqual(await (await serveDriveOAuth(status(),env,user,"drive/status")).json(),{configured:true,connected:true});
 assert.deepEqual(await (await serveDriveOAuth(status(),env,other,"drive/status")).json(),{configured:true,connected:false});
});

test("OAuth token exchange distinguishes network, runtime and provider failures without exposing response details",async()=>{
 const {env,map}=fixture(),now=1000000;
 const begin=await serveDriveOAuth(connect(),env,user,"drive/connect",{now});
 const state=new URL(begin.headers.get("location")).searchParams.get("state"),cookie=begin.headers.get("set-cookie").split(";")[0];
 const callback=()=>new Request(root+"drive/callback?code=fixture-code&state="+encodeURIComponent(state),{headers:{cookie}});
 const cases=[
 ["token-runtime",async()=>{throw new TypeError("Illegal invocation");}],
 ["token-network",async()=>{throw Error("private upstream diagnostic");}],
 ["token-timeout",async()=>{throw new DOMException("private timeout","TimeoutError");}],
 ["invalid_request",async()=>Response.json({error:"invalid_request",error_description:"private detail"},{status:400})],
 ["token-http-5xx",async()=>new Response("private proxy response",{status:502})],
 ["token-response-invalid",async()=>new Response("not json")],
 ["token-access-missing",async()=>Response.json({})],
 ["token-redirect",async()=>new Response(null,{status:302,headers:{location:"https://foreign.invalid"}})]
 ];
 for(const [expected,fetcher] of cases){const result=await serveDriveOAuth(callback(),env,user,"drive/callback",{now,fetcher});const location=new URL(result.headers.get("location"));assert.equal(location.searchParams.get("driveReason"),expected);assert.ok(!location.href.includes("private"));assert.equal(map.size,0);}
});

test("authorized folder and Drive mirror use refreshed access and the exact owner-scoped R2 snapshot",async()=>{
 const {env,map}=fixture(),now=1000000,folderId="1qVOk-66-bz1Qmf9v1ZnQNHRRhGdqaviD";
 const begin=await serveDriveOAuth(connect(),env,user,"drive/connect",{now});
 const state=new URL(begin.headers.get("location")).searchParams.get("state"),cookie=begin.headers.get("set-cookie").split(";")[0];
 const cb=new Request(root+"drive/callback?code=fixture-code&state="+encodeURIComponent(state),{headers:{cookie}});
 await serveDriveOAuth(cb,env,user,"drive/callback",{now,fetcher:async()=>Response.json({access_token:"first",refresh_token:"refresh",scope})});
 const bytes=new TextEncoder().encode('{"vehicles":[{"id":"test"}]}'),id=Buffer.from(await crypto.subtle.digest("SHA-256",bytes)).toString("hex");
 const originalGet=env.GARAGE_BACKUPS.get;
 env.GARAGE_BACKUPS.get=async k=>k==="v1/"+user+"/"+id?{size:bytes.length,arrayBuffer:async()=>bytes.slice().buffer}:originalGet(k);
 const post=(path,body)=>new Request(root+path,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
 const folder={id:folderId,name:"MotorNote Backups",mimeType:"application/vnd.google-apps.folder",shared:false,trashed:false,capabilities:{canAddChildren:true}};
 const stored={id:"mirror-file",parents:[folderId],size:String(bytes.length),sha256Checksum:id,trashed:false,appProperties:{motorNoteSha256:id,motorNoteEnvironment:"preview"}};
 let writes=0,refreshes=0;
 const fetcher=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==="oauth2.googleapis.com"){const form=new URLSearchParams(opts.body);assert.equal(form.get("grant_type"),"refresh_token");assert.equal(form.get("refresh_token"),"refresh");refreshes++;return Response.json({access_token:"refreshed"});}
  assert.equal(opts.headers.Authorization,"Bearer refreshed");
  if(u.pathname==="/drive/v3/files/"+folderId)return Response.json(folder);
  if(u.pathname==="/drive/v3/files")return Response.json({files:[]});
  if(u.pathname==="/upload/drive/v3/files"&&opts.method==="POST")return new Response(null,{headers:{location:"https://www.googleapis.com/upload/drive/v3/files?upload_id=test"}});
  if(u.pathname==="/upload/drive/v3/files"&&opts.method==="PUT"){writes++;assert.deepEqual(opts.body,bytes);return Response.json({id:stored.id});}
  if(u.pathname==="/drive/v3/files/"+stored.id)return Response.json(stored);
  throw Error("unexpected endpoint");
 };
 const choose=await serveDriveOAuth(post("drive/folder",{action:"existing"}),env,user,"drive/folder",{fetcher});
 assert.equal(choose.status,200);assert.equal((await choose.json()).folderId,folderId);
 const statusResult=await serveDriveOAuth(status(),env,user,"drive/status");assert.equal((await statusResult.json()).folderId,folderId);
 const copy=await serveDriveOAuth(post("drive/mirror",{id}),env,user,"drive/mirror",{fetcher});
 assert.equal(copy.status,200);assert.equal((await copy.json()).checksum,id);assert.equal(writes,1);assert.equal(refreshes,2);
 const missing=await serveDriveOAuth(post("drive/mirror",{id:"b".repeat(64)}),env,user,"drive/mirror",{fetcher});assert.equal(missing.status,404);assert.equal(writes,1);
 const denied=await serveDriveOAuth(post("drive/mirror",{id}),env,other,"drive/mirror",{fetcher});assert.equal(denied.status,502);assert.equal(writes,1);
 assert.ok(![...map.values()].some(v=>typeof v==="string"&&v.includes("refresh")));
});

test("expired authorization can reconnect without losing the private app folder",async()=>{
 const {env,map}=fixture();
 const folder={id:"app_folder",name:"Backups",mimeType:"application/vnd.google-apps.folder",shared:false,trashed:false,capabilities:{canAddChildren:true}};
 const authorize=async refresh=>{
  const begin=await serveDriveOAuth(connect(),env,user,"drive/connect");
  const state=new URL(begin.headers.get("location")).searchParams.get("state");
  const cookie=begin.headers.get("set-cookie").split(";")[0];
  const cb=new Request(root+"drive/callback?code=fixture&state="+encodeURIComponent(state),{headers:{cookie}});
  const fetcher=async url=>url.endsWith("/token")?Response.json({access_token:"temporary",refresh_token:refresh,scope}):Response.json(folder);
  return (await serveDriveOAuth(cb,env,user,"drive/callback",{fetcher})).headers.get("location");
 };
 const post=(path,fetcher)=>serveDriveOAuth(new Request(root+path,{method:"POST",headers:{origin,"content-type":"application/json"},body:'{"action":"create"}'}),env,user,path,{fetcher});
 assert.match(await authorize("old"),/drive=connected/);
 const choose=await post("drive/folder",async url=>Response.json(url.endsWith("/token")?{access_token:"temporary"}:{files:[folder]}));
 assert.equal((await choose.json()).folderId,folder.id);
 const before=[...map];
 for(const path of ["drive/check","drive/mirror","drive/folder"]){
  const expired=await post(path,async()=>Response.json({error:"invalid_grant"},{status:400}));
  assert.equal(expired.status,409);
  assert.equal((await expired.json()).reconnectRequired,true);
 }
 folder.shared=true;
 assert.match(await authorize("bad"),/folder-verification/);
 assert.deepEqual([...map],before);
 folder.shared=false;
 assert.match(await authorize("new"),/drive=connected/);
 const check=await post("drive/check",async(url,opts)=>{
  if(url.endsWith("/token")){
   assert.equal(new URLSearchParams(opts.body).get("refresh_token"),"new");
   return Response.json({access_token:"temporary"});
  }
  assert.ok(url.includes("/files/app_folder?"));
  return Response.json(folder);
 });
 assert.equal((await check.json()).folderId,folder.id);
});

test("reload finds the latest device snapshot across pages and retries only the Drive copy",async()=>{
 const {readFile}=await import("node:fs/promises");
 const html=await readFile(new URL("../public/garage.html",import.meta.url),"utf8");
 const methods=html.slice(html.indexOf("async mirrorR2Backup(id){"),html.indexOf("loadBackupDevice(){"));
 const id="c".repeat(64);
 const calls=[];
 const fetcher=async(url,options)=>{
  calls.push(url);
  if(url.endsWith("/mirror")){
   assert.deepEqual(JSON.parse(options.body),{id});
   return Response.json({verified:true,checksum:id});
  }
  const row=(deviceId,id,date)=>({deviceId,id,uploadedAt:"2026-12-"+date+"T00:00:00Z"});
  return Response.json(url.endsWith("?cursor=next")?{items:[row("mine",id,17)]}:{items:[row("other","a".repeat(64),18),row("mine","b".repeat(64),16)],cursor:"next"});
 };
 const app=Function("fetch","return ({"+methods+"})")(fetcher);
 app.backupDeviceId="mine";app.driveFolderId="app_folder";
 await app.recoverLatestDeviceBackup();
 assert.equal(app.lastR2BackupId,id);
 assert.equal(await app.mirrorR2Backup(app.lastR2BackupId),true);
 assert.equal(calls.length,3);
});
