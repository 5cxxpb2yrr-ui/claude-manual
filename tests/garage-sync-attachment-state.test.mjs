import test from "node:test";
import assert from "node:assert/strict";
import {normalizeAttachmentState,attachmentDescriptors,attachmentIssues} from "../public/garage-sync-attachment-state.mjs";
const blob=new Blob([new Uint8Array([1,2,3,4,5])],{type:"application/pdf"});
const base={id:"pdf",name:"Receipt.pdf",type:"application/pdf",description:"Parts receipt"};
test("legacy portable and stored attachment normalize to identical verified metadata",async()=>{
 const raw={logs:[{id:"log",attachments:[{...base,dataUrl:"data:application/pdf;base64,AQIDBAU="}]}]};
 const local={logs:[{id:"log",attachments:[{...base,storageKey:"pdf"}]}]};
 const a=await normalizeAttachmentState(raw),b=await normalizeAttachmentState(local,async id=>id==="pdf"?blob:null);
 assert.deepEqual(a.state,b.state);assert.equal(a.files[0].size,5);assert.equal(a.state.logs[0].attachments[0].description,"Parts receipt");assert.equal(a.state.logs[0].attachments[0].dataUrl,undefined);
 assert.equal(raw.logs[0].attachments[0].dataUrl,"data:application/pdf;base64,AQIDBAU=");
 assert.deepEqual(attachmentIssues(a.state),[]);
 assert.equal(attachmentDescriptors(a.state).length,1);
 await assert.rejects(normalizeAttachmentState(local),/Original attachment unavailable/);
 await assert.rejects(normalizeAttachmentState({...local,logs:[{attachments:[{...base,storageKey:"different"}]}]},async()=>blob),/identity/);
 await assert.rejects(normalizeAttachmentState({logs:[{attachments:[{...base,size:6,dataUrl:"data:application/pdf;base64,AQIDBAU="}]}]}),/differ/);
});
test("inline or inconsistent references cannot enter a synchronized record",async()=>{
 const normalized=(await normalizeAttachmentState({logs:[{attachments:[{...base,dataUrl:"data:application/pdf;base64,AQIDBAU="}]}]})).state;
 const att=normalized.logs[0].attachments[0];
 assert.ok(attachmentIssues({logs:[{attachments:[{...att,dataUrl:"data:application/pdf;base64,AQIDBAU="}]}]}).length);
 assert.ok(attachmentIssues({logs:[{attachments:[att,{...att,syncSha256:"0".repeat(64)}]}]}).length);
});
