import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const garage=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const code=garage.slice(garage.indexOf("inventoryMatchKey(value) {"),garage.indexOf("guidedRepairProgress(entry) {"));
const mock=()=>({...new Function("return ({"+code+"})")(),projects:[{id:"p",title:"Repair",status:"Planned"}],toolInventory:[{id:"t",name:"Torque wrench"}],saveToStorage:async()=>true,toolToday:()=>"2026-11-26"});
const draft=(m,action,extra={})=>{m.openToolAction(m.toolInventory[0]);return {...m.toolActionDraft,action,reason:"Test",...extra};};
test("checkout and return preserve tool identity and distinguish project availability",async()=>{
 const m=mock();m.toolActionDraft=draft(m,"checkout",{projectId:"p"});assert.equal(await m.commitToolAction(),true);
 assert.equal(m.toolAvailability(m.toolInventory[0],"p").available,true);assert.equal(m.toolAvailability(m.toolInventory[0],"other").available,false);
 m.toolActionDraft=draft(m,"return");assert.equal(await m.commitToolAction(),true);assert.equal(m.toolInventory[0].activity.length,2);assert.equal(m.toolInventory[0].id,"t");
});
test("borrowed and loaned tools cannot be double checked out",()=>{
 const m=mock(),tool=m.toolInventory[0];const loan=m.applyToolAction(tool,draft(m,"loan",{holder:"Borrower",due:"2026-11-30"}));
 assert.equal(m.toolAvailability(loan).available,false);assert.throws(()=>m.applyToolAction({...tool,ownership:"borrowed"},draft(m,"loan",{holder:"Other"})),/owned/);
 assert.throws(()=>m.applyToolAction(loan,{...draft(m,"checkout",{projectId:"p"}),expectedHistory:1}),/not available/);
});
test("calibration dates and references are required and overdue tools are flagged",()=>{
 const m=mock(),tool=m.toolInventory[0];
 assert.throws(()=>m.applyToolAction(tool,draft(m,"calibrate",{calibratedOn:"2026-02-30",calibrationDue:"2027-02-28",certificate:"C"})),/valid date/);
 const next=m.applyToolAction(tool,draft(m,"calibrate",{calibratedOn:"2026-10-01",calibrationDue:"2026-11-25",certificate:"C"}));
 assert.equal(m.toolAvailability(next).available,false);assert.equal(next.activity[0].after.calibrationCertificate,"C");
});
test("special service tool match, readiness warning and failed save rollback",async()=>{
 const m=mock();m.toolInventory=[{id:"t",name:"Puller",specialToolNumber:"09228-06501",custody:{status:"loaned",holder:"A"}}];
 assert.equal(m.planToolMatches("SST 09228-06501").length,1);
 const r=m.projectReadiness({id:"p",repairPlan:{tools:[{name:"SST 09228-06501"}]}});
 assert.equal(r.items.find(x=>x.id==="tool-0").inventoryMatch,false);
 m.toolActionDraft=draft(m,"return");m.saveToStorage=async()=>false;assert.equal(await m.commitToolAction(),false);assert.equal(m.toolInventory[0].custody.status,"loaned");
});

test("numbered factory tools never match a similar name or a different identifier",()=>{
 const m=mock();m.toolInventory=[{id:"a",name:"Puller",specialToolNumber:"09703-30011",storageLocation:"A/1"},{id:"b",name:"SST 09703-30011",specialToolNumber:"09703-30012"},{id:"c",name:"Puller"}];
 assert.deepEqual(m.planToolMatches("Puller (SST 09703-30011)").map(t=>t.id),["a"]);
 assert.deepEqual(m.planToolMatches("0970330011").map(t=>t.id),["a"]);
 assert.deepEqual(m.planToolMatches("Special service tool"),[]);
 assert.deepEqual(m.planToolMatches("09703-30013"),[]);
});
test("multi-number SST coverage requires every exact tool to be available and never confirms preparation",()=>{
 const m=mock();m.toolInventory=[{id:"a",name:"Tool A",specialToolNumber:"09703-30011",storageLocation:"A/1"},{id:"b",name:"Tool B",specialToolNumber:"09718-00010",custody:{status:"loaned",holder:"Fixture"}}];
 const p={id:"p",repairPlan:{tools:[{name:"SST 09703-30011 and 09718-00010"}]}};
 let row=m.projectReadiness(p).items.find(x=>x.id==="tool-0");
 assert.equal(row.inventoryMatch,false);assert.equal(row.done,false);assert.match(row.detail,/A\/1/);assert.match(row.detail,/Loaned out/);
 m.toolInventory[1].custody={status:"available"};row=m.projectReadiness(p).items.find(x=>x.id==="tool-0");
 assert.equal(row.inventoryMatch,true);assert.equal(row.done,false);assert.equal(row.numbered.length,2);
});
test("factory tool evidence compares each source identifier without creating tool records",()=>{
 const m=mock();m.toolInventory=[{id:"a",name:"Fixture",specialToolNumber:"09703-30011",storageLocation:"B/2"}];const before=JSON.stringify(m.toolInventory);
 const rows=m.factoryNumberedToolRows(["09703-30011","09718-00010","09703-30011"],{id:"p"});
 assert.equal(rows.length,2);assert.match(rows[0].detail,/B\/2/);assert.match(rows[1].detail,/No exact SST number/);assert.equal(JSON.stringify(m.toolInventory),before);
});
