import test from "node:test";
import assert from "node:assert/strict";
import {CORPUS_REVISION} from "../public/factory-corpus-adapter.mjs";
import {reconcileFactorySources} from "../public/factory-reconciliation.mjs";

function fixture(vehicle="scion-xb",page=1){
 const id=vehicle+":page:"+page,proc=id+":procedure",a=id+":dom:1",b=id+":dom:2",c=id+":dom:3";
 const candidate={sourceId:id,review:"candidate",executionEnabled:false};
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,id,status:"review-required",executionEnabled:false,
 source:{id,scope:["Synthetic system","Synthetic component"]},
 procedure:{...candidate,id:proc,orderedItems:3,blocks:[{kind:"ordered-list",children:[{kind:"item",id:a,children:[{kind:"ordered-list",children:[{kind:"item",id:b}]}]},{kind:"item",id:c}]}]},
 technicalRecords:[{...candidate,id:id+":tech:1",kind:"tool",procedureId:proc,stepId:b},{...candidate,id:id+":tech:2",kind:"torque",procedureId:proc,stepId:id+":dom:missing"},{...candidate,id:id+":tech:3",kind:"part",procedureId:id+":other",stepId:a}],
 figureTorqueRecords:[{...candidate,id:id+":figure:1",kind:"torque",procedureId:proc,stepId:c}]};
}
for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" preserves nested source order and exact evidence associations",()=>{
  const ref=fixture(vehicle),before=structuredClone(ref),id=ref.id;
  const result=reconcileFactorySources(vehicle,[ref]);
  assert.equal(result.executionEnabled,false);assert.equal(result.status,"review-required");
  assert.deepEqual(result.scopes,[{sourceId:id,path:ref.source.scope}]);
  assert.deepEqual(result.procedures[0].steps.map(s=>[s.id,s.parentStepId,s.sourceOrder,s.evidenceIds]),[
   [id+":dom:1",null,0,[]],[id+":dom:2",id+":dom:1",1,[id+":tech:1"]],[id+":dom:3",null,2,[id+":figure:1"]]]);
  assert.deepEqual(result.unassigned.map(r=>r.recordId),[id+":tech:2",id+":tech:3"]);
  assert.deepEqual(ref,before);
 });
}
test("source order remains local; no cross-page executable sequence",()=>{
 const a=fixture("scion-xb",9),b=fixture("scion-xb",2);
 const r=reconcileFactorySources("scion-xb",[a,b]);
 assert.deepEqual(r.procedures.map(p=>[p.sourceId,p.sequenceStatus,p.steps[0].sourceOrder]),[[a.id,"source-order-only",0],[b.id,"source-order-only",0]]);
 assert.ok(r.blockers.length);
});
test("rejects foreign, stale, duplicate or authorized sources",()=>{
 const a=fixture();
 for(const refs of [[fixture("subaru-crosstrek")],[{...a,corpusRevision:"old"}],[a,a],[{...a,executionEnabled:true}],[{...a,status:"approved"}]]){
  assert.throws(()=>reconcileFactorySources("scion-xb",refs),/Foreign, duplicate or unauthorized/);
 }
 assert.throws(()=>reconcileFactorySources("other",[a]),/Invalid reconciliation scope/);
});
test("rejects foreign, duplicate or executable evidence and duplicate steps",()=>{
 for(const mutation of [
  a=>a.technicalRecords[0].sourceId="subaru-crosstrek:page:1",
  a=>a.technicalRecords[0].executionEnabled=true,
  a=>a.figureTorqueRecords.push(a.technicalRecords[0]),
  a=>a.procedure.blocks[0].children.push({kind:"item",id:a.id+":dom:1"}),
  a=>a.procedure.review="approved"
 ]){
  const a=fixture();mutation(a);
  assert.throws(()=>reconcileFactorySources("scion-xb",[a]),/Invalid candidate|Duplicate or foreign/);
 }
});
test("missing procedures and extracted count mismatches remain unresolved",()=>{
 const a=fixture();a.procedure=null;
 const r=reconcileFactorySources("scion-xb",[a]);
 assert.equal(r.procedures.length,0);assert.equal(r.unassigned.length,4);
 const b=fixture();b.procedure.orderedItems=99;
 assert.ok(reconcileFactorySources("scion-xb",[b]).blockers.some(x=>/item count/.test(x.reason)));
 b.procedure.blocks=[];b.procedure.orderedItems=0;
 assert.ok(reconcileFactorySources("scion-xb",[b]).blockers.some(x=>/No ordered/.test(x.reason)));
});
