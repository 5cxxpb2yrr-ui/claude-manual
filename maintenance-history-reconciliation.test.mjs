import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const api=createRequire(import.meta.url)("./public/repair-history.js");
const scion={id:"scion-xb",name:"2006 Scion xB",odometer:219634},subaru={id:"subaru-crosstrek",name:"2019 Subaru Crosstrek",odometer:141265};
const vehicles=[scion,subaru],asOf="2026-12-08";
const row=(id,serviceType,extra={})=>({id,vehicleId:scion.id,vehicle:scion.name,serviceType,date:"2026-10-01",mileage:210000,...extra});
const ev=(id,serviceType)=>api.maintenanceEvidence({id},row("a",serviceType));
test("Explicit work is not inferred from checks, recommendations or unrelated fluids",()=>{
 assert.equal(ev("oil","Engine oil/fluid leak checked"),"none");
 assert.equal(ev("oil","Transmission fluid changed"),"none");
 assert.equal(ev("oil","Oil and filter changed"),"complete");
 assert.equal(ev("oil","Synthetic Oil & Filter Change"),"complete");
 assert.equal(ev("air_filter","Oil and filter changed, Air filter replaced"),"complete");
 assert.equal(ev("spark_plugs","Spark plug(s) replaced"),"complete");
 assert.equal(ev("subaru_brake_fluid","Brake fluid flushed/changed"),"complete");
 assert.equal(ev("subaru_brake_fluid","Brake fluid checked"),"none");
 assert.equal(ev("subaru_cvt_inspection","CVT fluid inspected"),"complete");
 assert.equal(ev("oil","Oil change recommended"),"none");
});
test("Combined schedule remains partial until its full scope is documented",()=>{
 assert.equal(ev("tires","Tires rotated"),"partial");
 assert.equal(ev("tires","Tires rotated, Brakes checked"),"complete");
 assert.equal(ev("subaru_tires","Tires rotated, Tire condition and pressure checked"),"complete");
 assert.equal(ev("subaru_annual_inspection","Brakes checked"),"partial");
 assert.equal(ev("subaru_30k_inspection","Maintenance inspection completed"),"none");
});
test("Only usable same-vehicle completion establishes the latest interval",()=>{
 const rows=[
 row("older","Oil and filter changed",{date:"2025-10-01",mileage:200000}),
 row("recent","Synthetic oil change",{date:"2026-12-03",mileage:219634}),
 row("flagged","Oil and filter changed",{date:"2026-12-04",importReviewRequired:true}),
 row("wrong","Oil and filter changed",{vehicleId:subaru.id,vehicle:subaru.name}),
 row("conflict","Oil and filter changed",{vehicle:subaru.name}),
 row("unknown","Oil and filter changed",{mileage:null}),
 row("future","Oil and filter changed",{date:"2027-01-01"}),
 row("over","Oil and filter changed",{mileage:230000}),
 row("sample","Oil and filter changed")
 ];
 const before=JSON.stringify(rows);
 const r=api.reconcileMaintenance({id:"oil"},rows,scion,vehicles,asOf);
 assert.equal(r.last.id,"recent");
 assert.deepEqual(new Set(r.review.map(x=>x.id)),new Set(["flagged","future","over"]));
 assert.ok(r.completed.some(x=>x.id==="unknown"),"A confirmed date-only service may establish calendar history");
 assert.equal(api.projectMaintenance({id:"oil",intervalMiles:5000,intervalDays:180},scion,rows.find(x=>x.id==="unknown"),asOf).nextDueMileage,null);
 assert.ok(!r.completed.some(x=>["wrong","conflict"].includes(x.id)));
 assert.equal(JSON.stringify(rows),before);
});
test("Exact legacy sample excluded but edited record retained",()=>{
 const sample=row(101,"Synthetic Oil & Filter Change",{date:"2026-05-04",mileage:212000,notes:"Changed with Mobil 1 5W-30 High Mileage and OEM Toyota filter. Torqued drain plug to 28 ft-lbs."});
 assert.equal(api.knownSample(sample),true);
 assert.equal(api.knownSample({...sample,notes:"Owner verified"}),false);
 assert.equal(api.reconcileMaintenance({id:"oil"},[sample],scion,vehicles,asOf).last,null);
});
