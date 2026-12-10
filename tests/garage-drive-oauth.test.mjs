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
