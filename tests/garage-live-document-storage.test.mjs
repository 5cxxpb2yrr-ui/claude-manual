import test from "node:test";
import assert from "node:assert/strict";
import {planLiveDocumentStorage} from "../public/garage-live-document-storage.mjs";
const fixture=()=>({savedAt:"2026-12-11T00:00:00Z",inventory:[{id:"part"}],sourceDocuments:[{id:"doc",source:{name:"receipt.pdf",base64:"QUFB".repeat(1024)}}]});
function mockVault(full){
 const compact=structuredClone(full);
 delete compact.sourceDocuments[0].source.base64;
 compact.sourceDocuments[0].source.syncFileRef=1;
 return {hydrate:async s=>s.sourceDocuments[0].source.syncFileRef?structuredClone(full):structuredClone(s),prepare:async()=>({compact,report:{verified:true}})};
}
test("planner reports savings and does not mutate live records",async()=>{
 const state=fixture(),before=structuredClone(state);
 const result=await planLiveDocumentStorage(state,mockVault(state));
 assert.deepEqual(state,before);
 assert.equal(result.compact.sourceDocuments[0].source.syncFileRef,1);
 assert.deepEqual(result.compact.inventory,state.inventory);
 assert.ok(result.report.logicalBytesSaved>0);
 assert.equal(result.report.liveStateChanged,false);
});
test("planner rejects lossy reconstruction",async()=>{
 const state=fixture(),vault=mockVault(state),hydrate=vault.hydrate;
 vault.hydrate=async s=>{const result=await hydrate(s);if(s.sourceDocuments[0].source.syncFileRef)result.inventory=[];return result;};
 await assert.rejects(planLiveDocumentStorage(state,vault),/round-trip/);
});
test("planner propagates verification failure",async()=>{
 const state=fixture(),vault=mockVault(state);
 vault.prepare=async()=>{throw Error("checksum mismatch");};
 await assert.rejects(planLiveDocumentStorage(state,vault),/checksum/);
});
test("planner rejects missing live state",async()=>{
 await assert.rejects(planLiveDocumentStorage(null,{}),/unavailable/);
});

test("empty or legacy document collections preserve exact record shape",async()=>{
 for(const state of [{savedAt:"old",inventory:[]},{savedAt:"old",inventory:[],sourceDocuments:[]}]){
  const plan=await planLiveDocumentStorage(state,{});
  assert.deepEqual(plan.compact,state);
  assert.equal(plan.report.documents,0);
  assert.equal(plan.report.originals,0);
  assert.equal(plan.report.currentBytes,plan.report.compactBytes);
  assert.equal(plan.report.remainingLogicalBytesSaved,0);
  assert.equal(plan.report.liveStateChanged,false);
 }
});
test("review distinguishes remaining payload reduction from already compacted state",async()=>{
 const state=fixture(),vault=mockVault(state);
 const before=await planLiveDocumentStorage(state,vault);
 const after=await planLiveDocumentStorage(before.compact,vault);
 assert.equal(before.report.referenceCount,0);
 assert.equal(before.report.remainingLogicalBytesSaved,before.report.logicalBytesSaved);
 assert.equal(after.report.referenceCount,1);
 assert.equal(after.report.remainingLogicalBytesSaved,0);
 assert.equal(after.report.logicalBytesSaved,before.report.logicalBytesSaved);
 assert.equal(after.report.currentBytes,before.report.compactBytes);
});
