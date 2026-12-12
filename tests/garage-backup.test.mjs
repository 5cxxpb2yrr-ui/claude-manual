import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const m={exports:{}};new Function("module",readFileSync(new URL("../public/garage-backup.js",import.meta.url),"utf8"))(m);const B=m.exports;
const fixture=()=>({schemaVersion:9,vehicles:[{id:"v",name:"Car"}],logs:[{id:"l",vehicleId:"v",attachments:[{id:"a",storageKey:"a"}]}],projects:[{id:"p",vehicleId:"v",attachments:[{id:"b",storageKey:"b"}]}],inventory:[],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[{id:"arch"}],maintenanceSetupVersion:2});
test("portable backup includes both attachment files without changing source records",async()=>{
 const f=fixture(),before=JSON.stringify(f),b=await B.portable(f,async k=>"data:application/pdf;base64,"+(k==="a"?"YQ==":"Yg=="));
 assert.equal(b.logs[0].attachments[0].dataUrl,"data:application/pdf;base64,YQ==");assert.equal(b.projects[0].attachments[0].storageKey,undefined);assert.equal(JSON.stringify(f),before);
 assert.equal((await B.portable(b,()=>{throw Error("should not read");})).projects[0].attachments[0].dataUrl,"data:application/pdf;base64,Yg==");
});
test("missing attachment prevents export",async()=>{await assert.rejects(B.portable(fixture(),async()=>null),/Missing/);});
test("restore retains archived maintenance and explicitly empty ledger; rejects unknown vehicles and duplicates",()=>{
 const f=fixture(),r=B.candidate(f,{inventory:[],inventoryLedger:[],archivedMaintenance:[],maintenanceSetupVersion:3},()=>[]);
 assert.equal(r.archivedMaintenance.length,0);assert.equal(r.maintenanceSetupVersion,3);
 assert.throws(()=>B.candidate(f,{logs:[{id:"x",vehicleId:"wrong"}]},()=>[]),/Unknown vehicle/);
 assert.throws(()=>B.candidate(f,{logs:[f.logs[0],f.logs[0]]},()=>[]),/duplicate/);
});

test("recovery rejects malformed attachment collections and unsafe inline values before reading storage",async()=>{
 const f=fixture(),record=attachments=>({logs:[{id:"l",vehicleId:"v",attachments}]});
 for(const attachments of [{},[null],[[]],[{id:"a",data:"javascript:alert(1)"}],[{id:"a",dataUrl:"data:text/html;base64,YQ=="}],[{id:"a",data:"https://other.example/file.pdf"}],[{id:"a",data:"blob:https://example.test/expired"}],[{id:"a",dataUrl:"data:application/pdf;base64,YQ==",data:"data:application/pdf;base64,Yg=="}],[{storageKey:{id:"a"}}],[{}]]){
  assert.throws(()=>B.candidate(f,record(attachments),()=>[]),/attachment/i);
 }
 let reads=0;
 const bad={...f,logs:record([{id:"a",storageKey:"a",data:"javascript:alert(1)"}]).logs};
 await assert.rejects(B.portable(bad,async()=>{reads++;return "data:application/pdf;base64,YQ==";}),/Invalid inline attachment/);
 assert.equal(reads,0);
});
test("legacy inline data and valid existing storage references still recover",async()=>{
 const f=fixture(),inline="data:image/png;base64,YQ==";
 const next=B.candidate(f,{logs:[{id:"l",vehicleId:"v",attachments:[{id:"a",data:inline}]}]},()=>[]);
 const result=await B.portable(next,async key=>{assert.equal(key,"b");return "data:application/pdf;base64,Yg==";});
 assert.equal(result.logs[0].attachments[0].dataUrl,inline);
 assert.equal(result.logs[0].attachments[0].data,undefined);
 assert.equal(result.projects[0].attachments[0].dataUrl,"data:application/pdf;base64,Yg==");
});

test("independent inspection reports counts and embedded attachment bytes without changing the backup",async()=>{
 const backup=await B.portable(fixture(),async()=> "data:application/pdf;base64,YQ==");
 const before=JSON.stringify(backup);
 const report=await B.inspect(backup,9,()=>[]);
 assert.equal(report.portable,true);
 assert.equal(report.schemaVersion,9);
 assert.deepEqual(report.counts,{vehicles:1,logs:1,projects:1,inventory:0,inventoryLedger:0,vendorOrders:0,toolInventory:0,maintenancePlans:0,archivedMaintenance:1});
 assert.equal(report.attachments,2);assert.equal(report.attachmentBytes,2);
 assert.equal(JSON.stringify(backup),before);
});
test("independent inspection rejects incomplete, future-schema and nonportable backups",async()=>{
 const backup=await B.portable(fixture(),async()=> "data:application/pdf;base64,YQ==");
 const missing={...backup};delete missing.inventory;
 await assert.rejects(B.inspect(missing,9,()=>[]),/collection/);
 await assert.rejects(B.inspect({...backup,schemaVersion:10},9,()=>[]),/schema/);
 await assert.rejects(B.inspect(fixture(),9,()=>[]),/not portable/);
 const corrupt=JSON.parse(JSON.stringify(backup));corrupt.logs[0].attachments[0].dataUrl="data:application/pdf;base64,YR==";
 await assert.rejects(B.inspect(corrupt,9,()=>[]),/encoding/);
});
test("independent inspection rejects invalid references, duplicate records and ledger problems",async()=>{
 const backup=await B.portable(fixture(),async()=> "data:application/pdf;base64,YQ==");
 await assert.rejects(B.inspect({...backup,logs:[{...backup.logs[0],vehicleId:"missing"}]},9,()=>[]),/Unknown vehicle/);
 await assert.rejects(B.inspect({...backup,projects:[backup.projects[0],backup.projects[0]]},9,()=>[]),/duplicate/);
 await assert.rejects(B.inspect({...backup,inventory:[{id:"stock",quantity:1,reservedQuantity:2}]},9,()=>[]),/stock balance/);
 await assert.rejects(B.inspect({...backup,inventoryLedger:[{id:"entry"}]},9,()=>["Synthetic ledger discrepancy"]),/Synthetic ledger discrepancy/);
});

