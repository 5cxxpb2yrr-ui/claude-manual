import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const scope=html.slice(html.indexOf("getProjectsByStatus(status) {"),html.indexOf("openProjectDetail(proj) {"));
const deletion=html.slice(html.indexOf("projectDeletionGuidedReview(project){"),html.indexOf("inventoryCompatibilityOptions() {"));
const linkedPlans=html.slice(html.indexOf("projectLinkedPlans(project){"),html.indexOf("async cancelProjectRecord(id){"));
function fixture(confirmResult=true){
 const alerts=[];
 const mock=new Function("confirm","alert","return ({"+scope+linkedPlans+deletion+"})")(()=>confirmResult,m=>alerts.push(m));
 Object.assign(mock,{projects:[{id:1,title:"Dummy",vehicleId:"s",status:"Planned"},{id:2,title:"Other",vehicleId:"x",status:"Planned"}],maintenancePlans:[],activeVehicle:{id:"s"},projectVehicleScope:"selected",modals:{projectDetail:true},closeProjectDetail(){this.modals.projectDetail=false;},getPersistableState:()=>({}),createSafetySnapshot:async()=>true,saveToStorage:async()=>true});
 return {mock,alerts};
}
test("project board and counts respect selected vehicle with explicit all vehicles override",()=>{
 const {mock}=fixture();assert.deepEqual(mock.getProjectsByStatus("Planned").map(p=>p.id),[1]);
 mock.activeVehicle={id:"x"};assert.deepEqual(mock.getProjectsByStatus("Planned").map(p=>p.id),[2]);
 mock.projectVehicleScope="all";assert.equal(mock.getProjectsByStatus("Planned").length,2);
 assert.ok(html.includes('aria-label="Project vehicle filter"'));
});
test("confirmed dummy deletion snapshots first and saves without touching other projects",async()=>{
 const {mock}=fixture();const calls=[];mock.createSafetySnapshot=async()=>{calls.push("backup");return true;};mock.saveToStorage=async()=>{calls.push("save");return true;};
 assert.equal(await mock.deleteProjectRecord("1"),true);assert.deepEqual(calls,["backup","save"]);assert.deepEqual(mock.projects.map(p=>p.id),[2]);assert.equal(mock.modals.projectDetail,false);
});
test("cancellation, failed persistence and linked evidence preserve projects",async()=>{
 const canceled=fixture(false).mock;assert.equal(await canceled.deleteProjectRecord(1),false);assert.equal(canceled.projects.length,2);
 const {mock}=fixture();mock.saveToStorage=async()=>false;assert.equal(await mock.deleteProjectRecord(1),false);assert.equal(mock.projects.length,2);assert.equal(mock.modals.projectDetail,true);
 mock.projects[0].partRequirements=[{reserved:true}];assert.equal(await mock.deleteProjectRecord(1),false);
 mock.projects[0].partRequirements=[];mock.logs=[{projectId:1}];assert.equal(await mock.deleteProjectRecord(1),false);
 assert.equal(mock.projects.length,2);
});

test("deletion cancels only untouched linked maintenance and blocks recorded maintenance activity",async()=>{
 const {mock}=fixture();mock.maintenancePlans=[{id:"linked",projectId:1,status:"Planned"},{id:"other",projectId:2,status:"Planned"}];
 mock.maintenancePlans[0].tasks=[{done:true}];assert.equal(await mock.deleteProjectRecord(1),false);assert.equal(mock.projects.length,2);
 mock.maintenancePlans[0].tasks=[];mock.saveToStorage=async()=>false;assert.equal(await mock.deleteProjectRecord(1),false);assert.equal(mock.maintenancePlans[0].projectId,1);
 mock.saveToStorage=async()=>true;assert.equal(await mock.deleteProjectRecord(1),true);assert.equal(mock.maintenancePlans[0].status,"Cancelled");assert.equal(mock.maintenancePlans[0].projectId,null);assert.equal(mock.maintenancePlans[1].status,"Planned");assert.equal(mock.maintenancePlans[1].projectId,2);
});
