import test from "node:test";
import assert from "node:assert/strict";
import {parseForwardRef,verifyOperatorBindings,verifyReadyReceipt} from "../scripts/run-forward-copy-ci.mjs";
const repository="5cxxpb2yrr-ui/claude-manual",actor="5cxxpb2yrr-ui",sha="a".repeat(40),nonce="b".repeat(16),ref="forward-copy/"+sha+"/"+nonce;
const input={repository,actor,owner:actor,eventName:"create",event:{ref_type:"branch",ref,repository:{full_name:repository}},sha,ref:"refs/heads/"+ref};
test("only owner creation of exact current candidate-shaped full SHA/nonce ref is accepted",()=>{
 const job=parseForwardRef(input);assert.equal(job.sha,sha);assert.equal(job.nonce,nonce);
 assert.equal(job.worker,"motornote-forward-"+nonce+"-claude-manual");
 for(const change of [{actor:"other"},{repository:"other/repo"},{owner:"other"},{eventName:"push"},{eventName:"workflow_dispatch"},{sha:"f".repeat(40)},{ref:"refs/heads/main"},{event:{...input.event,ref_type:"tag"}},{event:{...input.event,ref:ref.toUpperCase()}},{event:{...input.event,ref:"forward-copy/"+sha+"/../main"}},{event:{...input.event,repository:{full_name:"fork/repo"}}}]){
  assert.throws(()=>parseForwardRef({...input,...change}),/guard rejected/);
 }
});
test("CI checks exact sealed Worker identity, only approved bucket pair and encrypted plan bindings",()=>{
 const job=parseForwardRef(input),plain=(name,text)=>({name,type:"plain_text",text}),secret=name=>({name,type:"secret_text"});
 const bindings=[plain("OPERATOR_BUILD_SHA",sha),plain("OPERATOR_NONCE",nonce),plain("OPERATOR_ORIGIN",job.origin),plain("OPERATOR_EXPIRES_AT",String(Date.now()+3600000)),{name:"SOURCE",type:"r2_bucket",bucket_name:"motornote-backups-preview"},{name:"DESTINATION",type:"r2_bucket",bucket_name:"motornote-backups"},plain("FORWARD_PLAN_PART_COUNT","2"),secret("FORWARD_PLAN_PART_0"),secret("FORWARD_PLAN_PART_1"),secret("FORWARD_APPROVAL_SHA256"),secret("FORWARD_OPERATOR_TOKEN_SHA256"),plain("FACTORY_ACCESS_ISSUER","https://test.cloudflareaccess.com"),plain("FACTORY_ACCESS_AUD","c".repeat(64))];
 assert.equal(verifyOperatorBindings(bindings,job),true);
 for(const [name,value] of [["OPERATOR_BUILD_SHA",plain("OPERATOR_BUILD_SHA","d".repeat(40))],["OPERATOR_EXPIRES_AT",plain("OPERATOR_EXPIRES_AT",String(Date.now()-1))],["DESTINATION",{name:"DESTINATION",type:"r2_bucket",bucket_name:"other"}],["FORWARD_PLAN_PART_0",plain("FORWARD_PLAN_PART_0","not encrypted")],["FORWARD_APPROVAL_SHA256",null]]){
  const actual=bindings.flatMap(b=>b.name===name?(value?[value]:[]):[b]);assert.throws(()=>verifyOperatorBindings(actual,job),/guard rejected/);
 }
 assert.throws(()=>verifyOperatorBindings([...bindings,{name:"EXTRA",type:"r2_bucket",bucket_name:"extra"}],job),/guard rejected/);
 const ready={status:"operator-ready",reviewedSha:sha,nonce,sourceRevision:96,destinationRevision:19,copyIndices:[1,3,4],productionActivationAuthorized:false};
 assert.equal(verifyReadyReceipt(ready,job),ready);
 for(const change of [{productionActivationAuthorized:true},{reviewedSha:"f".repeat(40)},{copyIndices:[1,1]},{copyIndices:[-1]},{copyIndices:[40]},{sourceRevision:19}])assert.throws(()=>verifyReadyReceipt({...ready,...change},job),/guard rejected/);
});
