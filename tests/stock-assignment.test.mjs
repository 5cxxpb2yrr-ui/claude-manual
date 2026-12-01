import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {inventoryIntelligence}=require("../public/inventory-demand.js");
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("stockAssignmentDraft:null"),end=html.indexOf(" get inventoryIntelligence(){",start);
const make=new Function("confirm","return ({"+html.slice(start,end)+"})");
function fixture(save=true){
 const app=make(()=>true),part={id:"f",description:"FRAM oil filter",partNumber:"A1",vehicleCompatibility:"Scion",unit:"each",quantity:1,unitCost:11.63};
 Object.assign(app,{inventory:[part],vehicles:[{id:"s",name:"Scion"},{id:"u",name:"Subaru"}],projects:[],maintenancePlans:[],projectReceiptAvailable:p=>p.quantity-(p.reservedQuantity||0),projectExistingStockCandidates:()=>[],projectRemainingPart:r=>r.quantity,predictiveForVehicle:v=>[{id:v.id==="s"?"oil":"subaru_oil",serviceName:"Oil change"}],saveToStorage:async()=>save});
 return {app,part};
}
test("oil filter creates compatible maintenance project and linked plan without stock movement",async()=>{
 const {app,part}=fixture(),choices=app.stockAssignmentOptions(part.id);
 assert.deepEqual(choices.map(x=>x.key),["schedule:s:oil"]);
 app.openStockAssignment(part.id);app.stockAssignmentDraft.target=choices[0].key;
 assert.equal(await app.commitStockAssignment(),true);
 const project=app.projects[0],plan=app.maintenancePlans[0];
 assert.equal(project.vehicleId,"s");assert.equal(project.maintenancePlanId,plan.id);assert.equal(plan.projectId,project.id);
 assert.equal(project.partRequirements[0].inventoryId,part.id);assert.equal(project.partRequirements[0].unitCost,11.63);
 assert.equal(project.partRequirements[0].reserved,false);assert.equal(part.quantity,1);assert.equal(app.stockAssignmentOptions(part.id).length,0);
});
test("active explicit assignment is not reported as unassigned even outside forecast",()=>{
 const {part}=fixture();
 const input={inventory:[part],forecast:{rows:[],reviews:[]},storage:{groups:[{items:[{id:"f",available:1}]}],issues:[]},integrity:{issues:[],ledgerIssues:[]}};
 assert.equal(inventoryIntelligence(input).unassignedValue,11.63);
 assert.equal(inventoryIntelligence({...input,maintenancePlans:[{status:"Planned",parts:[{inventoryId:"f",quantity:1}]}]}).unassignedValue,0);
});
test("unverified fitment, converted parents, unavailable stock and invalid quantities cannot be assigned",async()=>{
 const {app,part}=fixture();
 part.vehicleCompatibility="Not verified";assert.equal(app.stockAssignmentOptions(part.id).length,0);
 part.vehicleCompatibility="Scion";part.componentConversion={};assert.equal(app.stockAssignmentOptions(part.id).length,0);delete part.componentConversion;
 part.reservedQuantity=1;assert.equal(app.stockAssignmentOptions(part.id).length,0);part.reservedQuantity=0;
 app.openStockAssignment(part.id);app.stockAssignmentDraft.target="schedule:s:oil";app.stockAssignmentDraft.quantity=2;
 assert.equal(await app.commitStockAssignment(),false);assert.equal(app.projects.length,0);
});
test("existing matching requirement is linked instead of duplicated; failed save rolls back",async()=>{
 const {app,part}=fixture(false),req={id:"r",description:"Oil filter",quantity:1,status:"Required"},project={id:"p",vehicleId:"s",title:"Oil change",status:"Planned",maintenanceScheduleId:"oil",partRequirements:[req]};
 app.projects=[project];app.projectExistingStockCandidates=()=>[{id:"f"}];
 assert.deepEqual(app.stockAssignmentOptions(part.id).map(x=>x.key),["requirement:p:r"]);
 app.openStockAssignment(part.id);app.stockAssignmentDraft.target="requirement:p:r";
 assert.equal(await app.commitStockAssignment(),false);assert.equal(project.partRequirements[0],req);
 app.saveToStorage=async()=>true;assert.equal(await app.commitStockAssignment(),true);assert.equal(project.partRequirements.length,1);assert.equal(project.partRequirements[0].inventoryId,"f");
});
test("new project and plan are rolled back together on failed save",async()=>{
 const {app,part}=fixture(false);
 app.openStockAssignment(part.id);app.stockAssignmentDraft.target="schedule:s:oil";
 assert.equal(await app.commitStockAssignment(),false);assert.equal(app.projects.length,0);assert.equal(app.maintenancePlans.length,0);assert.equal(part.quantity,1);
});

test("generic oil filter requirement accepts verified compatible stock but not conflicting purchase or part number",()=>{
 const {app,part}=fixture(),req={id:"r",description:"Engine oil filter",quantity:1,unit:"each",status:"Needs review"},project={id:"p",vehicleId:"s",title:"Oil service",status:"Planned",maintenanceScheduleId:"oil",partRequirements:[req]};
 app.projects=[project];
 assert.deepEqual(app.stockAssignmentOptions(part.id).map(x=>x.key),["requirement:p:r"]);
 req.partNumber="OTHER";assert.equal(app.stockAssignmentOptions(part.id).length,0);
 req.partNumber="";app.vendorOrders=[{lines:[{demandKey:"project:p:r"}]}];assert.equal(app.stockAssignmentOptions(part.id).length,0);
});
test("existing standalone maintenance plan becomes linked canonical project without dropping its existing parts",async()=>{
 const {app,part}=fixture(),plan={id:"m",vehicleId:"s",scheduleId:"oil",title:"Oil change",status:"Planned",parts:[{id:"old",inventoryId:"oil",description:"Engine oil",quantity:1,reserved:false}],tasks:[{name:"Perform service",done:false}]};
 app.maintenancePlans=[plan];
 assert.deepEqual(app.stockAssignmentOptions(part.id).map(x=>x.key),["plan:m"]);
 app.openStockAssignment(part.id);app.stockAssignmentDraft.target="plan:m";
 assert.equal(await app.commitStockAssignment(),true);
 assert.equal(app.maintenancePlans.length,1);assert.equal(plan.projectId,app.projects[0].id);
 assert.deepEqual(app.projects[0].partRequirements.map(r=>r.inventoryId),["oil","f"]);assert.equal(part.quantity,1);
});
