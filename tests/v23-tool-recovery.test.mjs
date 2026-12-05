import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const planner=createRequire(import.meta.url)("../public/repair-planner.js");
const doc={id:"factory-1-1",route:"#/v/1/0/1",sourceLabel:"Factory manual #1"};
const base={vehicleId:"scion-xb",scope:"Replace alternator",documents:[doc],unavailable:[],parts:[{name:"Generator"}],tasks:[{name:"Review removal"}],tools:[{name:"is",source:doc.sourceLabel},{name:"Torque wrench",source:doc.sourceLabel},{name:"Courtesy",source:doc.sourceLabel},{name:"09960-10010",source:doc.sourceLabel}]};
const fresh={...base,tools:[base.tools[1],base.tools[3],{name:"Battery terminal wrench",source:"Suggested from "+doc.sourceLabel}]};
test("source verified recovery retains correct confirmations, clears removed and new tool confirmations",()=>{
 const review=planner.reviewToolRecovery(base,fresh);
 assert.deepEqual(review.removed.map(x=>x.name),["is","Courtesy"]);
 const next=planner.applyToolRecovery(base,{"tool-0":true,"tool-1":true,"tool-2":true,"tool-3":false,scope:true,"part-0":true,sources:true},review);
 assert.deepEqual(next.plan.tools.map(x=>x.name),["Torque wrench","09960-10010","Battery terminal wrench"]);
 assert.deepEqual(next.checks,{"tool-0":true,"tool-1":false,scope:true,"part-0":true,sources:true});
 assert.equal(next.plan.parts,base.parts);assert.equal(next.plan.tasks,base.tasks);assert.equal(next.plan.documents,base.documents);
 assert.equal(base.tools.length,4);
 assert.equal(planner.reviewToolRecovery(next.plan,fresh).removed.length,0);
});
test("recovery rejects changed coverage, missing source or different vehicle",()=>{
 for(const change of [{vehicleId:"subaru-crosstrek"},{scope:"Replace starter"},{documents:[]},{unavailable:[{page:2}]}])assert.throws(()=>planner.reviewToolRecovery(base,{...fresh,...change}));
});
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const source=html.slice(html.indexOf(" toolRecoveryDraft:null"),html.indexOf(" existingGuidedDraft:null"));
const methods=new Function("window","confirm","return ({"+source+"})")({MotorNoteRepairPlanner:planner},()=>true);
const fixture=()=>{
 const project={id:"p",status:"In Progress",vehicleId:base.vehicleId,repairPlan:base,readinessChecks:{"tool-1":true},guidedExecution:{completed:{scope:"date"}},partRequirements:[{id:"part"}],expenses:[{id:"expense"}]};
 return {project,app:{...methods,selectedProject:project,getPersistableState:()=>({}),createSafetySnapshot:async()=>true,saveToStorage:async()=>true,toolRecoveryDraft:{id:"p",prior:JSON.stringify(base),review:planner.reviewToolRecovery(base,fresh)}}};
};
test("apply recovery requires snapshot and rolls back failed persistence",async()=>{
 const {project,app}=fixture(),checks=project.readinessChecks;
 app.createSafetySnapshot=async()=>false;assert.equal(await app.applyProjectToolRecovery(project),false);assert.equal(project.repairPlan,base);
 app.createSafetySnapshot=async()=>true;app.saveToStorage=async()=>false;assert.equal(await app.applyProjectToolRecovery(project),false);assert.equal(project.repairPlan,base);assert.equal(project.readinessChecks,checks);
 app.saveToStorage=async()=>true;assert.equal(await app.applyProjectToolRecovery(project),true);
 assert.deepEqual(project.partRequirements,[{id:"part"}]);assert.deepEqual(project.expenses,[{id:"expense"}]);assert.deepEqual(project.guidedExecution.completed,{scope:"date"});
 assert.equal(project.readinessChecks["tool-0"],true);
});
test("recovery cannot rewrite readiness after physical work or completed readiness",async()=>{
 const {project,app}=fixture();project.guidedExecution.completed.readiness="date";assert.equal(await app.applyProjectToolRecovery(project),false);assert.equal(project.repairPlan,base);
});
