import test from "node:test";
import assert from "node:assert/strict";
import {CORPUS_REVISION} from "../public/factory-corpus-adapter.mjs";
import {auditPacketRelationships} from "../scripts/audit-scion-repair-packet.mjs";
const vehicleId="scion-xb",id=n=>vehicleId+":page:"+n;
const ref=n=>({id:id(n),vehicleId,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,source:{id:id(n),scope:["Fixture"]},procedure:{id:id(n)+":procedure",sourceId:id(n),review:"candidate",executionEnabled:false,blocks:[],orderedItems:0},technicalRecords:[],figureTorqueRecords:[],references:[{targetExists:true,targetId:id(99)}]});
test("relationship audit is bounded, retains unresolved links and stays review only",async()=>{
 const calls=[],packet={vehicleId,sources:Array.from({length:6},(_,i)=>ref(i+1))};
 const result=await auditPacketRelationships(packet,{async loadRelationships(v,s,opts){calls.push([v,s,opts]);return {status:"review-required",records:[],partitionCount:2,nextOffset:1};}});
 assert.equal(calls.length,4);assert.ok(calls.every(c=>c[2].partitionLimit===1));assert.equal(result.executionEnabled,false);assert.equal(result.partitions[0].nextOffset,1);assert.deepEqual(result.unreviewedTargetIds,[id(99)]);assert.equal(result.procedureCount,6);
});
test("relationship denial stays explicit, not silently substituted",async()=>{
 const result=await auditPacketRelationships({vehicleId,sources:[ref(1)]},{async loadRelationships(){throw Error("denied");}});
 assert.deepEqual(result.issues,[{sourceId:id(1),kind:"unavailable"}]);assert.equal(result.executionEnabled,false);
});
