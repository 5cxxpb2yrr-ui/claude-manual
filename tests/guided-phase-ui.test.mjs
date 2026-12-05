import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const begin=html.indexOf("guidedReferencesOpen:false,"),end=html.indexOf(" resetGuidedDraft(){",begin);
const controls=new Function("return ({"+html.slice(begin,end)+"})")();
const start=html.indexOf("async saveGuidedEvidence(kind,extra={})"),stop=html.indexOf(" async recordGuidedInstall(){",start);
const {saveGuidedEvidence}=new Function("return ({"+html.slice(start,stop)+"})")();
const timerStart=html.indexOf(" guidedTimerAllowed(project){"),timerEnd=html.indexOf("\n",timerStart+1);
const {guidedTimerAllowed}=new Function("return ({"+html.slice(timerStart,timerEnd)+"})")();
test("scope, readiness and verification allow work timer but not torque or installation",async()=>{
 for(const id of ["scope","readiness","verify"]){
  const phase={id},project={id:"p",status:"Planned"},app={...controls,selectedProject:project,guidedActivePhase:()=>phase,guidedCanRecord:()=>true,guidedTimerAllowed,projectGuidedPhaseDone:()=>false,guidedRecord:p=>p.guidedExecution||{},guidedElapsed:()=>1234,saveGuidedEvidence,saveToStorage:async()=>true};
  assert.equal(app.guidedPhysicalPhase(phase),false);
  assert.equal(app.guidedTorquePhase(phase),false);assert.equal(app.guidedInstallPhase(phase),false);
  assert.equal(await app.saveGuidedEvidence("torque"),false);
  assert.equal(project.guidedExecution,undefined);
  assert.equal(await app.saveGuidedEvidence("timer-start"),true);
  assert.ok(project.guidedExecution.timerStartedAt);
  assert.equal(await app.saveGuidedEvidence("timer-start"),false);
  assert.equal(await app.saveGuidedEvidence("timer-stop"),true);
  assert.equal(project.guidedExecution.timerStartedAt,null);
  assert.equal(project.guidedExecution.elapsedMs,1234);
  app.projectGuidedPhaseDone=()=>true;
  assert.equal(await app.saveGuidedEvidence("timer-start"),false);
 }
});
test("physical phases display relevant controls and readiness explains locked progression",()=>{
 const app={...controls,projectGuidedPhaseDone:()=>false,projectReadiness:()=>({ready:false,items:[]}),guidedOpenFindings:()=>[],guidedRecord:()=>({})};
 assert.equal(app.guidedTorquePhase({id:"remove"}),false);
 assert.equal(app.guidedTorquePhase({id:"manual-work"}),true);
 assert.equal(app.guidedInstallPhase({id:"install"}),true);
 assert.match(app.guidedPhaseBlocker({status:"Planned"},{id:"readiness"}),/preparation checklist/);
 app.projectReadiness=()=>({ready:false,items:[{preparationBlocker:"Reserve required stock."},{preparationBlocker:"Add missing inventory."},{preparationBlocker:""}]});
 assert.equal(app.guidedPhaseBlocker({status:"Planned"},{id:"readiness"}),"Resolve 2 required inventory item(s) before beginning work.");
 app.projectReadiness=()=>({ready:true,items:[]});
 assert.equal(app.guidedPhaseBlocker({status:"Planned"},{id:"readiness"}),"");
 assert.equal(app.guidedPrimaryLabel({}, {id:"scope"}),"Confirm scope →");
 assert.equal(app.guidedPrimaryLabel({}, {id:"readiness"}),"Ready to begin work →");
 assert.equal(app.guidedPrimaryLabel({}, {id:"verify"}),"Confirm final inspection →");
});
test("torque cannot be attributed to another phase's factory source",async()=>{
 const phase={id:"manual-work",documents:[{id:"d",sourceLabel:"Factory manual #1",title:"Install"}]},project={id:"p"},app={selectedProject:project,guidedActivePhase:()=>phase,guidedCanRecord:()=>true,saveGuidedEvidence,guidedDraft:{torqueTarget:"Fastener",torqueSpec:"Verified value",torqueSource:"Other page",torqueVerified:true},saveToStorage:async()=>{throw Error("must not save");}};
 assert.equal(await app.saveGuidedEvidence("torque"),false);assert.match(app.guidedError,/current phase/);assert.equal(project.guidedExecution,undefined);
});

test("final guided action opens existing service review only when canonical completion gate permits",async()=>{
 const project={vehicleId:"v",tasks:[],partRequirements:[],guidedExecution:{status:"completed"}},phase={id:"verify"},calls=[],scrolls=[];
 const app={...controls,vehicles:[{id:"v"}],projectGuidedPhases:()=>[phase],guidedRecord:p=>p.guidedExecution, guidedDeferredRows:()=>[],scrollGuidedCompletion:()=>scrolls.push(true),selectedProject:project,modals:{projectGuided:true},guidedActivePhase:()=>phase,projectGuidedPhaseDone:()=>true,projectGuidedCanOpen:()=>false,projectReadyToComplete:()=>true,guidedOpenFindings:()=>[],guidedFinishService:p=>calls.push(p)};
 assert.equal(app.guidedPrimaryLabel(project,phase),"Record completed service →");
 assert.deepEqual(app.guidedCompletionReasons(project),[]);
 await app.advanceGuidedPhase();assert.deepEqual(calls,[project]);
 app.projectReadyToComplete=()=>false;project.partRequirements=[{reserved:1}];
 assert.equal(app.guidedPrimaryLabel(project,phase),"Review remaining requirements →");
 assert.match(app.guidedCompletionReasons(project)[0],/reservation/);
 await app.advanceGuidedPhase();assert.deepEqual(scrolls,[true]);assert.equal(calls.length,1);
 assert.equal(app.modals.projectGuided,true);
 delete project.partRequirements;delete project.tasks;app.vehicles=[];
 assert.match(app.guidedCompletionReasons(project)[0],/linked vehicle/);
});
