import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createFactoryCorpusAdapter,CORPUS_REVISION} from "../public/factory-corpus-adapter.mjs";
const V="scion-xb",S="subaru-crosstrek",roots={[V]:"scion-service-manual/2006 Scion xB Standard",[S]:"subaru-service-manual/2019 Subaru Crosstrek Limited"};
const row=(v,n)=>({source:{id:v+":page:"+n,page:n,path:"pages/"+n+".html",sha256:"a".repeat(64),title:"Synthetic evidence",scope:["Brakes","Rear"],breadcrumbs:[],review:"candidate",anchors:["native"],links:[],diagrams:[]},tables:[],passages:[]});
function fixture(){
 const data=new Map(),calls=[],m={schemaVersion:1,corpusRevision:CORPUS_REVISION,status:"candidate-only",executionEnabled:false,vehicles:{}};
 function add(v,name,value){const raw=JSON.stringify(value);data.set(v+"/"+name,raw);m.vehicles[v].files.push({path:name,bytes:Buffer.byteLength(raw),sha256:createHash("sha256").update(raw).digest("hex")});}
 for(const v of [V,S]){
  m.vehicles[v]={manualRoot:roots[v],files:[]};
  const r=row(v,600),id=r.source.id;
  r.source.technicalRecords=[{id:id+":technical:0",sourceId:id,kind:"torque",review:"candidate",executionEnabled:false,fastener:null,applicability:null,values:[{value:10,unit:"N·m"}]}];
  r.source.links=[{targetId:v+":page:1",targetExists:true,anchor:"native"}];
  for(const [i,rows] of [[0,[row(v,1),row(v,20)]],[1,[row(v,300),r]],[2,[row(v,900),row(v,999)]]])add(v,"evidence-"+String(i).padStart(4,"0")+".json",rows);
  add(v,"component-scope-index.json",[{scope:["Brakes","Rear"],sourceIds:[id]}]);add(v,"dtc-index.json",[{code:"P0001",sourceIds:[id]}]);
 }
 const fetcher=async(url,opts)=>{assert.ok(url.startsWith("/api/factory-corpus/"));assert.equal(opts.credentials,"same-origin");assert.equal(opts.redirect,"error");const path=url.slice("/api/factory-corpus/".length);calls.push(path);return new Response(path==="manifest.json"?JSON.stringify(m):data.get(path),{status:200,headers:{"content-type":"application/json"}});};
 return {data,calls,m,fetcher,add};
}
test("adapter resolves exact vehicle scope and DTC candidates; reads one matching shard",async()=>{
 const f=fixture(),a=createFactoryCorpusAdapter({fetcher:f.fetcher});
 assert.deepEqual(await a.lookupScope(V,["brakes"]),[{scope:["Brakes","Rear"],sourceIds:[V+":page:600"]}]);
 assert.deepEqual(await a.lookupDtc(V,"p0001"),[{code:"P0001",sourceIds:[V+":page:600"]}]);
 const r=await a.loadSource(V,V+":page:600");
 assert.equal(r.status,"review-required");assert.equal(r.executionEnabled,false);assert.equal(r.technicalRecords[0].fastener,null);assert.equal(r.technicalRecords[0].applicability,null);
 assert.equal(r.source.url,"/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/600.html");assert.ok(r.references[0].url.endsWith("/pages/1.html#native"));
 assert.deepEqual(f.calls.filter(x=>x.includes("evidence-")),[V+"/evidence-0001.json"]);assert.equal(f.calls.filter(x=>x==="manifest.json").length,1);
});
test("binary lookup handles gaps and boundaries without crossing vehicle identity",async()=>{
 const f=fixture(),a=createFactoryCorpusAdapter({fetcher:f.fetcher});
 assert.equal((await a.loadSource(S,S+":page:999")).source.page,999);
 assert.equal(await a.loadSource(S,S+":page:500"),null);
 await assert.rejects(a.loadSource(S,V+":page:600"),/foreign/);
 await assert.rejects(a.loadSource("unknown","unknown:page:1"),/Unknown vehicle/);
 assert.ok(f.calls.every(x=>x==="manifest.json"||x.startsWith(S+"/")));
});
test("adapter rejects altered bytes, unsafe authorization and oversized files",async()=>{
 const f=fixture(),a=createFactoryCorpusAdapter({fetcher:f.fetcher});
 const key=V+"/evidence-0001.json";f.data.set(key,f.data.get(key).replace("Synthetic","Malicious"));
 await assert.rejects(a.loadSource(V,V+":page:600"),/hash mismatch/);
 const g=fixture();g.m.executionEnabled=true;await assert.rejects(createFactoryCorpusAdapter({fetcher:g.fetcher}).manifest(),/authorization/);
 const h=fixture();h.m.vehicles[V].files.find(x=>x.path==="dtc-index.json").bytes=33554433;
 await assert.rejects(createFactoryCorpusAdapter({fetcher:h.fetcher}).lookupDtc(V,"P0001"),/partitioned/);assert.deepEqual(h.calls,["manifest.json"]);
});
test("adapter rejects foreign rows even when byte digest is valid",async()=>{
 const f=fixture(),name="evidence-0001.json",raw=JSON.stringify([row(S,600)]);f.data.set(V+"/"+name,raw);
 Object.assign(f.m.vehicles[V].files.find(x=>x.path===name),{bytes:Buffer.byteLength(raw),sha256:createHash("sha256").update(raw).digest("hex")});
 await assert.rejects(createFactoryCorpusAdapter({fetcher:f.fetcher}).loadSource(V,V+":page:600"),/foreign/);
});

