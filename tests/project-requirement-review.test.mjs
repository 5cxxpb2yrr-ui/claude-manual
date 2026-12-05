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

test("unlinked reviewed requirements can explicitly browse compatible stock without adding duplicates",async()=>{
 const {app,project,req,stock}=fixture();req.status="Required";req.description="Rear brake shoe set";
 stock.description="Brake shoes fixture";app.inventory.push({...stock,id:"wrong-vehicle",vehicleCompatibility:"Subaru"});
 assert.equal(app.projectReviewEligible(project,req),true);
 assert.deepEqual(app.projectReviewStock(project,req),[]);
 app.openProjectRequirementReview(project,req);app.projectReviewDraft.showAll=true;
 assert.deepEqual(app.projectReviewStock(project,req,"",1,"each",true).map(p=>p.id),["i"]);
 assert.equal(await app.applyProjectRequirementReview(project,"f","link","i"),true);
 assert.equal(project.partRequirements.length,1);assert.equal(project.partRequirements[0].inventoryId,"i");assert.equal(stock.quantity,1);assert.equal(stock.reservedQuantity,0);
});
test("brake fluid and grease remain distinct candidate supplies; incompatible units and protected records stay blocked",()=>{
 const {app,project,req,stock}=fixture();req.description="Brake Fluid";stock.description="Grease";stock.vehicleCompatibility="Universal";
 assert.equal(app.projectReviewKind(req),"supply");assert.deepEqual(app.projectReviewStock(project,req),[]);
 stock.unit="oz";assert.deepEqual(app.projectReviewStock(project,req,"",1,"each",true),[]);
 assert.deepEqual(app.projectReviewStock(project,req,"",1,"oz",true).map(x=>x.id),["i"]);
 app.vendorOrders=[{lines:[{demandKey:"project:p:f"}]}];assert.match(app.projectReviewBlocker(project,req),/purchase record/);
});
test("Parts view has an explicit per-requirement stock action and picker is a separate accessible dialog",()=>{
 assert.match(html,/Review \/ link stock/);assert.match(html,/Browse all compatible stock/);assert.match(html,/data-project-stock-picker role="dialog"/);
 assert.match(html,/!modals.projectPartsPicker&&!\\?\$event.target.closest/);
});

test("maintenance schedule link alone does not block project requirement review or stock linking",async()=>{
 const {app,project,req,stock}=fixture();
 const plan={id:"m",projectId:project.id,vehicleId:project.vehicleId,status:"Planned",parts:[]};
 project.maintenancePlanId=plan.id;app.maintenancePlans=[plan];
 const before=JSON.stringify(plan);
 assert.equal(app.projectReviewEligible(project,req),true);
 app.openProjectRequirementReview(project,req);
 assert.equal(await app.applyProjectRequirementReview(project,req.id,"link",stock.id),true);
 assert.equal(project.partRequirements.length,1);assert.equal(project.partRequirements[0].inventoryId,stock.id);
 assert.equal(project.maintenancePlanId,plan.id);assert.equal(JSON.stringify(plan),before);
 assert.equal(stock.quantity,1);assert.equal(stock.reservedQuantity,0);
});
test("reverse-only maintenance link and historical used rows do not lock new project requirements",()=>{
 const {app,project,req}=fixture();
 app.maintenancePlans=[{id:"m",projectId:project.id,vehicleId:project.vehicleId,parts:[{status:"Used",used:true,reserved:false}]}];
 assert.equal(app.projectReviewEligible(project,req),true);
});
test("legacy maintenance stock, reservations, and conflicting links still block review",()=>{
 const {app,project,req}=fixture();
 project.maintenancePlanId="m";
 const plan={id:"m",projectId:project.id,vehicleId:project.vehicleId,parts:[{inventoryId:"i",quantity:1}]};app.maintenancePlans=[plan];
 assert.match(app.projectReviewBlocker(project,req),/Separate maintenance stock/);
 plan.parts=[{used:true,status:"Used",reserved:true}];assert.equal(app.projectReviewEligible(project,req),false);
 plan.parts=[];plan.vehicleId="wrong";assert.match(app.projectReviewBlocker(project,req),/conflicts/);
 plan.vehicleId=project.vehicleId;plan.projectId="other";assert.equal(app.projectReviewEligible(project,req),false);
});

test("closing review keeps a safe form model and clears only the active requirement identity",()=>{
 const {app,project,req}=fixture();
 app.openProjectRequirementReview(project,req);
 assert.equal(app.projectReviewCandidates(project,req).length,1);
 app.closeProjectRequirementReview();
 assert.deepEqual(app.projectReviewCandidates(project,req),[]);
 assert.equal(app.projectReviewDraft.id,null);
 assert.equal(app.projectReviewDraft.projectId,null);
 for(const field of ["description","partNumber","quantity","unit","search","showAll"])assert.ok(Object.hasOwn(app.projectReviewDraft,field));
 app.openProjectRequirementReview(project,req);
 assert.equal(app.projectReviewCandidates(project,req).length,1);
});
test("review cleanup preserves safe Alpine model after a successful save",async()=>{
 const {app,project,req,stock}=fixture();
 app.openProjectRequirementReview(project,req);
 assert.equal(await app.applyProjectRequirementReview(project,req.id,"link",stock.id),true);
 assert.equal(app.projectReviewDraft.id,null);assert.deepEqual(app.projectReviewCandidates(project,project.partRequirements[0]),[]);
 assert.doesNotMatch(html,/projectReviewDraft\s*=\s*null/);
});
