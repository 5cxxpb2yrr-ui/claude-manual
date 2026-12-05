import test from "node:test";
import assert from "node:assert/strict";
import {createFactoryCandidateStore} from "../public/factory-candidate-store.mjs";
import {CORPUS_REVISION,buildCandidateReference} from "../public/factory-corpus-adapter.mjs";
const v="scion-xb",id=v+":page:1";
const pack=()=>({schemaVersion:1,corpusRevision:CORPUS_REVISION,vehicleId:v,sourceId:id,shard:"evidence-0000.json",shardSha256:"a".repeat(64),status:"review-required",executionEnabled:false,row:{source:{id,page:1,path:"pages/1.html",sha256:"b".repeat(64),title:"Synthetic",review:"candidate",anchors:[],scope:[],breadcrumbs:[],diagrams:[],links:[]},tables:[],passages:[]}});
test("offline candidate store requires explicit download and IndexedDB",async()=>{
 const s=createFactoryCandidateStore({indexedDB:null});
 assert.equal(await s.download({prepareOfflineSource:async()=>null},v,id),null);
 await assert.rejects(s.download({prepareOfflineSource:async()=>pack()},v,id),/IndexedDB required/);
 await assert.rejects(s.read(v,id),/IndexedDB required/);
});
test("offline import rejects executable or mismatched evidence before opening storage",async()=>{
 const s=createFactoryCandidateStore({indexedDB:null});
 for(const [mutate,reason] of [[p=>p.executionEnabled=true,/authorization/],[p=>p.sourceId=v+":page:2",/identity mismatch/],[p=>p.shard="../x",/provenance/],[p=>p.row.source.id="subaru-crosstrek:page:1",/foreign/]]){
  const p=pack();mutate(p);await assert.rejects(s.download({prepareOfflineSource:async()=>p},v,id),reason);
 }
 assert.equal(buildCandidateReference(v,pack().row).executionEnabled,false);
});
