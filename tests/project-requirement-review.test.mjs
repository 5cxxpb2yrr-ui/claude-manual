import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("projectRequirementIdentity(project,part){"),end=html.indexOf("projectReceiptCandidates(project,req){",start);
const methods=html.slice(start,end);
function fixture(approved=true){
 const req={id:"f",description:"Front Oxygen (A/F) Sensor",quantity:1,status:"Needs review"};
 const project={id:"p",vehicleId:"s",status:"Planned",partRequirements:[req]};
 const stock={id:"i",description:"Upstream oxygen sensor",quantity:1,reservedQuantity:0,vehicleCompatibility:"2006 Scion xB",unit:"each",unitCost:20};
 const app=new Function("confirm","alert","return ({"+methods+"})")(()=>approved,()=>{});
 Object.assign(app,{projects:[project],vehicles:[{id:"s",name:"2006 Scion xB"}],inventory:[stock],projectReceiptAvailable:p=>p.quantity-p.reservedQuantity,getPersistableState:()=>({}),createSafetySnapshot:async()=>true,saveToStorage:async()=>true});
 return {app,project,req,stock};
}
test("sensor review separates front from rear and preserves stock on link",async()=>{
 const {app,project,req,stock}=fixture();
 app.inventory.push({...stock,id:"rear",description:"Downstream oxygen sensor"});
 app.openProjectRequirementReview(project,req);
 assert.deepEqual(app.projectReviewStock(project,req).map(p=>p.id),["i"]);
 assert.equal(await app.applyProjectRequirementReview(project,"f","link","i"),true);
 assert.equal(project.partRequirements[0].inventoryId,"i");assert.equal(stock.quantity,1);assert.equal(stock.reservedQuantity,0);
 assert.equal(project.partRequirements[0].reviewOriginal.description,req.description);
});
test("review refuses protected records and rolls back failed save",async()=>{
 const {app,project,req}=fixture();
 app.vendorOrders=[{lines:[{demandKey:"project:p:f"}]}];assert.equal(app.projectReviewEligible(project,req),false);
 app.vendorOrders=[];app.openProjectRequirementReview(project,req);app.saveToStorage=async()=>false;
 assert.equal(await app.applyProjectRequirementReview(project,"f","dismiss"),false);assert.equal(project.partRequirements[0],req);
});
test("Scion alternator consolidation retains stock link and original records without summing quantities",async()=>{
 const {app,project,stock}=fixture();
 Object.assign(stock,{description:"Premier Gear alternator",partNumber:"PG1"});
 project.partRequirements=[{id:"g",description:"Generator",quantity:1,status:"Needs review"},{id:"a",description:"Alternator",quantity:1,status:"Needs review"},{id:"l",description:stock.description,inventoryId:stock.id,quantity:1,partNumber:"PG1",unitCost:136.01,status:"Required"}];
 assert.equal(app.projectRequirementMergePlan(project).keepId,"l");
 assert.equal(await app.mergeProjectRequirements(project),true);
 assert.equal(project.partRequirements.length,1);assert.equal(project.partRequirements[0].quantity,1);assert.equal(project.partRequirements[0].consolidatedRequirements.length,2);
 assert.equal(stock.quantity,1);
});
test("consolidation blocks different part numbers and purchase references",()=>{
 const {app,project}=fixture();
 project.partRequirements=[{id:"g",description:"Generator",quantity:1,status:"Needs review",partNumber:"A"},{id:"a",description:"Alternator",quantity:1,status:"Needs review",partNumber:"B"}];
 assert.equal(app.projectRequirementMergePlan(project),null);
 project.partRequirements[1].partNumber="A";app.vendorOrders=[{lines:[{demandKey:"project:p:g"}]}];assert.equal(app.projectRequirementMergePlan(project),null);
});