function targetedFixture(){
 const f=fixture();
 const ids=[1,20,300,600,900,999];
 for(const v of [V,S]){
  const a=v+":page:600",b=v+":page:1";
  const sources=Object.fromEntries(ids.map((n,i)=>[v+":page:"+n,{evidence:"evidence-"+String(Math.floor(i/2)).padStart(4,"0")+".json",relationships:n===600||n===1?["relationships-0000.json","relationships-0001.json"]:[]}]));
  f.add(v,"relationships-0000.json",[{sourceId:b,targetId:a,status:"page-resolved"},{sourceId:v+":page:20",targetId:v+":page:300",status:"page-resolved"}]);
  f.add(v,"relationships-0001.json",[{sourceId:b,candidateProcedureIds:[a+":procedure"],operationCandidates:[],status:"exact-scope-candidate"}]);
  f.add(v,"source-directory.json",{schemaVersion:1,vehicleId:v,review:"candidate",executionEnabled:false,relationshipCount:3,sources});
 }
 return f;
}
test("partitioned lookup loads exactly one evidence shard and paginates incoming candidate relationships",async()=>{
 const f=targetedFixture(),a=createFactoryCorpusAdapter({fetcher:f.fetcher}),id=V+":page:600";
 assert.equal((await a.loadSource(V,id)).source.page,600);
 assert.deepEqual(f.calls.filter(x=>x.includes("evidence-")),[V+"/evidence-0001.json"]);
 assert.equal(await a.loadSource(V,V+":page:601"),null);
 const first=await a.loadRelationships(V,id);
 assert.equal(first.records.length,1);assert.equal(first.records[0].sourceId,V+":page:1");assert.equal(first.nextOffset,1);
 const second=await a.loadRelationships(V,id,{partitionOffset:first.nextOffset});
 assert.equal(second.records.length,1);assert.equal(second.records[0].executionEnabled,false);assert.equal(second.nextOffset,null);
 assert.equal(f.calls.filter(x=>x.endsWith("source-directory.json")).length,1);
});
test("legacy release explicitly reports unavailable partitioned relationships",async()=>{
 const f=fixture(),a=createFactoryCorpusAdapter({fetcher:f.fetcher});
 assert.equal((await a.loadRelationships(V,V+":page:600")).status,"partitioned-release-required");
 assert.deepEqual(f.calls,["manifest.json"]);
});
test("partitioned adapter fails closed on foreign relationship identity",async()=>{
 const f=targetedFixture(),name="relationships-0000.json",raw=JSON.stringify([{sourceId:V+":page:1",targetId:S+":page:1"}]);
 f.data.set(V+"/"+name,raw);Object.assign(f.m.vehicles[V].files.find(x=>x.path===name),{bytes:Buffer.byteLength(raw),sha256:createHash("sha256").update(raw).digest("hex")});
 await assert.rejects(createFactoryCorpusAdapter({fetcher:f.fetcher}).loadRelationships(V,V+":page:600"),/Foreign relationship target/);
});
