import test from "node:test";
import assert from "node:assert/strict";
import {intakePacketSources} from "../public/factory-packet-intake.mjs";
import {CORPUS_REVISION} from "../public/factory-corpus-adapter.mjs";
const vehicleId="scion-xb",id=n=>vehicleId+":page:"+n;
const selection=(sourceIds)=>({vehicleId,objective:"Synthetic alternator and belt job",sourceIds});
const ref=(sourceId)=>({id:sourceId,vehicleId,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,source:{id:sourceId,sha256:"a".repeat(64)},diagrams:[]});
test("deduplicates explicit sources, preserves provenance and never authorizes execution",async()=>{
 const calls=[],original=ref(id(1));
 const packet=await intakePacketSources(selection([id(1),id(1),id(2)]),{adapter:{async loadSource(v,s){calls.push([v,s]);return s===id(1)?original:ref(s);}}});
 assert.deepEqual(calls,[[vehicleId,id(1)],[vehicleId,id(2)]]);
 assert.deepEqual(packet.selectedSourceIds,[id(1),id(2)]);
 assert.equal(packet.selectionResolved,true);assert.equal(packet.executionEnabled,false);assert.equal(packet.status,"review-required");
 assert.equal(packet.sources[0].source.sha256,"a".repeat(64));assert.equal(packet.corpusRevision,CORPUS_REVISION);
 assert.notEqual(packet.sources[0],original);assert.notEqual(packet.sources[0].source,original.source);
 assert.ok(packet.blockers.length);
});
test("missing and unavailable protected evidence remain explicit without fallback",async()=>{
 const packet=await intakePacketSources(selection([id(1),id(2),id(3)]),{adapter:{async loadSource(v,s){if(s===id(1))return null;if(s===id(2))throw Error("denied");return ref(s);}}});
 assert.deepEqual(packet.issues.map(x=>[x.sourceId,x.kind]),[[id(1),"missing"],[id(2),"unavailable"]]);
 assert.equal(packet.selectionResolved,false);assert.equal(packet.sources.length,1);assert.equal(packet.executionEnabled,false);
});
test("rejects foreign, malformed, empty and oversized selections before any retrieval",async()=>{
 let calls=0;const adapter={async loadSource(){calls++;}};
 for(const ids of [[],["subaru-crosstrek:page:1"],[id(0)],[id("01")],Array.from({length:25},(_,i)=>id(i+1))])await assert.rejects(intakePacketSources(selection(ids),{adapter}),/selection/);
 assert.equal(calls,0);
});
test("fails closed on foreign identity, wrong revision, invalid hash and executable evidence",async()=>{
 for(const patch of [{vehicleId:"subaru-crosstrek"},{corpusRevision:"stale"},{source:{id:id(1),sha256:"bad"}},{executionEnabled:true},{id:id(2)}]){
  await assert.rejects(intakePacketSources(selection([id(1)]),{adapter:{async loadSource(){return {...ref(id(1)),...patch};}}}),/unauthorized/);
 }
});
