import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const planner=require("../public/repair-planner.js");
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const workspace=readFileSync(new URL("../public/repair-workspace.js",import.meta.url),"utf8");
const from=html.indexOf("existingGuidedDraft:null,existingGuidedScope:"),to=html.indexOf("projectGuidedPhaseDone(project,id)",from);
const make=new Function("window","confirm","return ({"+html.slice(from,to)+"})");
const stepStart=html.indexOf("guidedDocumentSteps(doc){"),stepEnd=html.indexOf(" guidedElapsed(project",stepStart);
const makeSteps=new Function("confirm","window","return ({"+html.slice(stepStart,stepEnd)+"})");
function fixture(save=true){
 const app=make({MotorNoteRepairPlanner:planner},()=>true),plan={vehicleId:"scion-xb",title:"Generator",scope:"Alternator replacement",documents:[{id:"doc1",title:"Removal",role:"component",sourcePath:"/v/1/0/1269",route:"#/v/1/0/1269"}],parts:[{name:"Alternator",quantity:1}]};
 const project={id:"p",vehicleId:"scion-xb",title:"Alternator",status:"Planned",partRequirements:[{id:"r",description:"Alternator",inventoryId:"i",unitCost:136}],procedures:[{id:"old",route:"#/v/1/0/1269"}],tasks:[{id:"t",done:false}]};
 Object.assign(app,{selectedProject:project,existingGuidedDraft:{id:"p",plan},createSafetySnapshot:async()=>true,getPersistableState:()=>({}),saveToStorage:async()=>save});
 return {app,project,plan};
}
test("overview contains summary, Work owns launch, Manual owns page references",()=>{
 // Bound the workspace view by the next sibling view marker, not the first
 // closing section: the overview and other views may contain nested regions.
 const view=name=>{
  const marker='<section data-project-view="',start=html.indexOf(marker+name+'"');
  assert.ok(start>=0,"Missing project view: "+name);
  const next=html.indexOf(marker,start+marker.length);
  assert.ok(next>start,"Missing following project view: "+name);
  return html.slice(start,next);
 };
 assert.match(view("overview"),/Original observation/);
 assert.match(view("overview"),/Open original reminder/);
 assert.match(view("overview"),/Open Work/);
 assert.doesNotMatch(view("overview"),/guidedRepairLink|openProjectGuided\(selectedProject\)/);
 assert.match(view("work"),/openProjectGuided\(selectedProject\)/);
 assert.match(view("manual"),/open source \/ cart/);
});
test("legacy guided project URL returns to Garage Work rather than starting manual execution",()=>{
 const begin=workspace.indexOf("function launchGuidedRepair()"),end=workspace.indexOf('document.addEventListener("manual-viewer-ready"',begin);
 const launch=new Function("location","document",workspace.slice(begin,end)+";launchGuidedRepair();");
 let redirect="";
 const location={href:"https://example.com/manuals.html?guided=1&projectId=project-1796051157346#/v/1/0/1269",hash:"#/v/1/0/1269",replace:u=>redirect=u};
 launch(location,{getElementById:()=>({})});
 assert.equal(redirect,"/garage?projectId=project-1796051157346&view=work");
});
test("attaching plan preserves existing stock link, tasks and manual reference",async()=>{
 const {app,project}=fixture(),req=project.partRequirements[0],tasks=project.tasks;
 assert.equal(await app.attachExistingGuided(project),true);
 assert.equal(project.partRequirements.length,1);assert.equal(project.partRequirements[0],req);assert.equal(project.tasks,tasks);
 assert.equal(project.repairPlan.parts[0].requirementId,"r");assert.equal(project.procedures.length,1);
 assert.equal(app.projectGuidedPhases(project).length,4);assert.equal(app.projectCanPrepareGuided(project),false);
});
test("failed plan attachment restores original records and refuses closed projects",async()=>{
 const {app,project}=fixture(false),before=JSON.stringify(project);
 assert.equal(await app.attachExistingGuided(project),false);assert.equal(project.repairPlan,undefined);
 assert.deepEqual(JSON.parse(JSON.stringify(project)),JSON.parse(before));
 assert.equal(app.inventorySaving,false);project.status="Completed";assert.equal(app.projectCanPrepareGuided(project),false);
});
test("factory step confirmation saves canonical project evidence and rejects duplicate or wrong phase",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner}),doc={id:"d",sourceLabel:"Factory manual #1269",steps:[{number:1,title:"REMOVE COMPONENT"}]},project={id:"p"},phase={id:"manual-work",documents:[doc]};
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedPhysicalPhase:p=>p.id==="manual-work",guidedDocIndex:0,saveToStorage:async()=>true});
 const step=app.guidedDocumentSteps(doc)[0];
 assert.equal(await app.recordGuidedDocumentStep(doc,step),true);assert.equal(app.guidedDocumentDone(project,doc),1);
 assert.equal(await app.recordGuidedDocumentStep(doc,step),false);assert.equal(project.guidedExecution.status,"in-progress");
 phase.id="readiness";assert.equal(await app.recordGuidedDocumentStep(doc,step),false);
});

test("resume and advance choose the next incomplete primary reference, without recording other work",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner}),docs=[1,2,3,4].map(i=>({id:"d"+i,title:i===1?"Removal":i===2?"Installation":"Adjustment",sourceLabel:"Factory "+i,steps:i===3?[]:[{number:1,title:"Operation "+i}]}));
 const project={id:"p",vehicleId:"scion-xb",repairPlan:{vehicleId:"scion-xb",documents:docs}},phase={id:"manual-work",documents:docs};
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:p=>p.id==="manual-work",guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,resetFactoryReference:()=>{},saveToStorage:async()=>true});
 const first=app.guidedDocumentSteps(docs[0])[0];
 assert.equal(await app.recordGuidedDocumentStep(docs[0],first),true);assert.equal(app.guidedDocIndex,1);
 app.guidedDocIndex=0;app.guidedResumeDocument(project,phase);assert.equal(app.guidedDocIndex,1);
 const second=app.guidedDocumentSteps(docs[1])[0];
 app.saveToStorage=async()=>false;assert.equal(await app.recordGuidedDocumentStep(docs[1],second),false);assert.equal(app.guidedDocIndex,1);
 app.saveToStorage=async()=>true;assert.equal(await app.recordGuidedDocumentStep(docs[1],second),true);
 assert.equal(app.guidedDocIndex,2,"Stop at an unstructured document rather than assuming it is complete");
 assert.equal(Object.keys(project.guidedExecution.factoryStepChecks).length,2);assert.equal(project.guidedExecution.completed,undefined);
});

