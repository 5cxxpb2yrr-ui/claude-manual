import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {validateSyncState} from "../public/garage-sync-validator.mjs";
import {planReconciliation} from "../garage-sync-reconcile.mjs";
const m={exports:{}};new Function("module",readFileSync(new URL("../public/repair-history.js",import.meta.url),"utf8"))(m);const H=m.exports;
const vehicle={id:"s",name:"Scion"},other={id:"u",name:"Subaru"},vehicles=[vehicle,other];
const logs=[{id:"1",vehicleId:"s",vehicle:"Scion",serviceType:"Filter replacement",date:"2026-11-01",cost:25,materialConsumedValue:8,installedParts:[{description:"Filter",partNumber:"F-01",quantity:1,unit:"each"}],guidedExecution:{elapsedMs:3600000,findings:[{text:"Damaged seal",resolution:"Replaced",status:"resolved"}],torqueChecks:[{target:"Bolt",specification:"Historical",source:"Factory page 2"}]}},{id:"2",vehicleId:"s",serviceType:"Filter replacement",date:"2026-10-01",cost:10},{id:"3",vehicleId:"u",serviceType:"Filter replacement",cost:99},{id:"4",vehicleId:"s",vehicle:"Subaru",cost:88},{id:"5",vehicle:"Scion",serviceType:"Inspection",date:"2026-09-01"}];
test("scope excludes other and contradictory vehicles; totals do not double count material",()=>{
 const r=H.history({logs,vehicle,vehicles});assert.equal(r.summary.recordCount,3);assert.equal(r.summary.costTotal,35);assert.equal(r.summary.costCount,2);assert.equal(r.summary.durationMs,3600000);assert.equal(r.summary.durationCount,1);assert.equal(r.repeat[0].records.length,2);assert.equal(r.parts[0].quantity,1);
});
test("personal evidence searchable by normalized manufacturer number, finding and torque reference",()=>{
 for(const q of ["F01","damaged seal","factory page 2"])assert.equal(H.history({logs,vehicle,vehicles,query:q}).filtered[0].id,"1");
 assert.equal(H.history({logs,vehicle,vehicles,query:"unrecorded"}).filtered.length,0);
});
test("missing costs and durations remain unknown; duplicate IDs excluded; predictions require history",()=>{
 const r=H.history({logs:[...logs,{...logs[0]}],vehicle,vehicles,predictions:[{id:"a",hasHistory:true,status:"Red"},{id:"b",hasHistory:false,status:"Red"}]});assert.equal(r.summary.duplicateIds,1);assert.equal(r.summary.costTotal,10);assert.equal(r.summary.durationCount,0);assert.equal(r.schedule.length,1);assert.equal(r.records.find(x=>x.id==="5").cost,null);
});
test("history ignores purchased but uninstalled parts and never mutates records",()=>{
 const x=[{id:"a",vehicleId:"s",purchaseOrders:[{lines:[{partNumber:"P1",quantity:2}]}]}],before=JSON.stringify(x);
 assert.equal(H.history({logs:x,vehicle,vehicles}).parts.length,0);assert.equal(JSON.stringify(x),before);
});


test("confirmed schedule completion supersedes older imported air-filter history without requiring title wording",()=>{
 const car={...vehicle,odometer:219634},sch={id:"air_filter",serviceName:"Engine Air Filter Replacement"},old={id:"history-import-fixture",vehicleId:"s",serviceType:"Oil and filter changed, Air filter replaced",date:"2022-04-11",mileage:180595,importedHistory:true};
 const recent={id:"predictive-service-fixture",vehicleId:"s",scheduleId:"air_filter",serviceType:"Installed replacement filter",date:"2026-12-12",mileage:219000};
 const result=H.reconcileMaintenance(sch,[old,recent],car,[car,other],"2026-12-14");assert.equal(result.last.id,recent.id);assert.equal(result.last.mileage+15000,234000);
 for(const invalid of [{...recent,vehicleId:"u"},{...recent,mileage:220000},{...recent,date:"2026-12-15"},{...recent,importReviewRequired:true},{...recent,scheduleId:"cabin_filter"},{...recent,id:"purchase-fixture"},{...recent,importedHistory:true}])assert.equal(H.reconcileMaintenance(sch,[old,invalid],car,[car,other],"2026-12-14").last.id,old.id);
 for(const id of ["maintenance-service-fixture","project-service-fixture"])assert.equal(H.reconcileMaintenance(sch,[old,{...recent,id}],car,[car,other],"2026-12-14").last.id,id);
 assert.equal(H.maintenanceEvidence(sch,{serviceType:"Replaced engine air filter"}),"complete");assert.equal(H.maintenanceEvidence(sch,{serviceType:"Engine air filter replacement recommended"}),"none");
});


