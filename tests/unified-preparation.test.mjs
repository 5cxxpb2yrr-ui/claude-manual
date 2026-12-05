import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const garage=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const code=garage.slice(garage.indexOf("inventoryMatchKey(value) {"),garage.indexOf("guidedRepairProgress(entry) {"));
const mock=()=>({...new Function("return ({"+code+"})")(),vehicles:[{id:"v",name:"Scion"}],inventory:[{id:"s",description:"Filter",partNumber:"F1",quantity:2,reservedQuantity:1,unit:"each",vehicleCompatibility:"Scion",storageLocation:"A/03"}],toolInventory:[],vendorOrders:[],saveToStorage:async()=>true});
const project=()=>({id:"p",vehicleId:"v",repairPlan:{parts:[{name:"Filter",quantity:1,relationship:"required"}],tools:[],unavailable:[]},partRequirements:[{id:"p-plan-part-0",description:"Filter",partNumber:"F1",unit:"each",quantity:1,inventoryId:"s",reserved:true},{id:"manual",description:"Filter",partNumber:"F1",unit:"each",quantity:2}]});
test("generated and manual requirements share stock pool with reserved stock allocated first",()=>{
 const m=mock(),p=project(),before=JSON.stringify({inventory:m.inventory,p}),r=m.projectReadiness(p),one=r.items.find(x=>x.id==="part-0"),two=r.items.find(x=>x.id==="requirement-manual");
 assert.equal(one.allocated,1);assert.equal(one.inventoryMatch,true);assert.equal(two.allocated,1);assert.equal(two.inventoryMatch,false);assert.match(one.detail,/A\/03/);assert.equal(JSON.stringify({inventory:m.inventory,p}),before);
});
test("linked orders show outstanding quantities and delivery without becoming on hand",()=>{
 const m=mock(),p=project();m.vendorOrders=[{vendor:"Shop",status:"Partially received",expectedDate:"2026-12-02",lines:[{demandKey:"project:p:manual",quantity:3,receivedQuantity:1},{demandKey:"project:other:manual",quantity:9,receivedQuantity:0}]}];
 const r=m.projectReadiness(p),row=r.items.find(x=>x.id==="requirement-manual");
 assert.equal(row.incoming,2);assert.equal(row.allocated,1);assert.equal(row.inventoryMatch,false);assert.equal(r.awaiting,1);assert.match(row.detail,/2026-12-02/);
});
test("unknown quantity and incompatible stock are not counted as covered",()=>{
 const m=mock(),p=project();p.partRequirements[1].quantity=null;m.inventory[0].vehicleCompatibility="Not verified";
 const r=m.projectReadiness(p);assert.equal(r.items.find(x=>x.id==="part-0").allocated,0);assert.equal(r.items.find(x=>x.id==="requirement-manual").remaining,null);assert.equal(r.matched,0);
});
test("required inventory cannot be confirmed until physically covered by its own reservation",async()=>{
 const m=mock(),p=project();const req=p.partRequirements[0];req.reserved=false;m.inventory[0].reservedQuantity=0;
 let row=m.projectReadiness(p).items.find(i=>i.id==="part-0");
 assert.equal(row.inventoryMatch,true);assert.equal(row.blocked,true);assert.match(row.preparationBlocker,/reserve stock/);
 await m.setProjectReadiness(p,row.id,true);assert.equal(p.readinessChecks?.[row.id],undefined);
 req.reserved=true;m.inventory[0].reservedQuantity=0;
 assert.equal(m.projectReadiness(p).items.find(i=>i.id==="part-0").blocked,true);
 m.inventory[0].reservedQuantity=1;
 row=m.projectReadiness(p).items.find(i=>i.id==="part-0");assert.equal(row.blocked,false);assert.equal(row.reservationReady,true);
 await m.setProjectReadiness(p,row.id,true);assert.equal(p.readinessChecks[row.id],true);
 m.inventory[0].reservedQuantity=0;assert.equal(m.projectReadiness(p).items.find(i=>i.id==="part-0").done,false);
 p.guidedExecution={completed:{readiness:"2026-12-05"}};assert.equal(m.projectReadiness(p).items.find(i=>i.id==="part-0").blocked,false);
});
test("explicit required shortages block preparation while unconfirmed candidates remain reviewable",()=>{
 const m=mock(),p=project();p.partRequirements[1].status="Required";
 assert.equal(m.projectReadiness(p).items.find(i=>i.id==="requirement-manual").blocked,true);
 p.partRequirements[1].status="Needs review";p.partRequirements[1].relationship="candidate";
 assert.equal(m.projectReadiness(p).items.find(i=>i.id==="requirement-manual").blocked,false);
 p.partRequirements[1].status="Required";p.partRequirements[1].quantity=null;
 assert.match(m.projectReadiness(p).items.find(i=>i.id==="requirement-manual").preparationBlocker,/required quantity/);
});
test("readiness still requires explicit confirmation and source review",async()=>{
 const m=mock(),p=project();assert.equal(m.projectReadiness(p).ready,false);
 for(const item of m.projectReadiness(p).items)await m.setProjectReadiness(p,item.id,true);
 assert.equal(m.projectReadiness(p).ready,true);
 p.repairPlan.unavailable=[{page:1}];assert.equal(m.projectReadiness(p).ready,false);
});

