import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const planner=require("../public/repair-planner.js");
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("                    projectLinkedPlans(project)"),end=html.indexOf("inventoryCompatibilityOptions()",start);
const make=new Function("confirm","alert","return ({"+html.slice(start,end)+"})");
function fixture(save=true){
 const errors=[],project={id:"p",status:"Planned",title:"Spark Plug Replacement",maintenancePlanId:"m",partRequirements:[],tasks:[]};
 return Object.assign(make(()=>true,message=>errors.push(message)),{errors,projects:[project],maintenancePlans:[{id:"m",status:"Planned",projectId:"p",parts:[],tasks:[]}],inventory:[],logs:[],archivedMaintenance:[],modals:{},closeProjectDetail(){this.modals.projectDetail=false;},getPersistableState:()=>({}),createSafetySnapshot:async()=>true,saveToStorage:async()=>save,projectRemainingPart:r=>r.quantity-(r.consumedQuantity||0)});
}
test("direct spark plug leaves resolve ordinary replacement descriptions and exclude malformed specification folders",()=>{
 const tree={c:[{n:"Maintenance",c:[{n:"Spark Plug",p:1}]},{n:"Ignition System",c:[{n:"Spark Plug",p:2}]},{n:"Additional Pages",c:[{n:"Spark Plug: Specifications",c:[{n:"Knock Sensor: Service and Repair",p:3}]}]}]};
 for(const scope of ["Spark Plug","Spark Plug Replacement","Replace spark plugs"]){
  const [section]=planner.resolveSections(tree,scope);
  assert.equal(section.component,"Spark Plug");assert.deepEqual(section.pages.map(p=>p.page),[2,1]);
 }
 assert.deepEqual(planner.resolveSections(tree,"Unrelated spark plug nonsense"),[]);
});
test("untouched schedule-linked project can be deleted without deleting maintenance or stock",async()=>{
 const app=fixture();assert.equal(await app.deleteProjectRecord("p"),true);assert.equal(app.projects.length,0);assert.equal(app.maintenancePlans[0].status,"Cancelled");assert.equal(app.maintenancePlans[0].projectId,null);
});
test("cancellation releases only remaining reserved stock, preserves usage and retains project",async()=>{
 const app=fixture();app.projects[0].partRequirements=[{reserved:true,inventoryId:"i",quantity:3,consumedQuantity:1}];app.inventory=[{id:"i",quantity:4,reservedQuantity:3}];
 assert.equal(await app.cancelProjectRecord("p"),true);assert.equal(app.inventory[0].quantity,4);assert.equal(app.inventory[0].reservedQuantity,1);assert.equal(app.projects[0].status,"Cancelled");assert.equal(app.projects[0].partRequirements[0].consumedQuantity,1);assert.equal(app.maintenancePlans[0].status,"Cancelled");assert.ok(app.projectDeleteBlocker(app.projects[0]));
});
test("failed cancellation or deletion leaves records unchanged",async()=>{
 const app=fixture(false);assert.equal(await app.cancelProjectRecord("p"),false);assert.equal(app.projects[0].status,"Planned");assert.equal(app.maintenancePlans[0].status,"Planned");assert.equal(await app.deleteProjectRecord("p"),false);assert.equal(app.projects.length,1);assert.equal(app.maintenancePlans[0].projectId,"p");
});
test("scheduled project opens work and prepares a review draft without automatically attaching",()=>{
 const body=html.slice(html.indexOf("openProjectDetail(proj) {"),html.indexOf("async linkProjectToMaintenance(project)"));
 assert.match(body,/proj.category==="Scheduled Maintenance"/);assert.match(body,/this.projectDetailView="work"/);assert.match(body,/void this.prepareExistingGuided\(proj\)/);assert.doesNotMatch(body,/attachExistingGuided\(proj\)/);
});

test("real Subaru navigation resolves spark-plug side-specific removal and installation rather than generic inspection tables",()=>{
 const tree=JSON.parse(readFileSync(new URL("../public/data/subaru-repair.json",import.meta.url),"utf8"));
 for(const scope of ["Replace spark plugs","Spark Plug Replacement"]){
  const [section]=planner.resolveSections(tree,scope);
  assert.equal(section.component,"Spark Plug");
  assert.deepEqual(section.pages.map(p=>p.page),[8368,8369,8370,8371]);
  assert.ok(section.pages.every(p=>p.nestedSide));
 }
});

test("saving scheduled maintenance creates linked plan and project in one write, never reserving stock",async()=>{
 const start=html.indexOf("async saveMaintenancePlan()"),end=html.indexOf("maintenanceLinkedProject(plan)",start);
 const makeSave=new Function("alert","return ({"+html.slice(start,end)+"})");
 const messages=[],app=Object.assign(makeSave(m=>messages.push(m)),{maintenancePlanForm:{vehicleId:"v",scheduleId:"spark",title:"Spark Plug Replacement",parts:[{inventoryId:"p",quantity:4,reserved:false}]},vehicles:[{id:"v"}],maintenancePlans:[],projects:[],inventory:[{id:"p",quantity:4,reservedQuantity:0}],modals:{maintenancePlan:true},writes:0,saveToStorage:async function(){this.writes++;return true;},openProjectDetail(){}});
 assert.equal(await app.saveMaintenancePlan(),true);
 assert.equal(app.writes,1);assert.equal(app.projects.length,1);assert.equal(app.maintenancePlans[0].projectId,app.projects[0].id);
 assert.equal(app.projects[0].partRequirements[0].quantity,4);assert.equal(app.maintenancePlans[0].parts.length,0);
 assert.equal(app.inventory[0].reservedQuantity,0);assert.equal(await app.saveMaintenancePlan(),false);assert.equal(app.writes,1);
 app.maintenancePlanForm.scheduleId="another";app.saveToStorage=async()=>false;
 assert.equal(await app.saveMaintenancePlan(),false);assert.equal(app.maintenancePlans.length,1);assert.equal(app.projects.length,1);
});
