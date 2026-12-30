import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const garage=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const slice=(a,b)=>garage.slice(garage.indexOf(a),garage.indexOf(b,garage.indexOf(a)));
const methods=new Function("alert","return ({"+slice("legacyMaintenanceHeld(id,","async addProjectAttachments(project,event)") + slice("maintenanceLinkedProject(plan){","async toggleMaintenanceTask(plan, index)") + slice("projectGuidedTaskPhases(project,task) {","projectCompletion(project) {") + slice("projectReadyToComplete(project) {","async saveProjectWorkspace(project)")+"})")(()=>{});
const fixture=()=>{
 const p={id:"p",vehicleId:"v",title:"Repair",status:"In Progress",tasks:[{done:true}],partRequirements:[]},m={id:"m",vehicleId:"v",title:"Service",status:"Planned",parts:[{inventoryId:"s",quantity:2}],tasks:[]},v={id:"v",name:"Scion",odometer:100};
 return {...methods,closeProjectDetail(){this.modals.projectDetail=false;},projects:[p],maintenancePlans:[m],inventory:[{id:"s",description:"Filter",quantity:5,reservedQuantity:2}],vehicles:[v],logs:[],modals:{projectCompletion:true,completeMaintenance:true},selectedMaintenancePlan:m,projectCompletionForm:{verified:true,date:"2026-11-26",mileage:101},completeMaintenanceForm:{verified:true,date:"2026-11-26",mileage:101,partsCost:0,labor:0,other:0},toolToday:()=>"2026-11-26",toolDateValid:()=>true,guidedOpenFindings:()=>[],projectActualCost:()=>25,saveToStorage:async()=>true};
};
test("project completion failure rolls back log, vehicle and project; retry records exactly once",async()=>{
 const m=fixture(),p=m.projects[0];m.saveToStorage=async()=>false;
 assert.equal(await m.completeProjectAndRecordService(p),false);assert.equal(p.status,"In Progress");assert.equal(m.logs.length,0);assert.equal(m.vehicles[0].odometer,100);assert.equal(m.modals.projectCompletion,true);
 m.saveToStorage=async()=>true;assert.equal(await m.completeProjectAndRecordService(p),true);assert.equal(await m.completeProjectAndRecordService(p),false);assert.equal(m.logs.length,1);assert.equal(m.logs[0].cost,25);
});
test("maintenance reserves aggregate quantities and respects project plus other legacy reservations",async()=>{
 const m=fixture(),p=m.selectedMaintenancePlan;m.maintenancePlans.push({id:"other",status:"Planned",parts:[{inventoryId:"s",quantity:2,reserved:true}]});
 assert.equal(await m.reserveMaintenanceParts(p),false);assert.equal(p.parts[0].reserved,undefined);
 m.maintenancePlans.pop();p.parts.push({inventoryId:"s",quantity:2});assert.equal(await m.reserveMaintenanceParts(p),false);
 p.parts.pop();assert.equal(await m.reserveMaintenanceParts(p),true);assert.equal(m.legacyMaintenanceHeld("s"),2);
});
test("maintenance completion rollback and retry preserve stock reserved for other projects",async()=>{
 const m=fixture(),p=m.selectedMaintenancePlan;assert.equal(await m.reserveMaintenanceParts(p),true);m.saveToStorage=async()=>false;
 assert.equal(await m.completeMaintenancePlan(),false);assert.equal(m.inventory[0].quantity,5);assert.equal(m.logs.length,0);assert.equal(p.parts[0].reserved,true);assert.equal(m.vehicles[0].odometer,100);
 m.saveToStorage=async()=>true;assert.equal(await m.completeMaintenancePlan(),true);assert.equal(m.inventory[0].quantity,3);assert.equal(m.inventory[0].reservedQuantity,2);assert.equal(m.logs.length,1);assert.equal(p.parts[0].reserved,false);assert.equal(p.parts[0].used,true);assert.equal(await m.completeMaintenancePlan(),false);
});
test("linked maintenance cannot bypass project completion and started guided work must finish",async()=>{
 const m=fixture(),p=m.projects[0];m.selectedMaintenancePlan.projectId=p.id;assert.equal(await m.completeMaintenancePlan(),false);
 p.guidedExecution={completed:{scope:"date"},status:"in-progress"};assert.equal(m.projectReadyToComplete(p),false);p.guidedExecution.status="completed";assert.equal(m.projectReadyToComplete(p),true);
});