test("generated task records derive completion from guided phase records without changing task history",()=>{
 const begin=html.indexOf("projectGuidedTaskPhases(project,task) {"),end=html.indexOf("projectHealth(project)",begin);
 const app=new Function("return ({"+html.slice(begin,end)+"})")();
 const doc={id:"d",route:"#/v/1/0/1270",sourceLabel:"Factory manual #1270",title:"Generator: Removal",role:"component"};
 const templates=[{name:"Confirm diagnosis, repair scope and part fitment",source:"Preparation"},{name:"Review factory precautions and prepare tools",source:"Preparation"},{name:"Review / perform: Generator: Removal",source:doc.sourceLabel,route:doc.route},{name:"Verify completed work and record results",source:"Verification"}];
 const project={id:"p",repairPlan:{vehicleId:"scion-xb",documents:[doc],tasks:templates},tasks:templates.map((t,i)=>({...t,id:"p-plan-task-"+i,done:false,plannedHours:i})),guidedExecution:{completed:{scope:"recorded",readiness:"recorded", "manual-work":"recorded"}}};
 project.tasks.push({id:"custom",name:templates[2].name,source:templates[2].source,route:templates[2].route,done:false});
 Object.assign(app,{projectGuidedPhases:p=>planner.buildGuidedPhases(p.repairPlan),projectGuidedPhaseDone:(p,id)=>!!p.guidedExecution?.completed?.[id]});
 const before=JSON.stringify(project.tasks);
 assert.deepEqual(app.projectAdditionalTasks(project).map(t=>t.id),["custom"]);
 assert.equal(app.projectTaskEffectiveDone(project,project.tasks[2]),true);
 assert.equal(app.projectTaskEffectiveDone(project,project.tasks[3]),false);
 assert.equal(app.projectCompletion(project),60);
 project.guidedExecution.completed.verify="recorded";
 assert.equal(app.projectCompletion(project),80);
 assert.equal(app.projectTaskEffectiveDone(project,project.tasks[3]),true);
 assert.equal(JSON.stringify(project.tasks),before);
 assert.equal(app.projectTaskIsGuided(project,{...project.tasks[2],dependencies:["custom"]}),false);
 assert.equal(app.projectTaskIsGuided(project,{...project.tasks[2],route:"#/v/1/0/1271"}),false);
 assert.equal(app.projectTaskIsGuided(project,{...project.tasks[2],name:"My custom work"}),false);
});

test("generator coverage flags absent or unstructured installation; reconnect cannot skip earlier recorded work",()=>{
 const removal={id:"remove",title:"Generator: Removal",role:"component",steps:[{number:1,title:"REMOVE GENERATOR"}]},installation={id:"install",title:"Generator: Installation",role:"component",steps:[{number:1,title:"INSTALL GENERATOR ASSEMBLY"},{number:2,title:"CONNECT CABLE TO NEGATIVE BATTERY TERMINAL"}]};
 const plan={vehicleId:"scion-xb",scope:"Replace alternator",documents:[removal,installation]},project={id:"p",repairPlan:plan,guidedExecution:{factoryStepChecks:{}}};
 assert.equal(planner.chargingWorkCoverage({...plan,documents:[removal]}).issues[0].operation,"installation");
 assert.match(planner.chargingWorkCoverage({...plan,documents:[removal,{...installation,steps:[]}]}).issues[0].message,/no extracted numbered steps/);
 assert.equal(planner.chargingWorkCoverage(plan).status,"outline-present");
 assert.match(planner.chargingWorkCoverage({...plan,documents:[removal,{...installation,steps:[installation.steps[1]]}]}).issues[0].message,/lacks an explicit generator assembly operation/);
 assert.match(planner.chargingWorkCoverage({...plan,documents:[removal,{...installation,steps:[installation.steps[1],installation.steps[0]]}]}).issues[0].message,/reconnection precedes/);
 assert.match(planner.chargingWorkCoverage({...plan,documents:[removal,{...installation,steps:[{number:1,title:"INSTALL GENERATOR BELT"},installation.steps[1]]}]}).issues[0].message,/lacks an explicit generator assembly operation/);
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const phase={id:"manual-work",title:"Work",documents:plan.documents};
 Object.assign(app,{guidedRecord:p=>p.guidedExecution||{},guidedActivePhase:()=>phase,projectGuidedPhases:()=>[phase],guidedPhysicalPhase:()=>true,guidedPhaseIndex:0,guidedDocIndex:1});
 const [install,reconnect]=app.guidedDocumentSteps(installation);
 assert.match(app.guidedReconnectBlocker(project,installation,reconnect),/Earlier generator installation/);
 project.guidedExecution.factoryStepChecks[install.key]={title:install.title};
 assert.equal(app.guidedReconnectBlocker(project,installation,reconnect),"");
 assert.equal(app.guidedPreviousWork(project).step.key,install.key);
 const before=JSON.stringify(project);
 assert.deepEqual(app.guidedOverviewRows(project).map(r=>[r.step.title,r.status]),[["REMOVE GENERATOR","Not recorded"],["INSTALL GENERATOR ASSEMBLY","Recorded"],["CONNECT CABLE TO NEGATIVE BATTERY TERMINAL","Not recorded"]]);
 assert.equal(JSON.stringify(project),before);
});


test("legacy generator plan without scope blocks reconnect-only next-step preview",async()=>{
 const removal={id:"legacy-remove",title:"Charging (1NZ-FE): Generator: Removal",role:"component",steps:[{number:1,title:"REMOVE GENERATOR ASSEMBLY"}]};
 const installation={id:"legacy-install",title:"Charging (1NZ-FE): Generator: Installation",role:"component",steps:[{number:1,title:"CONNECT CABLE TO NEGATIVE BATTERY TERMINAL"}]};
 const plan={vehicleId:"scion-xb",title:"Generator Replacement",documents:[removal,installation]};
 const project={id:"legacy",repairPlan:plan,guidedExecution:{factoryStepChecks:{}}};
 const audit=planner.chargingWorkCoverage(plan);
 assert.equal(audit.status,"review-required");
 assert.match(audit.issues[0].message,/lacks an explicit generator assembly operation/);
 assert.equal(planner.chargingWorkCoverage({...plan,title:"Saved repair"}).status,"review-required");
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const phase={id:"manual-work",title:"Work",documents:plan.documents};
 Object.assign(app,{selectedProject:project,guidedRecord:p=>p.guidedExecution||{},guidedActivePhase:()=>phase,projectGuidedPhases:()=>[phase],guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedPhaseIndex:0,guidedDocIndex:0,saveToStorage:async()=>{throw Error("Blocked work must not save");}});
 const preview=app.guidedNextWorkPreview(project,phase,removal);
 assert.equal(preview.kind,"blocked");
 assert.equal(preview.stage,"Do not reconnect power");
 app.guidedDocIndex=1;
 const before=JSON.stringify(project);
 assert.equal(await app.recordGuidedDocumentStep(installation,app.guidedDocumentSteps(installation)[0]),false);
 assert.match(app.guidedError,/coverage is incomplete/);
 assert.equal(JSON.stringify(project),before);
});