test("all valid historical services count, with no global reminder epoch or fabricated due point",()=>{
 const car={...vehicle,odometer:80000},schedule={id:"spark_plugs",serviceName:"Spark Plug Replacement",intervalMiles:30000,intervalDays:1095},asOf="2027-01-02";
 const old={id:"synthetic-old-service",vehicleId:"s",serviceType:"Spark plugs replaced",date:"2022-05-01",mileage:30000};
 const rows=[old,{...old,id:"other-car",vehicleId:"u",date:"2026-12-02"},{...old,id:"receipt",category:"Receipt",date:"2026-12-04"},{...old,id:"recommendation",serviceType:"Spark plug replacement recommended",date:"2026-12-09"},{...old,id:"unconfirmed",importReviewRequired:true,date:"2026-12-10"},{...old,id:"future",date:"2027-01-03"},{...old,id:"over-mileage",mileage:90000},{...old,id:"duplicate",date:"2026-12-01"},{...old,id:"duplicate",date:"2026-12-02"}];
 const before=JSON.stringify(rows),e=H.reconcileMaintenance(schedule,rows,car,[car,other],asOf),p=H.projectMaintenance(schedule,car,e.last,asOf,28,e.completed.length);
 assert.equal(e.last.id,old.id);assert.equal(e.completed.length,1);assert.equal(p.status,"Red");assert.equal(p.lastPerformedDate,old.date);assert.equal(p.nextDueMileage,60000);assert.equal(p.remainingMiles,-20000);assert.equal(JSON.stringify(rows),before);
 const none=H.projectMaintenance(schedule,car,null,asOf);assert.equal(none.status,"Review");assert.equal(none.lastPerformedDate,null);assert.equal(none.nextDueMileage,null);assert.equal(none.remainingDays,null);assert.equal(none.dueDateISO,null);
 const dateOnly={...old,mileage:null};assert.equal(H.reconcileMaintenance(schedule,[dateOnly],car,[car,other],asOf).last.id,old.id);const dateProjection=H.projectMaintenance(schedule,car,dateOnly,asOf);assert.equal(dateProjection.status,"Red");assert.equal(dateProjection.nextDueMileage,null);assert.equal(dateProjection.basis,"time");
});
test("canonical display uses exact action aliases and keeps original titles and partial evidence",()=>{
 const a={serviceType:"Replaced engine air filter"},b={serviceType:"Air filter replaced"},c={serviceType:"Spark plug replacement recommended"},complete={serviceType:"Tire Rotation & Brake Inspection"},partial={serviceType:"Tires rotated"};
 assert.equal(H.serviceTitle(a),"Engine Air Filter Replacement");assert.equal(H.serviceTitle(a),H.serviceTitle(b));assert.equal(H.serviceTitle(c),c.serviceType);assert.equal(H.serviceTitle({serviceType:"Oil and filter changed, Air filter replaced"}),"Engine Oil & Filter Change · Engine Air Filter Replacement");assert.equal(H.serviceTitle({serviceType:"Oil changed, unrelated finding"}),"Oil changed, unrelated finding");
 assert.equal(H.maintenanceEvidence({id:"tires"},complete),"complete");assert.equal(H.maintenanceEvidence({id:"tires"},partial),"partial");assert.equal(H.maintenanceEvidence({id:"subaru_tires"},{serviceType:"Tire Rotation & Inspection"}),"complete");assert.equal(H.maintenanceEvidence({id:"subaru_annual_inspection"},{serviceType:"Annual Brake, Axle & Chassis Inspection"}),"complete");assert.equal(H.maintenanceEvidence({id:"subaru_30k_inspection"},{serviceType:"30,000-Mile Drive Belt, Fuel, Cooling & Wheel-Bearing Inspection"}),"complete");assert.equal(H.maintenanceEvidence({id:"oil"},{serviceType:"Oil filter replaced"}),"partial");assert.equal(H.maintenanceEvidence({id:"spark_plugs"},{serviceType:"Spark Plug Replacement",category:"Observation"}),"none");
 const rows=[{id:"a",vehicleId:"s",date:"2026-10-04",...a},{id:"b",vehicleId:"s",date:"2026-11-04",...b}],before=JSON.stringify(rows),result=H.history({vehicle,vehicles,logs:rows,query:"Engine Air Filter Replacement"});assert.deepEqual(result.filtered.map(r=>r.id),["b","a"]);assert.equal(result.repeat[0].name,"Engine Air Filter Replacement");assert.equal(result.records[1].serviceType,a.serviceType);assert.equal(JSON.stringify(rows),before);
});
test("skipped historical occurrence is a reviewed planning anchor, never completed service; newer records or reopening supersede it",()=>{
 const car={...vehicle,odometer:80000},schedule={id:"spark_plugs",intervalMiles:30000,intervalDays:1095},asOf="2027-01-02",old={id:"synthetic-old",serviceType:"Spark plug replacement",date:"2022-05-01",mileage:30000};
 const draft={id:"skip-fixture",schedule,vehicle:car,last:old,asOf,anchorDate:asOf,anchorMileage:80000,reason:"completed-without-record",confirmed:true};
 for(const invalid of [{confirmed:false},{anchorDate:"2027-01-03"},{anchorDate:"2022-05-01"},{anchorMileage:0},{anchorMileage:80001},{reason:""},{anchorMileage:null}])assert.throws(()=>H.createReview({...draft,...invalid}));
 const record=H.createReview(draft),reviewed={...car,[H.reviewField]:[record]},prediction=H.projectMaintenance(schedule,reviewed,old,asOf);
 assert.equal(car[H.reviewField],undefined);assert.equal(prediction.hasHistory,true);assert.equal(prediction.hasReviewedSkip,true);assert.equal(prediction.lastPerformedDate,old.date);assert.equal(prediction.lastPerformedMileage,old.mileage);assert.equal(prediction.anchorDate,asOf);assert.equal(prediction.nextDueMileage,110000);assert.equal(prediction.status,"Green");assert.equal(prediction.confidence,"Planning estimate");
 const without=H.createReview({...draft,id:"skip-unknown",last:null}),unrecorded=H.projectMaintenance(schedule,{...car,[H.reviewField]:[without]},null,asOf);assert.equal(unrecorded.hasHistory,false);assert.equal(unrecorded.lastPerformedDate,null);assert.equal(unrecorded.lastLogId,null);assert.equal(unrecorded.hasReviewedSkip,true);
 const completion={id:"new-service",serviceType:"Spark plugs replaced",date:"2026-12-10",mileage:79000};assert.equal(H.projectMaintenance(schedule,reviewed,completion,asOf).hasReviewedSkip,false);assert.equal(H.projectMaintenance(schedule,reviewed,completion,asOf).lastLogId,completion.id);
 const reopened=H.createReview({...draft,id:"undo",vehicle:reviewed,kind:"reopen"});assert.equal(H.projectMaintenance(schedule,{...reviewed,[H.reviewField]:[record,reopened]},old,asOf).status,"Red");
 assert.equal(H.projectMaintenance(schedule,{...reviewed,odometer:110001},old,"2027-02-01").status,"Red");
});

