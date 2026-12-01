import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {inventoryIntelligence,purchaseOverlap}=require("../public/inventory-demand.js");
const {build}=require("../public/garage-mission.js");
const stock={id:"a",description:"Alternator",partNumber:"A-1",vehicleCompatibility:"Scion",quantity:2,unit:"each",unitCost:50};
const storage={groups:[{items:[{id:"a",available:1}]}],issues:[],reorder:[]};
const base={inventory:[stock],forecast:{rows:[],reviews:[]},storage,integrity:{issues:[],ledgerIssues:[]}};
test("unassigned recorded cost excludes reservations and does not mutate stock",()=>{
 const before=JSON.stringify(base);
 const result=inventoryIntelligence(base);
 assert.equal(result.unassignedValue,50);assert.equal(result.valueAvailable,true);
 assert.equal(JSON.stringify(base),before);
 assert.equal(inventoryIntelligence({...base,forecast:{rows:[],reviews:[{key:"unknown"}]}}).valueAvailable,false);
 assert.equal(inventoryIntelligence({...base,integrity:{issues:[{}]}}).unassigned.length,0);
 assert.equal(inventoryIntelligence({...base,reports:[{status:"open",inventoryId:"a"}]}).unassigned.length,0);
});
test("contention requires different projects and uncovered demand",()=>{
 const first={key:"project:p:r",projectId:"p",source:"Project P",kind:"project",candidateIds:["a"],shortage:0},second={...first,key:"project:q:r",projectId:"q",source:"Project Q",shortage:1};
 const report=inventoryIntelligence({...base,forecast:{rows:[first,second],reviews:[]}});
 assert.equal(report.contention.length,1);assert.equal(report.unassignedValue,0);
 assert.equal(inventoryIntelligence({...base,forecast:{rows:[first,{...second,projectId:"p"}]}}).contention.length,0);
 assert.equal(inventoryIntelligence({...base,forecast:{rows:[first,{...second,shortage:0}]}}).contention.length,0);
});
test("purchase overlap matches verified part identity, unit and fitment and subtracts received quantity",()=>{
 const line={description:"Alternator",partNumber:"A1",quantity:1,vehicleCompatibility:"Scion",unit:"each"};
 const orders=[{status:"Partially received",lines:[{...line,quantity:3,receivedQuantity:2}]}];
 const result=purchaseOverlap({lines:[line]},[stock],orders,storage);
 assert.equal(result.length,1);assert.equal(result[0].onHand,1);assert.equal(result[0].incoming,1);
 assert.equal(purchaseOverlap({lines:[{...line,vehicleCompatibility:"Subaru"}]},[stock],orders,storage).length,0);
 assert.equal(purchaseOverlap({lines:[{...line,unit:"set"}]},[stock],orders,storage).length,0);
 assert.equal(purchaseOverlap({lines:[{...line,demandKey:"project:p:r"}]},[stock],orders,storage).length,0);
 assert.equal(purchaseOverlap({receiptSelection:true,lines:[line]},[stock],orders,storage).length,0);
});
test("forecast depletion does not duplicate explicit reorder and consumable report",()=>{
 const usage={id:"a",review:true,status:"estimated",daysRemaining:7,events:4};
 const context={...base,consumption:{items:[usage]}};
 assert.equal(inventoryIntelligence(context).replenishment.length,1);
 assert.equal(inventoryIntelligence({...context,storage:{...storage,reorder:[{id:"a"}]}}).replenishment.length,0);
 assert.equal(inventoryIntelligence({...context,reports:[{status:"open",inventoryId:"a"}]}).replenishment.length,0);
 assert.equal(inventoryIntelligence({...context,consumption:{items:[{...usage,status:"insufficient-history"}]}}).replenishment.length,0);
});
test("Mission Control routes shared stock review and preserves critical save errors",()=>{
 const intelligence={contention:[{id:"a"}],replenishment:[{id:"b"}]};
 const result=build({today:"2026-11-30",intelligence});
 assert.equal(result.next.id,"stock-contention");assert.equal(result.next.target.view,"intelligence");
 assert.equal(build({today:"2026-11-30",intelligence,saveError:true}).next.id,"save-error");
});