test("lettered substep recording is sequential, durable and required before parent confirmation",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"substep-doc",title:"Component: Installation",route:"#/v/1/0/1",sourceLabel:"Synthetic factory fixture",steps:[{number:1,title:"INSTALL COMPONENT"}],structuredSteps:[{number:1,title:"INSTALL COMPONENT",source:{documentId:"substep-doc",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"First operation"},{label:"1b",detail:"Second operation"}]}]};
 const project={id:"substep-project",repairPlan:{documents:[doc]}},phase={id:"manual-work",documents:[doc]};
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,saveToStorage:async()=>true});
 const step=app.guidedDocumentSteps(doc)[0];
 assert.equal(await app.recordGuidedDocumentStep(doc,step),false);
 assert.equal(await app.recordGuidedSubstep(doc,step,1),false);
 assert.equal(project.guidedExecution,undefined);
 assert.equal(await app.recordGuidedSubstep(doc,step,0),true);
 assert.equal(await app.recordGuidedSubstep(doc,step,0),false);
 const before=JSON.stringify(project);
 app.saveToStorage=async()=>false;
 assert.equal(await app.recordGuidedSubstep(doc,step,1),false);
 assert.equal(JSON.stringify(project),before);
 assert.equal(await app.recordGuidedDocumentStep(doc,step),false);
 app.saveToStorage=async()=>true;
 assert.equal(await app.recordGuidedSubstep(doc,step,1),true);
 assert.equal(app.guidedNextSubstep(project,doc,step),null);
 assert.equal(await app.recordGuidedDocumentStep(doc,step),true);
 assert.equal(Object.keys(project.guidedExecution.factorySubstepChecks).length,2);
 assert.equal(Object.keys(project.guidedExecution.factoryStepChecks).length,1);
});


test("saved factory refresh protects recorded parent and substep evidence",()=>{
 const doc={id:"d",route:"#/v/1/0/1",steps:[{number:1,title:"INSTALL COMPONENT"}],structuredSteps:[{number:1,title:"INSTALL COMPONENT",detail:"Example",source:{documentId:"d",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"First operation",images:["figure.gif"]},{label:"1b",detail:"Second operation"}]}]};
 const parent=JSON.stringify(["d",0,1,"INSTALL COMPONENT"]),sub=JSON.stringify([parent,0,"1a","First operation"]);
 const clone=()=>JSON.parse(JSON.stringify(doc));
 const check=(fresh,parents={},subs={[sub]:true})=>planner.assertFactoryHistoryCompatible([doc],[fresh],parents,subs);
 assert.doesNotThrow(()=>check(clone(),{[parent]:true}));
 let fresh=clone();fresh.structuredSteps[0].substeps[1].detail="Updated unrecorded operation";assert.doesNotThrow(()=>check(fresh));
 assert.throws(()=>check(fresh,{[parent]:true}),/recorded operation/);
 fresh=clone();fresh.structuredSteps[0].substeps[0].detail="Changed instruction";assert.throws(()=>check(fresh),/recorded substep/);
 fresh=clone();fresh.structuredSteps[0].substeps.reverse();assert.throws(()=>check(fresh),/recorded substep/);
 fresh=clone();fresh.structuredSteps[0].substeps[0].images=["different.gif"];assert.throws(()=>check(fresh),/recorded substep/);
 assert.throws(()=>planner.assertFactoryHistoryCompatible([doc],[],{}, {[sub]:true}),/recorded substep/);
});


test("linked factory procedure requires an explicit record before parent completion",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"linked-doc",title:"Component: Installation",route:"#/v/1/0/1",sourceLabel:"Synthetic factory fixture",steps:[{number:1,title:"INSTALL COMPONENT"}],structuredSteps:[{number:1,title:"INSTALL COMPONENT",source:{documentId:"linked-doc",route:"#/v/1/0/1"},references:[{page:2,label:"Supporting procedure",route:"#/v/1/0/2"}]}]};
 const project={id:"linked-project",vehicleId:"scion-xb",repairPlan:{vehicleId:"scion-xb",documents:[doc]}},phase={id:"manual-work",documents:[doc]};
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,saveToStorage:async()=>true});
 const step=app.guidedDocumentSteps(doc)[0];
 app.guidedDependencyReview={key:app.guidedDependencyKey(project,doc,step),graph:{vehicleId:"scion-xb",executionEnabled:false,issues:[],edges:[{from:doc.route,to:"#/v/1/0/2",stepNumber:1,stepTitle:step.title,label:"Supporting procedure",status:"source-read"}]}};

 assert.equal(await app.recordGuidedDocumentStep(doc,step),false);
 assert.match(app.guidedError,/linked factory procedure/);
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0," "),false);
 assert.equal(project.guidedExecution,undefined);
 app.saveToStorage=async()=>false;
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Applicable prerequisites addressed; later check pending"),false);
 assert.equal(project.guidedExecution,undefined);
 app.saveToStorage=async()=>true;
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Applicable prerequisites addressed; later check pending"),true);
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Duplicate"),false);
 assert.equal(await app.recordGuidedDocumentStep(doc,step),true);
 assert.equal(Object.keys(project.guidedExecution.factoryLinkedChecks).length,1);
 assert.equal(Object.keys(project.guidedExecution.factoryStepChecks).length,1);
});


test("recorded linked work requires matching parent and saved target evidence",()=>{
 const parent={id:"p",route:"#/v/1/0/1",steps:[{number:1,title:"INSTALL COMPONENT"}],structuredSteps:[{number:1,title:"INSTALL COMPONENT",detail:"Example",source:{documentId:"p",route:"#/v/1/0/1"},references:[{page:2,route:"#/v/1/0/2",label:"Supporting procedure"}]}]};
 const target={id:"t",route:"#/v/1/0/2",title:"Supporting procedure",steps:[{number:1,title:"CHECK COMPONENT"}],structuredSteps:[{number:1,title:"CHECK COMPONENT",detail:"Original evidence",source:{documentId:"t",route:"#/v/1/0/2"}}]};
 const old=[parent,target],key=JSON.stringify([JSON.stringify(["p",0,1,"INSTALL COMPONENT"]),"#/v/1/0/2","Supporting procedure"]),recorded={[key]:true};
 const clone=()=>JSON.parse(JSON.stringify(old));
 const verify=fresh=>planner.assertFactoryHistoryCompatible(old,fresh,{},{},recorded);
 assert.doesNotThrow(()=>verify(clone()));
 let fresh=clone();fresh[1].structuredSteps[0].detail="Changed evidence";assert.throws(()=>verify(fresh),/recorded linked procedure/);
 fresh=clone();fresh[0].structuredSteps[0].references=[];assert.throws(()=>verify(fresh),/recorded linked procedure/);
 assert.throws(()=>verify([parent]),/recorded linked procedure/);
 assert.throws(()=>planner.assertFactoryHistoryCompatible([parent],clone(),{},{},recorded),/recorded linked procedure/);
 fresh=clone();fresh.push({...target,id:"duplicate"});assert.throws(()=>verify(fresh),/recorded linked procedure/);
});


