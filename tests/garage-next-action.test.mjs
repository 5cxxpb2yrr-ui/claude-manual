import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const {build}=require("../public/garage-mission.js");
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("projectMissionParts(project,forecast){"),end=html.indexOf(" get garageMission(){",start);
const {projectMissionParts}=new Function("return ({"+html.slice(start,end)+"})")();
const base={today:"2026-11-30",projects:[{id:"p",title:"Alternator",vehicleId:"v",vehicleName:"Scion",status:"In Progress",next:"Install alternator"}]};
const all=r=>r.groups.flatMap(g=>g.rows);
test("receipt takes priority over review and generic work, with exact parts target",()=>{
 const parts=[{key:"project:p:a",requirementId:"a",kind:"review",title:"Review factory requirement",detail:"A",rank:76,group:"Review"},{key:"project:p:b",requirementId:"b",kind:"received",title:"Assign received part",detail:"B",rank:84,group:"Review"}];
 const result=build({...base,projects:[{...base.projects[0],parts}],forecast:{shortages:[{key:"project:p:a"},{key:"maintenance:m:c"}],reviews:[{key:"project:p:b"}]}});
 assert.match(result.next.title,/Assign received part/);assert.equal(result.next.target.view,"parts");assert.equal(result.next.target.requirementId,"b");assert.equal(result.next.target.vehicleId,"v");
 assert.equal(all(result).some(r=>r.id==="project:p"),false);assert.equal(all(result).some(r=>r.id==="demand-review"),false);assert.match(all(result).find(r=>r.id==="shortages").detail,/^1 uncovered/);
});
test("waiting parts never recommend continuing work, finished requirements restore work action",()=>{
 const waiting={key:"project:p:a",requirementId:"a",kind:"waiting",title:"Check incoming parts",detail:"A",rank:46,group:"Waiting"};
 assert.equal(build({...base,projects:[{...base.projects[0],parts:[waiting]}]}).next.group,"Waiting");
 assert.equal(build(base).next.id,"project:p");
});
test("critical integrity and consumable priorities are preserved",()=>{
 const parts=[{key:"project:p:a",kind:"match",title:"Review matching inventory",detail:"A",rank:81,group:"Review"}];
 const input={...base,projects:[{...base.projects[0],parts}],consumables:[{id:"washer",state:"refill",group:"Execute",rank:92,name:"Washer fluid",location:"Scion",level:"empty",available:1,unit:"each"}]};
 assert.equal(build(input).next.id,"consumable:washer");assert.equal(build({...input,saveError:true}).next.id,"save-error");
});
function projectFixture(){
 const req={id:"r",description:"Alternator",quantity:1,status:"Needs review"},project={id:"p",partRequirements:[req]};
 const app={projectMissionParts,projectRequirementMergePlan:()=>null,projectReceivedReview:()=>[],projectRemainingPart:r=>r.quantity,projectReviewEligible:(p,r)=>r.status==="Needs review",projectReviewStock:()=>[],projectExistingStockCandidates:()=>[],projectReceiptAvailable:p=>p.quantity};
 return {app,project,req};
}
test("project projection prefers receipt then matching stock then review, ignores cancelled and reserved rows",()=>{
 const {app,project,req}=projectFixture();
 assert.equal(app.projectMissionParts(project,null)[0].kind,"review");
 app.projectReviewStock=()=>[{}];assert.equal(app.projectMissionParts(project,null)[0].kind,"match");
 app.projectReceivedReview=()=>[{project,requirement:req,ready:true}];assert.equal(app.projectMissionParts(project,null)[0].kind,"received");
 req.reserved=true;assert.equal(app.projectMissionParts(project,null).length,0);
 req.reserved=false;req.status="Cancelled";assert.equal(app.projectMissionParts(project,null).length,0);
});
test("linked inventory needs sufficient forecast allocation to recommend reservation",()=>{
 const {app,project,req}=projectFixture();req.status="In inventory";req.inventoryId="i";app.inventory=[{id:"i",quantity:1}];
 const row={key:"project:p:r",onHand:1,shortage:0};
 assert.equal(app.projectMissionParts(project,{rows:[row]})[0].kind,"reserve");
 assert.equal(app.projectMissionParts(project,{rows:[{...row,onHand:0,shortage:1}]})[0].kind,"shortage");
});

test("unknown history creates a review action; reviewed skips do not imply a completed service or urgent old work",()=>{
 const p={id:"spark_plugs",vehicleId:"v",serviceName:"Spark Plug Replacement",vehicleName:"Fixture",hasHistory:false,status:"Review",remainingDays:null};
 const review=build({today:"2027-01-02",predictions:[p]});assert.equal(review.next.group,"Review");assert.equal(review.next.target.tab,"maintenance");
 assert.equal(build({today:"2027-01-02",predictions:[{...p,hasReviewedSkip:true,status:"Green"}]}).next,null);
 assert.equal(build({today:"2027-01-02",predictions:[{...p,hasReviewedSkip:true,status:"Red"}]}).next.group,"Execute");
});