test("preparation follows reviewed requirements and excludes dismissed factory candidates",()=>{
 const m=mock(),p=project();p.partRequirements[0].status="Cancelled";p.partRequirements[0].quantity=0;p.partRequirements[0].reserved=false;
 p.partRequirements[1].displayDescription="Reviewed filter";
 const rows=m.projectReadiness(p).items;
 assert.equal(rows.some(r=>r.id==="part-0"),false);
 assert.equal(rows.find(r=>r.id==="requirement-manual").requirementId,"manual");
});
test("stock coverage excludes converted sets and incompatible units even when factory quantity lacks a unit",()=>{
 const m=mock(),p=project();delete p.partRequirements[0].unit;delete p.partRequirements[1].unit;
 m.inventory[0].unit="box";assert.equal(m.projectReadiness(p).matched,0);
 m.inventory[0].unit="each";m.inventory[0].componentConversion={};assert.equal(m.projectReadiness(p).matched,0);
});
test("preparation review opens the exact existing requirement without making new records",()=>{
 const m=mock(),p=project();let opened;
 Object.assign(m,{selectedProject:p,modals:{projectGuided:true},guidedActivePhase:()=>({id:"readiness"}),projectReviewEligible:()=>true,openProjectRequirementReview:(project,req)=>opened=[project.id,req.id]});
 m.guidedReviewPurchases("manual");assert.deepEqual(opened,["p","manual"]);assert.equal(m.projectDetailView,"parts");assert.equal(m.modals.projectGuided,false);assert.equal(p.partRequirements.length,2);assert.deepEqual(m.guidedPartsReturnContext,{projectId:"p",phaseId:"readiness"});
 opened=null;m.guidedReviewPurchases("missing");assert.equal(opened,null);
});

test("preparation return restores the original guided phase without changing requirement records",()=>{
 const m=mock(),p=project(),before=JSON.stringify(p);let reopened,phase;
 Object.assign(m,{selectedProject:p,guidedPartsReturnContext:{projectId:"p",phaseId:"readiness"},openProjectGuided:project=>{reopened=project.id;},projectGuidedPhases:()=>[{id:"scope"},{id:"readiness"}],projectGuidedCanOpen:()=>true,goGuidedPhase:i=>{phase=i;}});
 assert.equal(m.returnToGuidedPartsContext(),true);assert.equal(reopened,"p");assert.equal(phase,1);assert.equal(m.guidedPartsReturnContext,null);assert.equal(JSON.stringify(p),before);
});

const gateStart=garage.indexOf("projectReadyToComplete(project) {"),gateEnd=garage.indexOf("openProjectCompletion(project) {",gateStart);
const {projectReadyToComplete}=new Function("return ({"+garage.slice(gateStart,gateEnd)+"})")();
test("canonical completion distinguishes reservations, required remainders and legacy records",()=>{
 const m=mock(),p=project();Object.assign(m,{projectReadyToComplete,guidedOpenFindings:()=>[],projectTaskEffectiveDone:()=>true});
 p.guidedExecution={status:"completed",inventoryPreparationVerified:true,completed:{readiness:"2026-12-05"}};
 p.partRequirements[0].reserved=false;
 assert.equal(m.guidedPartCompletionRows(p).find(r=>r.id==="part-0").blocking,true);
 assert.equal(m.projectReadyToComplete(p),false);
 p.partRequirements[0].unusedDisposition={reason:"Original part inspected and retained",quantity:1};
 assert.equal(m.guidedPartCompletionRows(p).find(r=>r.id==="part-0").unused,true);
 assert.equal(m.projectReadyToComplete(p),true);
 p.partRequirements[0].unusedDisposition.quantity=0;
 assert.equal(m.projectReadyToComplete(p),false);
 delete p.guidedExecution.inventoryPreparationVerified;
 assert.equal(m.projectReadyToComplete(p),true,"Do not retroactively apply new preparation policy");
 p.partRequirements[0].reserved=true;assert.equal(m.projectReadyToComplete(p),false,"Legacy reservations still block completion");
});