test("deferred factory checks persist with linked work and require a recorded result in verification",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"deferred-doc",title:"Component: Installation",route:"#/v/1/0/1",sourceLabel:"Synthetic factory fixture",steps:[{number:1,title:"INSTALL COMPONENT"}],structuredSteps:[{number:1,title:"INSTALL COMPONENT",source:{documentId:"deferred-doc",route:"#/v/1/0/1"},references:[{page:2,label:"Supporting procedure",route:"#/v/1/0/2"}]}]};
 const project={id:"deferred-project",vehicleId:"scion-xb",repairPlan:{vehicleId:"scion-xb",documents:[doc]}};
 let phase={id:"manual-work",documents:[doc]};
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,saveToStorage:async()=>true});
 const step=app.guidedDocumentSteps(doc)[0];
 app.guidedDependencyReview={key:app.guidedDependencyKey(project,doc,step),graph:{vehicleId:"scion-xb",executionEnabled:false,issues:[],edges:[{from:doc.route,to:"#/v/1/0/2",stepNumber:1,stepTitle:step.title,label:"Supporting procedure",status:"source-read"}]}};

 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Prerequisites addressed",null),false);
 app.saveToStorage=async()=>false;
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Prerequisites addressed","Check operation after startup"),false);
 assert.equal(project.guidedExecution,undefined);
 app.saveToStorage=async()=>true;
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Prerequisites addressed","Check operation after startup"),true);
 const row=app.guidedDeferredRows(project)[0];assert.equal(row.status,"pending");
 assert.equal(await app.completeGuidedDeferred(row.key,"Passed"),false);
 phase={id:"verify",documents:[doc]};
 assert.equal(await app.completeGuidedDeferred(row.key," "),false);
 app.saveToStorage=async()=>false;
 assert.equal(await app.completeGuidedDeferred(row.key,"Passed"),false);
 assert.equal(app.guidedDeferredRows(project)[0].status,"pending");
 app.saveToStorage=async()=>true;
 assert.equal(await app.completeGuidedDeferred(row.key,"Passed"),true);
 assert.equal(app.guidedDeferredRows(project)[0].result,"Passed");
 assert.equal(await app.completeGuidedDeferred(row.key,"Duplicate"),false);
});


test("conditional substep dispositions preserve reasons without allowing unconditional skips",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"conditional-doc",title:"Component: Installation",route:"#/v/1/0/1",sourceLabel:"Synthetic factory fixture",steps:[{number:1,title:"INSTALL COMPONENT"}],structuredSteps:[{number:1,title:"INSTALL COMPONENT",source:{documentId:"conditional-doc",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"Install component."},{label:"1b",detail:"If equipped, install optional bracket."}]}]};
 const project={id:"conditional-project",repairPlan:{documents:[doc]}},phase={id:"manual-work",documents:[doc]};
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,saveToStorage:async()=>true});
 const step=app.guidedDocumentSteps(doc)[0],subs=app.guidedSubstepRows(doc,step);
 assert.equal(await app.recordGuidedSubstep(doc,step,0,"not-applicable","Not needed"),false);
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"not-applicable","Not equipped"),false);
 assert.equal(await app.recordGuidedSubstep(doc,step,0,"deferred","Later"),false);
 assert.equal(await app.recordGuidedSubstep(doc,step,0),true);
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"not-applicable",null),false);
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"not-applicable"," "),false);
 app.saveToStorage=async()=>false;
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"not-applicable","Not equipped"),false);
 assert.equal(app.guidedSubstepRecorded(project,subs[1]),false);
 app.saveToStorage=async()=>true;
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"not-applicable","Not equipped"),true);
 assert.equal(app.guidedSubstepDisposition(project,subs[1]),"Not applicable");
 assert.equal(project.guidedExecution.factorySubstepChecks[subs[1].key].applicabilityReason,"Not equipped");
 assert.equal(await app.recordGuidedSubstep(doc,step,1),false);
 assert.equal(app.guidedNextSubstep(project,doc,step),null);
 assert.equal(await app.recordGuidedDocumentStep(doc,step),true);
});


test("recursive dependency review is bounded, vehicle isolated, cycle aware and non-executable",async()=>{
 const route=p=>"#/v/1/0/"+p;
 const ref=p=>({page:p,label:"Reference "+p,route:route(p)});
 const plan={vehicleId:"scion-xb",documents:[{id:"root",route:route(1),sourcePath:route(1).slice(1),title:"Root",structuredSteps:[{number:1,title:"Root operation",source:{documentId:"root",route:route(1)},references:[ref(2),ref(4),{page:6,label:"Foreign",route:"#/v/0/0/6"}]}]}]};
 const original=JSON.stringify(plan),reads=[];
 const pages={2:{title:"Support A",steps:[{id:"a",number:1,title:"Support operation",references:[ref(3)]}]},3:{title:"Support B",steps:[{id:"b",number:1,title:"Nested operation",references:[ref(1)]}]},4:{title:"Full page",steps:[]}};
 const engine={extractProcedure:(html,options)=>options?.title?{title:options.title,toolReferences:[]}:{title:JSON.parse(html).title},extractFactoryListSteps:html=>JSON.parse(html).steps};
 const fetcher=async(url,options)=>{assert.match(url,/scion-service-manual/);assert.equal(options.credentials,"same-origin");const page=Number(url.match(/(\d+)\.html$/)[1]);reads.push(page);return {ok:!!pages[page],text:async()=>JSON.stringify(pages[page])};};
 const graph=await planner.resolveFactoryDependencies(plan,{engine,fetcher});
 assert.deepEqual(reads,[2,3,4]);
 assert.equal(graph.status,"review-required");
 assert.equal(graph.executionEnabled,false);
 assert.ok(graph.edges.every(e=>e.executionEnabled===false));
 assert.ok(graph.nodes.every(n=>n.executionEnabled===false));
 assert.ok(graph.edges.some(e=>e.from===route(2)&&e.to===route(3)&&e.depth===2));
 assert.ok(graph.issues.some(e=>e.status==="cycle"));
 assert.ok(graph.issues.some(e=>e.status==="invalid-reference"));
 assert.ok(graph.issues.some(e=>e.status==="full-page-review"));
 assert.equal(JSON.stringify(plan),original);
 reads.length=0;
 const limited=await planner.resolveFactoryDependencies(plan,{engine,fetcher,maxDepth:1,maxPages:1});
 assert.deepEqual(reads,[2]);
 assert.ok(limited.issues.some(e=>e.status==="depth-limit"));
 assert.ok(limited.issues.some(e=>e.status==="page-limit"));
 const missing=await planner.resolveFactoryDependencies(plan,{engine,fetcher:async()=>({ok:false})});
 assert.ok(missing.issues.some(e=>e.status==="unavailable"));
});