test("reminder extensions survive portable export, restore and independent inspection",async()=>{
 const engine={exports:{}};new Function("module",readFileSync(new URL("../public/garage-reminders.js",import.meta.url),"utf8"))(engine);const R=engine.exports;
 const f=fixture(),draft={scope:"vehicle",vehicleId:"v",title:"Synthetic inspection",note:"",priority:"high",dueDate:"",dueTime:"",dueMileage:null};
 f.vehicles=R.writeVehicles(f.vehicles,R.create([],draft,f.vehicles,"fixture-r","2026-01-01T00:00:00.000Z"));
 const portable=await B.portable(f,async()=>"data:application/pdf;base64,YQ==");
 assert.deepEqual(R.readVehicles(B.candidate(fixture(),portable,()=>[]).vehicles),R.readVehicles(f.vehicles));
 assert.equal((await B.inspect(portable,9,()=>[])).reminderCount,1);
 assert.equal((await B.inspect(await B.portable(fixture(),async()=>"data:application/pdf;base64,YQ=="),9,()=>[])).reminderCount,0);
 const bad=JSON.parse(JSON.stringify(portable));bad.vehicles[0].motorNoteRemindersV1[0].vehicleId="foreign";
 assert.throws(()=>B.candidate(fixture(),bad,()=>[]),/scope/);
 await assert.rejects(B.inspect(bad,9,()=>[]),/scope/);
 await assert.rejects(B.portable(bad,async()=>{throw Error("must not read attachments");}),/scope/);
});

test("metadata-addressed product photo records survive export, inspection and recovery without changing identity or bytes",async()=>{
 const f=fixture(),textHash="a".repeat(64),sha256="b".repeat(64);
 const doc={id:"document-"+textHash,textHash,kind:"product-lookup",name:"product.png",text:'{"title":"Fixture product"}',source:{name:"product.png",type:"image/png",size:1,sha256,base64:"YQ=="},links:[{kind:"part",id:"stock",label:"Fixture product"}]};
 f.inventory=[{id:"stock",quantity:1,reservedQuantity:0,unitCost:5}];f.sourceDocuments=[doc];
 const before=JSON.stringify(f),backup=await B.portable(f,async()=>"data:application/pdf;base64,YQ==");
 assert.deepEqual(backup.sourceDocuments,[doc]);assert.equal(JSON.stringify(f),before);
 assert.equal((await B.inspect(backup,9,()=>[])).portable,true);
 assert.deepEqual(B.candidate(fixture(),backup,()=>[]).sourceDocuments,[doc]);
 for(const bad of [{...doc,kind:"invoice"},{...doc,id:"document-"+"c".repeat(64)},{...doc,source:{...doc.source,type:"application/pdf"}},{...doc,source:{...doc.source,sha256:"invalid"}},{...doc,source:{...doc.source,size:2}}]){
  await assert.rejects(B.portable({...f,sourceDocuments:[bad]},async()=>"data:application/pdf;base64,YQ=="),/Invalid original document/);
 }
});

test("cloud restore checks exact bytes, compares records and blocks an empty backup on populated device",async()=>{
 const local=fixture(),backup=await B.portable(local,async()=> "data:application/pdf;base64,YQ=="),bytes=new TextEncoder().encode(JSON.stringify(backup)),id=Buffer.from(await crypto.subtle.digest("SHA-256",bytes)).toString("hex");
 const empty={...local,logs:[],projects:[],archivedMaintenance:[]};
 const review=await B.reviewCloudRestore(bytes,id,empty,9,()=>[]);
 assert.equal(review.blocked,false);assert.deepEqual(review.comparison.find(x=>x.key==="logs"),{key:"logs",current:0,incoming:1});
 assert.equal(review.localFingerprint,await B.restoreFingerprint({...empty,savedAt:"other"}));
 assert.notEqual(review.localFingerprint,await B.restoreFingerprint(local));
 assert.equal(review.attachmentBytes,2);
 await assert.rejects(B.reviewCloudRestore(bytes,"0".repeat(64),local,9,()=>[]),/checksum/);
 const emptyBytes=new TextEncoder().encode(JSON.stringify(empty)),emptyId=Buffer.from(await crypto.subtle.digest("SHA-256",emptyBytes)).toString("hex");
 const blocked=await B.reviewCloudRestore(emptyBytes,emptyId,local,9,()=>[]);assert.equal(blocked.blocked,true);assert.ok(blocked.losses.includes("logs"));assert.ok(blocked.losses.includes("attachments"));
 assert.equal((await B.reviewCloudRestore(emptyBytes,emptyId,empty,9,()=>[])).blocked,false);
});