test("generated task completion uses guided evidence while independent tasks retain manual state",()=>{
 const m=fixture(),p=m.projects[0];p.repairPlan={tasks:[{name:"Confirm scope",source:"Preparation"}]};
 const t={id:"p-plan-task-0",name:"Confirm scope",source:"Preparation",done:true};p.tasks=[t];
 m.projectGuidedPhases=()=>[{id:"scope"}];let complete=false;m.projectGuidedPhaseDone=()=>complete;
 assert.equal(m.projectReadyToComplete(p),false);complete=true;t.done=false;assert.equal(m.projectReadyToComplete(p),true);
 t.name="Custom scope";assert.equal(m.projectReadyToComplete(p),false);t.done=true;assert.equal(m.projectReadyToComplete(p),true);
});

test("finish review prioritizes outstanding parts without hiding unresolved optional materials",()=>{
 const {guidedCompletionPartNeedsAttention}=new Function("return ({"+slice("guidedCompletionPartNeedsAttention(row){"," guidedCompletionCategories(project){")+"})")();
 assert.equal(guidedCompletionPartNeedsAttention({remaining:0}),false);
 assert.equal(guidedCompletionPartNeedsAttention({remaining:2,unused:true}),false);
 assert.equal(guidedCompletionPartNeedsAttention({remaining:0,req:{reserved:true}}),true);
 assert.equal(guidedCompletionPartNeedsAttention({remaining:2}),true);
 assert.equal(guidedCompletionPartNeedsAttention({remaining:null}),true);
 assert.equal(guidedCompletionPartNeedsAttention({remaining:0,blocking:true}),true);
});
test("completion summary distinguishes final inspection, real blockers and service readiness",()=>{
 const {guidedCompletionHeadline}=new Function("return ({"+slice("guidedCompletionPartNeedsAttention(row){"," guidedCompletionCategories(project){")+"})")();
 const p={},app={projectGuidedPhases:()=>[{id:"verify",title:"Final inspection"}],projectGuidedPhaseDone:()=>false,projectReadyToComplete:()=>false,guidedCompletionReasons:()=>["Finish stage: Final inspection"],guidedCompletionHeadline};
 assert.equal(app.guidedCompletionHeadline(p),"Ready for final inspection.");
 app.guidedCompletionReasons=()=>["Finish stage: Final inspection","Stop the work timer."];
 assert.equal(app.guidedCompletionHeadline(p),"1 remaining requirement before recording service.");
 app.projectReadyToComplete=()=>true;assert.equal(app.guidedCompletionHeadline(p),"Ready to record service.");
});
test("finish review places actionable requirements first and retains one sticky service action",()=>{
 const review=slice("data-guided-completion-review","data-preparation-packet");
 assert.ok(review.indexOf("data-guided-completion-action-list")<review.indexOf("data-guided-completion-categories"));
 assert.match(review,/Show reconciled materials/);
 assert.doesNotMatch(review,/@click="guidedFinishService\(selectedProject\)"/);
 assert.match(garage,/x-text="guidedPrimaryLabel\(selectedProject,guidedActivePhase\(selectedProject\)\)"/);
});

test("service review prefills confirmed repair mileage without mutating vehicle",()=>{
 const app=fixture(),p=app.projects[0];p.guidedExecution={status:"completed",preflight:{vehicleId:"v",mileage:123,confirmedAt:"2026-12-18T12:00:00Z"}};
 app.projectReadyToComplete=()=>true;
 app.openProjectCompletion(p);
 assert.equal(app.projectCompletionForm.mileage,123);
 assert.equal(app.vehicles[0].odometer,100);
 p.guidedExecution.preflight.vehicleId="other";app.openProjectCompletion(p);
 assert.equal(app.projectCompletionForm.mileage,100);
});