test("guided nested review scopes retrieval and prevents stale or unresolved linked completion",async()=>{
 const doc={id:"root",title:"Component: Installation",route:"#/v/1/0/1",sourcePath:"/v/1/0/1",steps:[{number:1,title:"INSTALL COMPONENT"}],structuredSteps:[{number:1,title:"INSTALL COMPONENT",source:{documentId:"root",route:"#/v/1/0/1"},references:[{page:2,label:"Supporting procedure",route:"#/v/1/0/2"}]}]};
 const other={id:"other",title:"Other",route:"#/v/1/0/9",sourcePath:"/v/1/0/9",structuredSteps:[{number:1,title:"Unrelated"}]};
 const project={id:"p",vehicleId:"scion-xb",repairPlan:{vehicleId:"scion-xb",documents:[doc,other]}},phase={id:"manual-work",documents:[doc]};
 const graph={vehicleId:"scion-xb",executionEnabled:false,issues:[],edges:[{from:doc.route,to:"#/v/1/0/2",stepNumber:1,stepTitle:doc.steps[0].title,label:"Supporting procedure",status:"source-read"},{from:"#/v/1/0/2",to:"#/v/1/0/3",stepNumber:2,stepTitle:"Nested operation",label:"Nested procedure",status:"source-read"}]};
 let answer=graph;
 const api={...planner,resolveFactoryDependencies:async scoped=>{assert.equal(scoped.documents[0].structuredSteps.length,1);assert.equal(scoped.documents[1].structuredSteps.length,0);return answer;}};
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:api});
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,saveToStorage:async()=>true});
 const step=app.guidedDocumentSteps(doc)[0];
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Done",""),false);
 answer={...graph,issues:[{status:"unavailable"}]};assert.equal(await app.loadGuidedDependencies(doc,step),false);
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Done",""),false);
 answer=graph;assert.equal(await app.loadGuidedDependencies(doc,step),true);
 assert.equal(app.guidedDependencyReady({...project,id:"another"},doc,step),false);
 assert.equal(await app.recordGuidedLinkedReference(doc,step,0,"Applicable work addressed",""),true);
 const records=Object.values(project.guidedExecution.factoryLinkedChecks);
 assert.equal(records[0].dependencyEvidence.length,2);
 assert.equal(other.structuredSteps.length,1);
});


test("changed saved repair archives physical confirmations and reopens phases without rewriting resources",()=>{
 const old={vehicleId:"scion-xb",scope:"Component",documents:[{id:"d",route:"#/v/1/0/1",sourcePath:"/v/1/0/1",steps:[{number:2,title:"Finish"}]}],parts:[{name:"Part",quantity:1}]};
 const fresh=JSON.parse(JSON.stringify(old));fresh.documents[0].steps.unshift({number:1,title:"Install"});
 const execution={completed:{scope:"a",readiness:"b","manual-work":"c",verify:"d"},factoryStepChecks:{step:{title:"Finish"}},factorySubstepChecks:{sub:{detail:"Original substep"}},factoryLinkedChecks:{link:{note:"Original review"}},factoryDeferredChecks:{link:{status:"completed",instruction:"Inspect",result:"Pass",completedAt:"e"}},notes:[{text:"Preserve"}],torqueChecks:[{target:"Bolt"}],status:"completed"};
 const before=JSON.stringify(execution);
 const out=planner.reconcileFactoryProgress(old,fresh,execution,"2026-12-05");
 assert.equal(out.requiresReview,true);assert.equal(out.archivedCount,3);
 assert.deepEqual(out.execution.completed,{scope:"a",readiness:"b"});
 assert.deepEqual(out.execution.factoryStepChecks,{});
 assert.deepEqual(out.execution.factorySubstepChecks,{});
 assert.deepEqual(out.execution.factoryLinkedChecks,{});
 assert.equal(out.execution.factoryDeferredChecks.link.status,"pending");
 assert.equal(out.execution.factoryDeferredChecks.link.result,undefined);
 const archive=out.execution.factoryReconciliationHistory[0];
 assert.deepEqual(archive.documents,old.documents);assert.deepEqual(archive.factoryStepChecks,execution.factoryStepChecks);
 assert.deepEqual(archive.factoryDeferredChecks,execution.factoryDeferredChecks);
 assert.deepEqual(out.execution.notes,execution.notes);assert.deepEqual(out.execution.torqueChecks,execution.torqueChecks);
 assert.equal(JSON.stringify(execution),before);assert.equal(out.execution.status,"in-progress");
 assert.equal(planner.reconcileFactoryProgress(old,old,execution,"now").requiresReview,false);
 assert.equal(planner.reconcileFactoryProgress(old,fresh,{completed:{scope:"a"}},"now").requiresReview,false);
 assert.throws(()=>planner.reconcileFactoryProgress(old,fresh,{timerStartedAt:"now"},"now"),/Stop the work timer/);
 assert.throws(()=>planner.reconcileFactoryProgress(old,{...fresh,vehicleId:"subaru-crosstrek"},execution,"now"),/identities changed/);
});
test("saved repair reconciliation application snapshots and restores both plan and execution on failed save",async()=>{
 const start=html.indexOf("factoryRefreshDraft:null,factoryRefreshBusy:false"),end=html.indexOf(" toolRecoveryDraft:null",start);
 const old={vehicleId:"scion-xb",scope:"Component",documents:[{id:"d",route:"#/v/1/0/1",sourcePath:"/v/1/0/1",steps:[{number:2,title:"Finish"}]}]};
 const fresh=JSON.parse(JSON.stringify(old));fresh.documents[0].steps.unshift({number:1,title:"Install"});
 const execution={completed:{scope:"a","manual-work":"b"},factoryStepChecks:{s:{title:"Finish"}}};
 const project={id:"p",vehicleId:"scion-xb",status:"In progress",repairPlan:old,guidedExecution:execution,partRequirements:[{id:"part",reserved:true}],tasks:[{id:"t",done:true}]};
 const api={...planner,refreshSavedFactorySteps:async()=>({plan:fresh,changes:[{id:"d",before:1,after:2}]})};
 const app=new Function("window","confirm","return ({"+html.slice(start,end)+"})")({MotorNoteRepairPlanner:api},()=>true);
 let saves=0,snapshots=0,success=false;
 Object.assign(app,{selectedProject:project,getPersistableState:()=>({}),createSafetySnapshot:async()=>{snapshots++;return true;},saveToStorage:async()=>{saves++;return success;}});
 assert.equal(app.canRefreshFactoryPlan(project),true);
 assert.equal(await app.reviewSavedFactoryPlan(project),true);
 assert.equal(app.factoryRefreshDraft.reconciliation.requiresReview,true);
 assert.equal(await app.applySavedFactoryPlan(project),false);
 assert.equal(project.repairPlan,old);assert.equal(project.guidedExecution,execution);
 success=true;assert.equal(await app.applySavedFactoryPlan(project),true);
 assert.equal(saves,2);assert.equal(snapshots,2);
 assert.deepEqual(project.repairPlan,fresh);
 assert.deepEqual(project.guidedExecution.completed,{scope:"a"});
 assert.deepEqual(project.partRequirements,[{id:"part",reserved:true}]);assert.deepEqual(project.tasks,[{id:"t",done:true}]);
});


