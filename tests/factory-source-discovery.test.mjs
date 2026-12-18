import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {CORPUS_REVISION,createFactoryCorpusAdapter} from "../public/factory-corpus-adapter.mjs";
import {discoveryFacets,rankScopeCandidates,discoverPacketSources,buildVehicleKnowledgeMap,loadVehicleKnowledgeMap} from "../public/factory-source-discovery.mjs";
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

test("Scion exact supporting scopes recover charging and bulletin candidates without unrelated scope expansion",()=>{
 const actual=[
  {scope:["Electrical","Charging Systems","Charging (1NZ-FE)","Generator"],sourceIds:[id(1877)]},
  {scope:["Electrical","Charging Systems","Charging (1NZ-FE)","Charging System"],sourceIds:[1872,1873,1874,1875].map(id)},
  {scope:["Electrical","Charging Systems","Charging System (1NZ-FE) - Service Specifications","Charging System (1NZ-FE)"],sourceIds:[1882,1883].map(id)},
  {scope:["General Information","OEM General Information","Service Specifications","Charging System (1NZ-FE)"],sourceIds:[5491,5492].map(id)},
  {scope:["General Information","Electrical","Preparation","Charging (1NZ-FE)"],sourceIds:[4355,4356,4357].map(id)},
  {scope:["Quick Lookups","Technical Bulletins","Technical Service Bulletins","Other Variant","Accessory Drive Belts"],sourceIds:[9922,14075].map(id)},
  {scope:["Engine Mechanical","Accessory Drive Belts","Engine Mechanical (1NZ-FE)","Drive Belt"],sourceIds:[id(2722)]},
  {scope:["General Information","Brakes","Preparation","Charging (1NZ-FE)"],sourceIds:[id(3811)]},
  {scope:["Electrical","Wiring Diagrams","OEM Connector End Views","Connector List"],sourceIds:[id(2601)]},
  {scope:["Engine Mechanical","Accessory Drive Belts","Engine Mechanical (1NZ-FE)","Timing Chain"],sourceIds:[id(2725)]}
 ];
 const result=rankScopeCandidates(V,"Replace alternator and drive belt",actual);
 const [alternator,belt]=result.groups;
 assert.equal(alternator.candidates[0].matchKind,"component-match");
 assert.deepEqual(alternator.candidates.filter(c=>c.matchKind==="supporting-scope").flatMap(c=>c.sourceIds).sort(),[1872,1873,1874,1875,1882,1883,4355,4356,4357,5491,5492].map(id).sort());
 const bulletin=belt.candidates.find(c=>c.supportingRole==="bulletin-applicability-review");
 assert.deepEqual(bulletin.sourceIds,[id(9922),id(14075)]);
 assert.equal(bulletin.variantReviewRequired,true);
 assert.equal(bulletin.executionEnabled,false);
 assert.ok(result.groups.every(g=>g.candidates.every(c=>c.executionEnabled===false&&c.status==="review-required")));
 const found=result.groups.flatMap(g=>g.candidates.flatMap(c=>c.sourceIds));
 for(const n of [3811,2601,2725])assert.ok(!found.includes(id(n)));
 const subaru=rankScopeCandidates(S,"alternator and drive belt",actual.map(r=>({...r,sourceIds:r.sourceIds.map(x=>x.replace(V,S))})));
 assert.ok(subaru.groups.every(g=>g.candidates.every(c=>c.matchKind!=="supporting-scope")));
 assert.equal(rankScopeCandidates(V,"rear brakes",actual).groups[0].candidates.length,0);
});

test("vehicle knowledge map retains exact nested scopes and direct IDs without double counting",()=>{
 const input=[
  {scope:["Electrical"],sourceIds:[id(1)]},
  {scope:["Electrical","Charging Systems"],sourceIds:[id(1),id(2),id(2)]},
  {scope:["Electrical","Charging Systems","Generator"],sourceIds:[id(3)]},
  {scope:["Electrical","Other Variant","Generator"],sourceIds:[id(4)]},
  {scope:["Quick Lookups","Technical Bulletins","Different variant/trim"],sourceIds:[id(4),id(5)]},
  {scope:["Empty"],sourceIds:[]}
 ];
 const result=buildVehicleKnowledgeMap(V,input);
 assert.equal(result.sourceCount,5);
 assert.equal(result.variantReviewSourceCount,2);
 assert.equal(result.scopeCount,6);
 assert.equal(result.executionEnabled,false);
 assert.equal(result.children.length,2);
 const electrical=result.children[0],charging=electrical.children[0];
 assert.deepEqual(electrical.scope,["Electrical"]);
 assert.deepEqual(electrical.directSourceIds,[id(1)]);
 assert.equal(electrical.sourceCount,4);
 assert.equal(electrical.variantReviewSourceCount,1);
 assert.deepEqual(charging.directSourceIds,[id(1),id(2)]);
 assert.equal(charging.sourceCount,3);
 assert.deepEqual(charging.children[0].directSourceIds,[id(3)]);
 assert.ok(result.blockers.length);
 assert.deepEqual(result,buildVehicleKnowledgeMap(V,[...input].reverse()));
 assert.throws(()=>buildVehicleKnowledgeMap(V,[{scope:["Generator"],sourceIds:[S+":page:1"]}]),/foreign/);
 assert.throws(()=>buildVehicleKnowledgeMap(V,[input[0],input[0]]),/Duplicate/);
});
test("knowledge map reads only the requested vehicle index",async()=>{
 const calls=[];
 const result=await loadVehicleKnowledgeMap(S,{adapter:{async loadScopeIndex(v){calls.push(v);return [{scope:["Engine"],sourceIds:[v+":page:1"]}];}}});
 assert.deepEqual(calls,[S]);
 assert.equal(result.vehicleId,S);
 assert.equal(result.corpusRevision,CORPUS_REVISION);
 assert.equal(result.sourceCount,1);
 assert.equal(result.children[0].executionEnabled,false);
});
