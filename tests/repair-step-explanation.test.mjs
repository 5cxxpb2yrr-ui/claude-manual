import test from "node:test";
import assert from "node:assert/strict";
import planner from "../public/repair-planner.js";
const document=(page,role,title,steps)=>{const id="factory-1-"+page,route="#/v/1/0/"+page;return {id,route,sourcePath:route.slice(1),title,sparkOperation:role,role:"component",steps:steps.map(({number,title})=>({number,title})),structuredSteps:steps.map(s=>({...s,source:{documentId:id,route},images:[],substeps:[]}))};};
const access=document(3366,"coil-remove","Ignition Coil: Removal",[{number:2,title:"REMOVE NO. 2 CYLINDER HEAD COVER",detail:"Remove the 4 cap nuts and head cover."}]);
const plugs=document(3364,"plug-excerpt","Spark plug removal and installation — excerpt from On-Vehicle Inspection",[{number:1,title:"Remove four spark plugs",detail:"Using a 16 mm plug wrench remove the 4 spark plugs."},{number:2,title:"Verify new plug gap",detail:"0.7 to 0.8 mm."},{number:3,title:"Install four spark plugs",detail:"Torque: 18 N*m."}]);
const install=document(3367,"coil-install","Ignition Coil: Installation",[{number:1,title:"Install coils",detail:"Fixture."}]);
const plan={vehicleId:"scion-xb",scope:"Spark plug replacement",documents:[access,plugs,install],title:"Spark plugs",parts:[],tools:[],specs:[],unavailable:[]};
test("exact saved cover step gains a read-only, source-linked explanation",()=>{
 const before=JSON.stringify(plan),b=planner.stepEvidenceBrief(plan,access,access.steps[0]);
 assert.equal(b?.title,"Remove the upper plastic engine cover");assert.match(b.tools,/10 mm/);assert.match(b.caution,/unrelated timing-chain/);
 assert.equal(b.executionEnabled,false);assert.equal(b.sources.length,2);assert.equal(JSON.stringify(plan),before);
 const packet=planner.buildPreparationPacket(plan),printed=planner.renderRepairPacketHtml(packet);assert.match(printed,/Remove the upper plastic engine cover/);
 assert.doesNotMatch(printed,/src="https?:/);
});
test("step explanations fail closed for foreign, ambiguous, stale or altered sources",()=>{
 const step=access.steps[0];
 assert.equal(planner.stepEvidenceBrief({...plan,vehicleId:"subaru-crosstrek"},access,step),null);
 assert.equal(planner.stepEvidenceBrief({...plan,documents:[access]},access,step),null);
 assert.equal(planner.stepEvidenceBrief(plan,access,{...step,title:"REMOVE CYLINDER HEAD COVER"}),null);
 let bad={...access,structuredSteps:[{...access.structuredSteps[0],detail:"Remove fixture."}]};
 assert.equal(planner.stepEvidenceBrief({...plan,documents:[bad,plugs,install]},bad,step),null);
 bad={...access,structuredSteps:[{...access.structuredSteps[0],source:{documentId:"foreign",route:access.route}}]};
 assert.equal(planner.stepEvidenceBrief({...plan,documents:[bad,plugs,install]},bad,step),null);
 assert.equal(planner.stepEvidenceBrief(plan,plugs,plugs.steps[1]),null);
 assert.match(planner.stepEvidenceBrief(plan,plugs,plugs.steps[2]).summary,/18 N·m/);
});
test("public guide conflicts are scoped to jobs and never become executable work",()=>{
 const findings=(vehicleId,scope)=>planner.supplementalGuideReview({vehicleId,scope}).findings;
 assert.ok(findings("scion-xb","Alternator replacement").some(f=>f.title.includes("EG031-07")&&!f.executionEnabled));
 assert.ok(findings("scion-xb","Oil change").some(f=>f.kind==="conflict"&&f.summary.includes("17.2 N·m")));
 assert.ok(findings("subaru-crosstrek","Engine oil change").some(f=>f.title.includes("02-189-22")&&f.summary.includes("14 mm")&&f.summary.includes("17 mm")));
 assert.equal(findings("subaru-crosstrek","CVT oil change").length,0);
});