test("generator replacement retains overhaul evidence but excludes duplicate linked execution",()=>{
 const doc=(id,title,role="component")=>({id,title,role,route:"#/v/1/0/"+id,sourcePath:"/v/1/0/"+id,steps:[{number:1,title:"Fixture"}]});
 const removal=doc("1","Generator: Removal"),installation=doc("2","Generator: Installation"),disassembly=doc("3","Generator: Disassembly"),reassembly=doc("4","Generator: Reassembly"),belt=doc("5","Drive Belt: Installation","support");
 removal.steps=[{number:1,title:"REMOVE GENERATOR ASSEMBLY"}];
 installation.steps=[{number:1,title:"INSTALL GENERATOR ASSEMBLY"},{number:2,title:"ADJUST BELT"},{number:3,title:"CONNECT NEGATIVE BATTERY CABLE"}];
 installation.structuredSteps=[{number:2,title:"ADJUST BELT",source:{documentId:"2",route:installation.route},references:[{page:5,route:belt.route,label:"Belt fixture"}]}];
 const plan={vehicleId:"scion-xb",scope:"Alternator replacement",documents:[removal,installation,disassembly,reassembly,belt]},phase=planner.buildGuidedPhases(plan).find(p=>p.id==="manual-work");
 assert.deepEqual(planner.guidedPrimaryDocumentSequence(plan,phase).map(r=>r.doc.id),["1","2"]);
 assert.equal(planner.guidedDocumentSequence(plan,phase).length,5);
 assert.equal(plan.documents.length,5);
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const start=html.indexOf(" guidedNumberedWorkBlocker(project,phase){"),end=html.indexOf(" guidedPhaseBlocker(project,phase){",start);
 Object.assign(app,new Function("window","return ({"+html.slice(start,end)+"})")({MotorNoteRepairPlanner:planner}),{guidedRecord:p=>p.guidedExecution||{}});
 const project={id:"fixture",repairPlan:plan,guidedExecution:{factoryStepChecks:{}}};
 assert.match(app.guidedNumberedWorkBlocker(project,phase),/4 remaining/);
 for(const d of [removal,installation])for(const step of app.guidedDocumentSteps(d))project.guidedExecution.factoryStepChecks[step.key]={recordedAt:"fixture"};
 assert.equal(app.guidedNumberedWorkBlocker(project,phase),"");
 assert.equal(app.guidedNumberedWorkBlocker(project,{id:"readiness"}),"");
});


test("substep illustration captions link only to original selected-vehicle image assets",()=>{
 const start=html.indexOf(" guidedSubstepIllustrations(project,doc,sub){"),end=html.indexOf(" guidedSubstepRecorded(project,sub){",start);
 const validator=html.slice(html.indexOf("factoryInstructionUrl(href,vehicleId){"),html.indexOf("manualModalContext(kind){"));
 const app=new Function("location","return ({"+validator+html.slice(start,end)+"})")({origin:"https://preview.example"});
 app.manualLibrary={vehicles:{"scion-xb":{manual:"scion-service-manual",folder:"2006 Scion xB Standard",idx:1},"subaru-crosstrek":{manual:"subaru-service-manual",folder:"2019 Subaru Crosstrek Limited",idx:0}}};
 app.manualLink=path=>"/manuals.html?back=fixture#"+path;
 const project={vehicleId:"scion-xb"},doc={sourcePath:"/v/1/0/123"},sub={detail:"Install fixture.\nFig 1: Synthetic figure\nSynthetic credit",images:["../images/fixture.gif"]},original=JSON.stringify(sub);
 const lines=app.guidedSubstepIllustrationLines(project,doc,sub);
 assert.equal(lines[1].text,"Install fixture.");
 assert.equal(lines[0].figure.label,"Fig 1: Synthetic figure");
 assert.equal(lines[0].figure.url,"https://preview.example/m/scion-service-manual/2006%20Scion%20xB%20Standard/images/fixture.gif");
 assert.equal(lines[2].text,"Synthetic credit");assert.equal(JSON.stringify(sub),original);
 for(const src of ["https://evil.example/x.gif","../../../../other.gif","/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/images/fixture.gif","../images/fixture.html","../images/fixture.gif?bad=1","../images/fixture.gif#fragment","data:image/gif;base64,AA"]){
  assert.equal(app.guidedSubstepIllustrations(project,doc,{...sub,images:[src]})[0].url,null,src);
 }
 assert.deepEqual(app.guidedSubstepIllustrations({vehicleId:"subaru-crosstrek"},doc,sub),[]);
 const ambiguous=app.guidedSubstepIllustrationLines(project,doc,{...sub,images:["../images/one.gif","../images/two.gif"]});
 assert.equal(ambiguous[3].figure,null);assert.equal(ambiguous[0].figure.label,"Original illustration 1");assert.equal(ambiguous[1].figure.label,"Original illustration 2");assert.deepEqual(ambiguous.filter(line=>!line.figure).map(line=>line.text),sub.detail.split("\n"));
});


