import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {CORPUS_REVISION,createFactoryCorpusAdapter} from "../public/factory-corpus-adapter.mjs";
import {discoveryFacets,rankScopeCandidates,discoverPacketSources} from "../public/factory-source-discovery.mjs";
const V="scion-xb",S="subaru-crosstrek",id=n=>V+":page:"+n;
const rows=[
 {scope:["Starting and Charging","Alternator"],sourceIds:[id(1),id(2)]},
 {scope:["Engine","Drive Belt"],sourceIds:[id(3)]},
 {scope:["Engine","Drive Belt","Technical Service Bulletins"],sourceIds:[id(4)]},
 {scope:["Starting and Charging","Generator"],sourceIds:[id(5)]},
 {scope:["Engine","Timing Belt"],sourceIds:[id(6)]},
 {scope:["Unrelated"],sourceIds:[id(7)]}
];
test("combined objective preserves separate component facets and aliases",()=>{
 assert.deepEqual(discoveryFacets("Replace alternator and drive belt").map(x=>x.label),["Alternator","Drive belt"]);
 assert.deepEqual(discoveryFacets("Replace alternator and timing belt").map(x=>x.label),["Alternator","timing belt"]);
 assert.deepEqual(discoveryFacets("Replace rear brake shoes").map(x=>x.label),["rear brake shoes"]);
 const r=rankScopeCandidates(V,"Replace alternator and drive belt",rows);
 assert.deepEqual(r.unmatchedFacets,[]);
 assert.deepEqual(r.groups[0].candidates.flatMap(x=>x.sourceIds),[id(1),id(2),id(5)]);
 assert.deepEqual(r.groups[1].candidates.flatMap(x=>x.sourceIds),[id(3),id(4)]);
 assert.equal(r.executionEnabled,false);assert.ok(r.blockers.length);
});
test("missing facets and truncation remain explicit; foreign rows fail closed",()=>{
 const r=rankScopeCandidates(V,"alternator and drive belt and radiator",rows,{limit:1});
 assert.deepEqual(r.unmatchedFacets,["radiator"]);assert.equal(r.groups[0].truncated,true);
 assert.equal(r.groups[0].candidates[0].sourceIdsTruncated,true);
 assert.throws(()=>rankScopeCandidates(V,"alternator",[{scope:["Alternator"],sourceIds:[S+":page:1"]}]),/foreign/);
 assert.throws(()=>rankScopeCandidates(V,"alternator",rows,{limit:25}),/bounds/);
});
test("real adapter discovery reads only manifest and selected vehicle scope index; integrity errors propagate",async()=>{
 const raw=JSON.stringify(rows),bytes=Buffer.byteLength(raw),sha256=createHash("sha256").update(raw).digest("hex");
 const calls=[],files=["evidence-0000.json","component-scope-index.json","dtc-index.json"].map(path=>({path,bytes,sha256}));
 const manifest={schemaVersion:1,corpusRevision:CORPUS_REVISION,status:"candidate-only",executionEnabled:false,vehicles:{[V]:{manualRoot:"scion-service-manual/2006 Scion xB Standard",files},[S]:{manualRoot:"subaru-service-manual/2019 Subaru Crosstrek Limited",files}}};
 let corrupt=false;
 const adapter=createFactoryCorpusAdapter({fetcher:async url=>{
  calls.push(url);return new Response(url.endsWith("manifest.json")?JSON.stringify(manifest):corrupt?raw.replace("Alternator","Xlternator"):raw,{headers:{"content-type":"application/json"}});
 }});
 const result=await discoverPacketSources({vehicleId:V,objective:"alternator and drive belt"},{adapter});
 assert.equal(result.corpusRevision,CORPUS_REVISION);
 assert.deepEqual(calls,["/api/factory-corpus/manifest.json","/api/factory-corpus/"+V+"/component-scope-index.json"]);
 corrupt=true;
 await assert.rejects(discoverPacketSources({vehicleId:V,objective:"alternator"},{adapter}),/hash mismatch/);
});
