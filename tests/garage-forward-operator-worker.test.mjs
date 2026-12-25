import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {serveForwardOperator} from "../scripts/garage-forward-operator-worker.mjs";
const origin="https://motornote-forward-fixture-claude-manual.phillipstg.workers.dev",token="a".repeat(64),authorizationSha256="b".repeat(64),owner="c".repeat(64),hash="d".repeat(64),oldHash="e".repeat(64);
const headKey="sync-revisions/v1/"+owner+"/head.json",immutable="v1/"+owner+"/"+hash,recovery="migration-recovery/v1/"+owner+"/"+oldHash+".json";
const input={owner,approval:{authorizationSha256},plan:{retainOldHeadAt:recovery,destinationHead:{sha256:oldHash,etag:"old-etag"},immutable:[{key:immutable,sha256:hash}]}};
const request=(changes={})=>new Request(origin+"/execute",{method:"POST",headers:{origin,authorization:"Bearer "+token,"content-type":"application/json",...changes.headers},body:JSON.stringify(changes.input||input)});
const env={OPERATOR_ORIGIN:origin,FORWARD_APPROVAL_SHA256:authorizationSha256,FORWARD_OPERATOR_TOKEN_SHA256:createHash("sha256").update(token).digest("hex"),SOURCE:{get:async()=>null,list:async()=>({objects:[]})},DESTINATION:{get:async()=>null,put:async()=>({})}};
test("temporary operator endpoint requires Access, bearer token, origin and pinned authorization; source has no writes",async()=>{
 let executed=0;const authenticate=async()=>true,execute=async args=>{
  executed++;assert.equal(args.source.put,undefined);assert.equal(args.source.delete,undefined);
  assert.equal(args.destination.delete,undefined);
  for(const [key,condition] of [[headKey,{}],[headKey,{etagMatches:"different"}],[immutable,{etagMatches:"x"}],["devices/v1/"+owner+"/device",{etagDoesNotMatch:"*"}]]){
   assert.throws(()=>args.destination.put(key,new Uint8Array([1]),{onlyIf:condition}));
  }
  await args.destination.put(headKey,new Uint8Array([1]),{onlyIf:{etagMatches:"old-etag"}});
  await args.destination.put(immutable,new Uint8Array([1]),{onlyIf:{etagDoesNotMatch:"*"}});
  await args.destination.put(recovery,new Uint8Array([1]),{onlyIf:{etagDoesNotMatch:"*"}});
  return {status:"forward-copy-verified"};
 };
 assert.equal((await serveForwardOperator(request(),env,{authenticate:async()=>false,execute})).status,403);
 assert.equal((await serveForwardOperator(request({headers:{authorization:"Bearer "+"f".repeat(64)}}),env,{authenticate,execute})).status,403);
 assert.equal((await serveForwardOperator(request({headers:{origin:"https://elsewhere.invalid"}}),env,{authenticate,execute})).status,404);
 assert.equal((await serveForwardOperator(request({input:{...input,approval:{authorizationSha256:"f".repeat(64)}}}),env,{authenticate,execute})).status,403);
 assert.equal(executed,0);
 assert.equal((await serveForwardOperator(request(),env,{authenticate,execute})).status,200);assert.equal(executed,1);
});

test("sealed CI operator accepts only exact build nonce and step, not a caller-controlled plan",async()=>{
 const nonce="abcdef0123456789",build="a".repeat(40),sealedOrigin="https://motornote-forward-"+nonce+"-claude-manual.phillipstg.workers.dev",serialized=JSON.stringify(input);
 const sealed={...env,OPERATOR_ORIGIN:sealedOrigin,OPERATOR_BUILD_SHA:build,OPERATOR_NONCE:nonce,OPERATOR_EXPIRES_AT:String(Date.now()+3600000),FORWARD_PLAN_PART_COUNT:"2",FORWARD_PLAN_PART_0:serialized.slice(0,100),FORWARD_PLAN_PART_1:serialized.slice(100)};
 const req=(body,path="/sealed-step",headers={})=>new Request(sealedOrigin+path,{method:"POST",headers:{origin:sealedOrigin,authorization:"Bearer "+token,"content-type":"application/json",...headers},body:JSON.stringify(body)});
 const allowed={reviewedSha:build,nonce,step:"copy",index:3};let invoked=0;
 const executeStep=async args=>{invoked++;assert.deepEqual(args.plan,input.plan);assert.equal(args.step,"copy");assert.equal(args.index,3);assert.equal(args.source.put,undefined);return {status:"immutable-verified",index:3,productionActivationAuthorized:false};};
 const options={authenticate:async()=>true,executeStep};
 assert.equal((await serveForwardOperator(req(allowed),sealed,{...options,authenticate:async()=>false})).status,403);
 assert.equal((await serveForwardOperator(req(allowed,"/sealed-step",{authorization:"Bearer "+"f".repeat(64)}),sealed,options)).status,403);
 assert.equal((await serveForwardOperator(req(input,"/execute"),sealed,options)).status,404);
 assert.equal((await serveForwardOperator(req({...allowed,plan:input.plan}),sealed,options)).status,400);
 assert.equal((await serveForwardOperator(req({...allowed,reviewedSha:"f".repeat(40)}),sealed,options)).status,400);
 assert.equal((await serveForwardOperator(req({...allowed,nonce:"f".repeat(16)}),sealed,options)).status,400);
 assert.equal((await serveForwardOperator(req(allowed),{...sealed,OPERATOR_EXPIRES_AT:String(Date.now()-1)},options)).status,400);
 assert.equal((await serveForwardOperator(req(allowed),{...sealed,FORWARD_PLAN_PART_1:"bad"},options)).status,400);
 assert.equal(invoked,0);
 const response=await serveForwardOperator(req(allowed),sealed,options);
 assert.equal(response.status,200);const value=await response.json();assert.deepEqual(value,{status:"immutable-verified",index:3,productionActivationAuthorized:false,reviewedSha:build,nonce});assert.equal(invoked,1);
});