test("rolling substeps retain original indices and advance only after committed evidence",()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"d",route:"#/v/1/0/1",steps:[{number:1,title:"INSTALL FIXTURE"}],structuredSteps:[{number:1,title:"INSTALL FIXTURE",source:{documentId:"d",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"First"},{label:"1b",detail:"Second"},{label:"1c",detail:"Third"}]}]};
 const project={id:"p",guidedExecution:{factorySubstepChecks:{}}},step=app.guidedDocumentSteps(doc)[0],rows=app.guidedSubstepRows(doc,step);app.guidedRecord=p=>p.guidedExecution||{};
 assert.deepEqual(app.guidedRollingSubsteps(project,doc,step).map(s=>s.index),[0,1]);
 project.guidedExecution.factorySubstepChecks[rows[0].key]={disposition:"addressed"};
 app.guidedSubstepPending={projectId:"p",key:rows[0].key};assert.deepEqual(app.guidedRollingSubsteps(project,doc,step).map(s=>s.index),[0,1]);
 app.guidedSubstepPending=null;assert.deepEqual(app.guidedRollingSubsteps(project,doc,step).map(s=>s.index),[1,2]);
 const el={scrollTop:123};Object.assign(app,{guidedActivePhase:()=>({id:"manual-work"}),guidedDocumentSequence:()=>[{doc}],guidedDocIndex:0});
 app.syncGuidedWorkScroll(el,project);assert.equal(el.scrollTop,0);el.scrollTop=123;
 project.guidedExecution.factorySubstepChecks[rows[1].key]={disposition:"addressed"};app.syncGuidedWorkScroll(el,project);assert.equal(el.scrollTop,123);
});
test("contextual notes save step identity and timer time without changing completion and roll back on failure",async()=>{
 const start=html.indexOf("guidedDocumentSteps(doc){"),end=html.indexOf(" guidedOpenFindings(project)",start);
 const app=new Function("confirm","window","return ({"+html.slice(start,end)+"})")(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"d",title:"Fixture: Installation",route:"#/v/1/0/1",steps:[{number:1,title:"INSTALL FIXTURE"}],structuredSteps:[{number:1,title:"INSTALL FIXTURE",source:{documentId:"d",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"Fixture instruction"}]}]};
 const project={id:"p",status:"In Progress",guidedExecution:{status:"completed",completed:{verify:"recorded"},elapsedMs:90000}},phase={id:"manual-work",documents:[doc]};
 Object.assign(app,{selectedProject:project,projectGuidedPhases:()=>[phase],guidedRecord:p=>p.guidedExecution||{},saveToStorage:async()=>false});
 const step=app.guidedDocumentSteps(doc)[0],sub=app.guidedSubstepRows(doc,step)[0],prior=project.guidedExecution;
 assert.equal(app.openGuidedNote(phase.id,doc,step,sub),true);app.guidedNoteDraft.text="Fixture note";
 assert.equal(await app.saveGuidedNote(),false);assert.equal(project.guidedExecution,prior);assert.equal(app.guidedNoteDraft.text,"Fixture note");
 app.saveToStorage=async()=>true;assert.equal(await app.saveGuidedNote(),true);
 const note=project.guidedExecution.notes[0];assert.equal(note.context.substepKey,sub.key);assert.equal(note.context.substepLabel,"1a");assert.equal(note.workElapsedMs,90000);assert.equal(note.timerRunning,false);assert.ok(note.timestamp);assert.equal(project.guidedExecution.status,"completed");assert.deepEqual(project.guidedExecution.completed,{verify:"recorded"});
 assert.equal(app.guidedNoteDraft,null);
});
test("electrical reference grouping keeps distinct connectors and alternate page identities",async()=>{
 const tree={c:[{n:"Connector List",c:[{n:"Generator Connector End View (G 1)",p:10},{n:"Generator Connector End View (G 2)",p:11},{n:"Generator Connector End View (G 1)",p:12},{n:"Generator Connector End View (G 2)",p:13}]},{n:"Charging System",c:[{n:"Electrical Diagrams",p:20}]}]};
 const refs=await planner.electricalReferences({vehicleId:"scion-xb",scope:"Generator replacement",fetcher:async()=>({ok:true,json:async()=>tree})});
 assert.deepEqual(refs.map(r=>r.page),[10,11,20]);assert.deepEqual(refs[0].alternateSources.map(r=>r.page),[12]);assert.deepEqual(refs[1].alternateSources.map(r=>r.page),[13]);
});

test("final straightforward instruction can explicitly record both identities in one atomic save",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"d",title:"Fixture: Installation",route:"#/v/1/0/1",sourceLabel:"Fixture",steps:[{number:1,title:"INSTALL FIXTURE"}],structuredSteps:[{number:1,title:"INSTALL FIXTURE",source:{documentId:"d",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"First instruction"},{label:"1b",detail:"Last instruction"}]}]};
 const project={id:"p",repairPlan:{documents:[doc]}},phase={id:"manual-work",documents:[doc]};
 let saves=0,accept=true;
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},projectGuidedWarnings:()=>[],guidedDocIndex:0,saveToStorage:async()=>{saves++;return accept;}});
 const step=app.guidedDocumentSteps(doc)[0],subs=app.guidedSubstepRows(doc,step);
 assert.equal(app.guidedCanFinishWithSubstep(project,doc,step,subs[0]),false);
 assert.equal(await app.recordGuidedSubstep(doc,step,0,"addressed",undefined,true),false);
 assert.equal(saves,0);
 assert.equal(await app.recordGuidedSubstep(doc,step,0),true);
 assert.equal(app.guidedCanFinishWithSubstep(project,doc,step,subs[1]),true);
 const before=JSON.stringify(project);accept=false;
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"addressed",undefined,true),false);
 assert.equal(JSON.stringify(project),before);
 accept=true;const priorSaves=saves;
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"addressed",undefined,true),true);
 assert.equal(saves,priorSaves+1);
 assert.equal(Object.keys(project.guidedExecution.factorySubstepChecks).length,2);
 assert.equal(Object.keys(project.guidedExecution.factoryStepChecks).length,1);
 assert.equal(await app.recordGuidedSubstep(doc,step,1,"addressed",undefined,true),false);
});
test("combined confirmation never skips separate precaution, conditional or linked procedure review",()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner});
 const doc={id:"d",route:"#/v/1/0/1",steps:[{number:1,title:"INSTALL FIXTURE"}],structuredSteps:[{number:1,title:"INSTALL FIXTURE",source:{documentId:"d",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"Install fixture"}]}]};
 const project={id:"p",repairPlan:{documents:[doc]}},phase={id:"manual-work",documents:[doc]};
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},projectGuidedWarnings:()=>[],guidedDocIndex:0});
 const step=app.guidedDocumentSteps(doc)[0],check=()=>app.guidedCanFinishWithSubstep(project,doc,step,app.guidedSubstepRows(doc,step)[0]);
 assert.equal(check(),true);
 const structured=doc.structuredSteps[0];structured.resources={precautions:[{text:"Review precaution"}]};assert.equal(check(),false);
 delete structured.resources;structured.references=[{page:2,route:"#/v/1/0/2"}];assert.equal(check(),false);
 delete structured.references;structured.substeps[0].detail="If equipped, install fixture";assert.equal(check(),false);
 structured.substeps[0].detail="Install fixture";structured.torqueAssociations=[{review:"candidate"}];assert.equal(check(),false);
 delete structured.torqueAssociations;app.projectGuidedWarnings=()=>[{text:"Page warning"}];assert.equal(check(),false);
 app.projectGuidedWarnings=()=>[];phase.id="isolate";assert.equal(check(),false);
});
test("only current substep renders expanded instruction and next substep is compact",()=>{
 assert.match(html,/data-guided-substep-position[\s\S]*?<template x-if="pos===0">/);
 assert.match(html,/x-if="pos===1"[\s\S]*?Next instruction/);
 assert.match(html,/<footer[\s\S]*?data-guided-focus-actions[\s\S]*?data-guided-focus-done/);
 assert.doesNotMatch(html,/data-guided-substep-confirm|data-guided-step-button/);
});

