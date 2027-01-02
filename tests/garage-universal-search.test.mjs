import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import "../public/inventory-purchasing.js";
import "../public/repair-history.js";
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const manual=readFileSync(new URL("../public/manuals.html",import.meta.url),"utf8");
const methods=html.slice(html.indexOf("get smartSearchResults(){"),html.indexOf("async initApp()",html.indexOf("get smartSearchResults(){")));
const route=html.slice(html.indexOf("handleSmartSearchResult(res){"),html.indexOf("focusGarageSearchTarget(id){"));
function fixture(){
 const vehicles=[{id:"scion-xb",name:"2006 Scion xB",odometer:123},{id:"subaru-crosstrek",name:"2019 Subaru Crosstrek"}];
 const logs=Array.from({length:15},(_,i)=>({id:"l"+i,vehicle:"2006 Scion xB",vehicleId:"scion-xb",serviceType:"Brake service",date:"2026-10-01",cost:i,mileage:120,attachments:i===0?[{id:"a",name:"brake invoice.pdf"}]:[]}));
 const state={vehicles,logs,projects:[{id:"p",vehicleId:"subaru-crosstrek",title:"Brake repair",tasks:[{name:"Rotor bolts"}],attachments:[{id:"a",name:"brake quote.pdf"}],purchaseOrders:[{id:"po",vendor:"Brake supplier",orderNumber:"X1",lines:[{description:"Pads"}]}]}],inventory:[{id:"i",description:"Brake cleaner",partNumber:"BC-1",quantity:2,storageLocation:"CABINET-A",vehicleCompatibility:"Universal"}],toolInventory:[{id:"t",name:"Brake piston tool",notes:"Caliper"}],vendorOrders:[{id:"o",vendor:"Brake supplier",orderNumber:"X2",status:"Ordered",receiptSource:{name:"brake receipt.pdf"},receiptSearchText:"Premium ceramic lining batch ZQ-781",lines:[{description:"Brake shoes",vehicleCompatibility:"2006 Scion xB"}]}],maintenancePlans:[{id:"m",vehicleId:"subaru-crosstrek",title:"Brake fluid plan",status:"Planned"}],archivedMaintenance:[],activeVehicleId:"scion-xb",smartQuery:"brake",garageSearchCategory:"All",garageSearchExpanded:{},isLogForVehicle:(l,v)=>l.vehicleId===v.id,predictiveForVehicle:v=>[{id:"brake",serviceName:"Brake inspection",status:"Red",nextDueMileage:123}]};
 const window={MotorNotePurchasing:globalThis.MotorNotePurchasing,MotorNoteHistory:globalThis.MotorNoteHistory,MotorNoteConsumables:{readVehicles:()=>[{id:"c",scope:"garage",name:"Brake cleaner",status:"open",level:"low"}]}};
 return Object.assign(Object.create(new Function("window","return ({"+methods+"})")(window)),state);
}
test("universal search returns all local categories without a ten-result ceiling or active-vehicle bias",()=>{
 const a=fixture(),rows=a.smartSearchResults;
 assert.ok(rows.length>20);
 assert.equal(rows.filter(r=>r.group==="Service history").length,15);
 for(const name of ["Projects","Maintenance","Inventory","Tools","Purchasing","Consumables","Documents & receipts"])assert.ok(a.garageSearchGroups.some(g=>g.name===name),name);
 assert.equal(rows.filter(r=>r.type==="Maintenance").length,2);
 assert.ok(rows.some(r=>r.type==="Maintenance"&&r.target.vehicleId==="subaru-crosstrek"));
 assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
 const history=a.garageSearchGroups.find(g=>g.name==="Service history");
 assert.equal(a.garageSearchGroupRows(history).length,3);
 a.garageSearchCategory="Service history";assert.equal(a.garageVisibleSearchGroups.length,1);assert.equal(a.garageSearchGroupRows(history).length,15);
});
test("search matches nested order lines, part identifiers, task text and receipt names, honoring filters",()=>{
 const a=fixture();
 assert.equal(a.searchGarageRecords("BC1")[0].target.stockId,"i");
 assert.equal(a.searchGarageRecords("cabinet-a")[0].target.stockId,"i");
 assert.equal(a.searchGarageRecords("rotor bolts")[0].target.projectId,"p");
 assert.equal(a.searchGarageRecords("brake shoes type:order")[0].target.orderId,"o");
 assert.ok(a.searchGarageRecords("brake receipt.pdf").some(r=>r.type==="Vendor Receipt"));
 assert.ok(a.searchGarageRecords("vehicle:subaru brake").every(r=>r.target.vehicleId==="subaru-crosstrek"));
 assert.equal(a.searchGarageRecords("type:service cost:>10").length,4);
 assert.equal(a.searchGarageRecords("type:tool cost:>0").length,0);
 a.smartQuery='vehicle:"2006 Scion xB" "brake shoes" status:ordered';assert.equal(a.garageManualQuery,"brake shoes");
});
test("search routes exact matching stock, tools, orders, attachments, consumables and maintenance records",()=>{
 const a=fixture(),calls=[];
 Object.assign(a,new Function("return ({"+route+"})")(),{modals:{smartSearch:true},switchVehicle:id=>calls.push(["vehicle",id]),openRepairDetail:l=>calls.push(["log",l.id]),openProjectDetail:p=>calls.push(["project",p.id]),openEditPartModal:p=>calls.push(["stock",p.id]),openToolAction:t=>calls.push(["tool",t.id]),openConsumable:id=>calls.push(["consumable",id]),focusGarageSearchTarget:id=>calls.push(["focus",id])});
 for(const [type,expected] of [["Part Inventory",["stock","i"]],["Tool",["tool","t"]],["Vendor Order",["focus","order:o"]],["Attachment",["log","l0"]],["Consumable",["consumable","c"]],["Maintenance Plan",["focus","plan:m"]],["Project Attachment",["project","p"]]]){
  const row=a.searchGarageRecords("brake").find(r=>r.type===type);assert.ok(row,type);a.handleSmartSearchResult(row);assert.deepEqual(calls.at(-1),expected);
 }
 assert.equal(a.projectDetailView,"records");
});
test("manual search has an explicit all-vehicle handoff, not a duplicate local manual index",()=>{
 assert.match(html,/manualSearchLink\(garageManualQuery,garageSearchVehicle\)/);
 assert.match(html,/vehicleId==="all"\)params.set\("vehicle","-1"\)/);
 assert.match(manual,/Number.isInteger\(vi\)&&vi>=-1&&vi<M.vehicles.length/);
 assert.match(html,/aria-label="Result categories"/);
});

test("recognized receipt text returns the exact document and order target",()=>{
 const a=fixture(),rows=a.searchGarageRecords("ZQ-781");
 assert.equal(rows.length,1);assert.equal(rows[0].type,"Vendor Receipt");assert.equal(rows[0].target.orderId,"o");assert.match(rows[0].subtitle,/Document text:.*ZQ-781/);
 assert.equal(a.searchGarageRecords("ZQ-781 vehicle:subaru").length,0);
});