test("review persistence survives portable backup, restore validation, sync journal and reconciliation as vehicle metadata only",async()=>{
 const B=createRequire(import.meta.url)("../public/garage-backup.js"),car={...vehicle,odometer:80000},schedule={id:"spark_plugs",intervalMiles:30000,intervalDays:1095},asOf="2027-01-02";
 const before={schemaVersion:9,maintenanceSetupVersion:2,vehicles:[car],logs:[],projects:[],inventory:[],inventoryLedger:[],maintenancePlans:[],archivedMaintenance:[],vendorOrders:[],toolInventory:[]};
 const review=H.createReview({id:"review-fixture",schedule,vehicle:car,last:null,asOf,anchorDate:asOf,anchorMileage:80000,reason:"completed-without-record",confirmed:true});
 const after={...before,vehicles:[{...car,[H.reviewField]:[review]}]};
 assert.deepEqual(validateSyncState(after),[]);assert.deepEqual((await B.portable(after,()=>{throw Error("No file expected");})).vehicles[0][H.reviewField],[review]);
 assert.equal((await B.inspect(after,9,()=>[])).portable,true);assert.deepEqual(B.candidate(before,after,()=>[]).vehicles[0][H.reviewField],[review]);
 const batch=B.buildChangeBatch(before,after,{id:"fixture-review-change",sequence:1,reason:"Historical service occurrence skipped"});assert.deepEqual(batch.operations.map(o=>[o.collection,o.kind]),[["vehicles","update"]]);
 const planned=planReconciliation({revision:0,state:before,tombstones:[],applied:[]},batch,{deviceId:"fixture-device",baseRevision:0,validateState:validateSyncState});assert.equal(planned.status,"candidate");assert.deepEqual(planned.next.state.vehicles[0][H.reviewField],[review]);assert.deepEqual(planned.next.state.logs,[]);assert.deepEqual(planned.next.state.inventoryLedger,[]);
});
test("review save is atomic on snapshot failure, stale decision or storage failure and rejects active work",async()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8"),source=html.slice(html.indexOf(" maintenanceReviewRow(vehicleId,scheduleId)"),html.indexOf(" get maintenancePlannerItems()"));
 const methods=new Function("window","return ({"+source+"})")({MotorNoteHistory:H});
 const asOf="2027-01-02",car={...vehicle,odometer:80000},schedule={id:"spark_plugs",serviceName:"Spark Plug Replacement",intervalMiles:30000,intervalDays:1095},row={...schedule,...H.projectMaintenance(schedule,car,null,asOf),reviewEvidenceKey:null};
 const fixture=()=>Object.assign({},methods,{activeVehicle:car,vehicles:[car],logs:[],historyReconciliationRows:[row],toolToday:()=>asOf,createSafetySnapshot:async()=>true,saveToStorage:async()=>true,getPersistableState(){return {vehicles:this.vehicles,logs:this.logs};}});
 const ready=a=>{a.openMaintenanceReview(row);Object.assign(a.maintenanceReviewDraft,{reason:"completed-without-record",confirmed:true});return a;};
 const blocked=ready(fixture());blocked.historyReconciliationRows=[{...row,plan:{id:"active"}}];assert.equal(await blocked.saveMaintenanceReview(),false);assert.equal(blocked.vehicles[0][H.reviewField],undefined);
 const snapshot=ready(fixture());snapshot.createSafetySnapshot=async()=>false;assert.equal(await snapshot.saveMaintenanceReview(),false);assert.equal(snapshot.vehicles[0][H.reviewField],undefined);
 const stale=ready(fixture());stale.createSafetySnapshot=async()=>{stale.historyReconciliationRows=[{...row,reviewEvidenceKey:"changed"}];return true;};assert.equal(await stale.saveMaintenanceReview(),false);assert.equal(stale.vehicles[0][H.reviewField],undefined);
 const failure=ready(fixture());failure.saveToStorage=async()=>false;const before=JSON.stringify(failure.vehicles);assert.equal(await failure.saveMaintenanceReview(),false);assert.equal(JSON.stringify(failure.vehicles),before);assert.deepEqual(failure.logs,[]);
 const ok=ready(fixture());assert.equal(await ok.saveMaintenanceReview(),true);assert.equal(ok.vehicles[0][H.reviewField].length,1);assert.deepEqual(ok.logs,[]);assert.equal(ok.maintenanceReviewDraft,null);
});