test("focused action follows current substep and never bypasses parent gates",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner}),doc={id:"d",route:"#/v/1/0/1",steps:[{number:1,title:"INSTALL FIXTURE"}],structuredSteps:[{title:"INSTALL FIXTURE",number:1,source:{documentId:"d",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"Install fixture",resources:{tools:[{id:"t",name:"Torque wrench",source:{documentId:"d",route:"#/v/1/0/1"},evidence:"Use torque wrench"},{id:"x",name:"Wrong vehicle tool",source:{documentId:"other",route:"#/v/1/0/2"},evidence:"Wrong source"}]}}]}]};
 const project={id:"p",repairPlan:{documents:[doc]}},phase={id:"manual-work",documents:[doc]},calls=[];
 Object.assign(app,{selectedProject:project,guidedActivePhase:()=>phase,guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,guidedDocumentSequence:()=>[{doc}],guidedCanFinishWithSubstep:()=>false,guidedReconnectBlocker:()=>"",guidedLinkedBlocker:()=>"Linked work required",recordGuidedSubstep:(...args)=>{calls.push(["sub",...args]);return true;},recordGuidedDocumentStep:(...args)=>{calls.push(["parent",...args]);return true;}});
 const action=app.guidedFocusAction(project);
 assert.equal(action.sub.label,"1a");assert.equal(action.disabled,false);
 assert.deepEqual(app.guidedOperationTools(doc,action.step,action.sub).map(t=>t.name),["Torque wrench"]);
 assert.deepEqual(app.guidedOperationTools(doc,action.step),[]);
 assert.equal(await app.confirmGuidedFocus(project),true);assert.equal(calls[0][0],"sub");
 assert.equal(await app.confirmGuidedFocus({...project}),false);
 app.guidedNextSubstep=()=>null;
 assert.equal(app.guidedFocusAction(project).disabled,true);
 assert.equal(await app.confirmGuidedFocus(project),false);
 app.guidedLinkedBlocker=()=>"";app.guidedSaving=true;
 assert.equal(await app.confirmGuidedFocus(project),false);
 app.guidedSaving=false;assert.equal(await app.confirmGuidedFocus(project),true);assert.equal(calls[1][0],"parent");
});

test("operation records use the existing stock transaction, reject stale context and preserve fractional fluid units",async()=>{
 const app=makeSteps(()=>true,{MotorNoteRepairPlanner:planner}),doc={id:"d",title:"Install",sourceLabel:"Factory #1",route:"#/v/1/0/1",steps:[{number:1,title:"INSTALL FIXTURE"}],structuredSteps:[{title:"INSTALL FIXTURE",number:1,source:{documentId:"d",route:"#/v/1/0/1"},substeps:[{label:"1a",detail:"Install fixture"}]}]},phase={id:"manual-work",documents:[doc]},p={id:"p",status:"Planned",repairPlan:{documents:[doc]},partRequirements:[{id:"r",description:"Oil fixture",inventoryId:"s",quantity:4,unit:"qt",reserved:true}]};
 const stockStart=html.indexOf("projectRemainingPart(req) {"),stockEnd=html.indexOf("async removeProjectPart(project,id)",stockStart);
 const evidenceStart=html.indexOf("async saveGuidedEvidence(kind,extra={})"),evidenceEnd=html.indexOf(" async recordGuidedInstall(){",evidenceStart);
 Object.assign(app,new Function("alert","return ({"+html.slice(stockStart,stockEnd)+"})")(()=>{}),new Function("return ({"+html.slice(evidenceStart,evidenceEnd)+"})")(),{projects:[p],selectedProject:p,inventory:[{id:"s",quantity:5,reservedQuantity:4,unit:"qt",unitCost:8}],guidedActivePhase:()=>phase,projectGuidedPhases:()=>[phase],guidedPhysicalPhase:()=>true,guidedCanRecord:()=>true,guidedRecord:p=>p.guidedExecution||{},guidedDocIndex:0,guidedDocumentSequence:()=>[{doc}],guidedCanFinishWithSubstep:()=>false,guidedReconnectBlocker:()=>"",guidedLinkedBlocker:()=>"",legacyMaintenanceHeld:()=>0,saveToStorage:async()=>false});
 assert.equal(app.openGuidedOperation(),true);
 const d=app.guidedOperationDraft,ctx=JSON.parse(JSON.stringify(d.context));assert.equal(ctx.substepLabel,"1a");
 d.requirementId="r";d.quantity="2.5";d.materialVerified=true;
 assert.equal(await app.recordGuidedOperationMaterial(),false);assert.equal(app.inventory[0].quantity,5);assert.equal(p.partRequirements[0].consumptionHistory,undefined);
 app.saveToStorage=async()=>true;
 d.context.stepKey="stale";assert.equal(await app.recordGuidedOperationMaterial(),false);d.context=ctx;
 assert.equal(await app.recordGuidedOperationMaterial(),true);assert.equal(app.inventory[0].quantity,2.5);assert.equal(app.inventory[0].reservedQuantity,1.5);
 assert.equal(await app.recordGuidedOperationMaterial(),false);assert.equal(app.inventory[0].quantity,2.5);
 assert.equal(p.partRequirements[0].consumptionHistory[0].unit,"qt");assert.deepEqual(p.partRequirements[0].consumptionHistory[0].operationContext,ctx);
 d.torqueTarget="Fixture bolt";d.torqueSpec="17 N·m";d.torqueVerified=true;
 app.saveToStorage=async()=>false;assert.equal(await app.recordGuidedOperationTorque(),false);assert.equal(p.guidedExecution,undefined);
 app.saveToStorage=async()=>true;assert.equal(await app.recordGuidedOperationTorque(),true);
 assert.deepEqual(p.guidedExecution.torqueChecks[0].operationContext,ctx);assert.equal(p.guidedExecution.torqueChecks[0].source,"Factory #1 · Install");
 assert.equal(await app.recordGuidedOperationTorque(),false);assert.equal(p.guidedExecution.torqueChecks.length,1);
 assert.equal(app.guidedOperationRecords(p,ctx).materials.length,1);assert.equal(app.guidedOperationRecords(p,ctx).torques.length,1);
 assert.equal(app.guidedOperationRecords(p,{...ctx,substepKey:"other"}).materials.length,0);
});
