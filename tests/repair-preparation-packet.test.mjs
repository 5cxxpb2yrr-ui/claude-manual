import test from "node:test";
import assert from "node:assert/strict";
import planner from "../public/repair-planner.js";
const {buildPreparationPacket}=planner;
const doc={id:"d",title:"Rear Oxygen Sensor: Removal",sourceLabel:"Factory fixture",sourcePath:"/v/0/0/123",route:"#/v/0/0/123",role:"component",steps:[{number:1,title:"Fixture operation"}],structuredSteps:[{number:1,title:"Fixture operation",source:{documentId:"d",route:"#/v/0/0/123"},substeps:[{images:["images/fixture.png"]}]}]};
const plan={vehicleId:"subaru-crosstrek",scope:"Rear oxygen sensor fixture",documents:[doc],parts:[{name:"Sensor",relationship:"candidate"},{name:"Material",relationship:"consumable"}],tools:[{name:"Fixture tool"}],specs:[{text:"Fixture torque",source:"Factory fixture",page:123}],warnings:[{text:"Fixture precaution"}]};
test("packet shares evidence without promoting candidates or mutating plan",()=>{
 const before=JSON.stringify(plan),packet=buildPreparationPacket(plan);
 assert.equal(JSON.stringify(plan),before);assert.equal(packet.review,"candidate");assert.equal(packet.executionEnabled,false);
 assert.equal(packet.parts[0].name,"Sensor");assert.equal(packet.materials[0].name,"Material");
 assert.equal(packet.torques[0].executionEnabled,false);assert.equal(packet.references[0].figures[0].src,"images/fixture.png");
 assert.ok(packet.overview.some(p=>p.documents.some(d=>d.steps[0]?.title==="Fixture operation")));
 assert.equal(packet.externalReview.status,"supplemental-review-required");assert.equal(packet.printReview.status,"not-generated");
 packet.parts[0].name="edited";assert.equal(plan.parts[0].name,"Sensor");
});
test("unavailable, mismatched vehicle and missing evidence are explicit",()=>{
 assert.equal(buildPreparationPacket({vehicleId:"unknown"}),null);
 const packet=buildPreparationPacket({...plan,documents:[{...doc,route:"#/v/1/0/123",sourcePath:"/v/1/0/123"}],parts:[],tools:[],specs:[]});
 assert.equal(packet.references.length,0);assert.ok(packet.gaps.length>=5);assert.equal(packet.executionEnabled,false);
});
test("wrong step provenance never supplies figure evidence",()=>{
 const mismatch={...doc,structuredSteps:[{...doc.structuredSteps[0],source:{documentId:"another",route:doc.route}}]};
 const packet=buildPreparationPacket({...plan,documents:[mismatch]});
 assert.equal(packet.references[0].figures.length,0);assert.ok(packet.gaps.some(x=>x.includes("Illustration")));
});

test("curated guide findings are scoped and never become executable requirements",()=>{
 const oxygen=buildPreparationPacket(plan);
 assert.ok(oxygen.externalReview.findings.some(f=>f.title.includes("09-115-24R")));
 assert.ok(oxygen.externalReview.findings.every(f=>f.executionEnabled===false));
 const oil=buildPreparationPacket({...plan,scope:"Engine oil change"});
 assert.ok(oil.externalReview.findings.some(f=>f.kind==="conflict"));
 assert.ok(oil.externalReview.findings.some(f=>f.title.includes("02-189-22")));assert.ok(!oil.externalReview.findings.some(f=>f.title.includes("09-115-24R")));
 assert.equal(buildPreparationPacket({...plan,scope:"CVT oil change"}).externalReview.findings.length,0);
 assert.equal(buildPreparationPacket({...plan,vehicleId:"scion-xb"}).externalReview.findings.length,0);
});
test("print review escapes source text, embeds only raster data and labels unavailable evidence",()=>{
 const packet=buildPreparationPacket({...plan,title:"<script>alert(1)</script>"});
 const html=planner.renderRepairPacketHtml(packet,{[ `["d","images/fixture.png"]` ]:"data:image/png;base64,AAAA"});
 assert.match(html,/REVIEW DRAFT/);assert.match(html,/@page\{size:letter/);
 assert.match(html,/data:image\/png;base64,AAAA/);assert.match(html,/&lt;script&gt;alert/);
 assert.doesNotMatch(html,/<script|src="https?:/i);
 assert.match(html,/09-115-24R/);assert.match(html,/Fixture operation/);
 assert.match(planner.renderRepairPacketHtml(packet,{[ `["d","images/fixture.png"]` ]:"data:image/svg+xml;base64,AAAA"}),/Illustration not embedded/);
});

test("Scion oil mission is vehicle and scope bound, with reference-only specifications and print coverage",()=>{
 const scion={...plan,vehicleId:"scion-xb",scope:"Engine Oil & Filter Replacement",documents:[{...doc,title:"Oil Filter: Replacement",route:"#/v/1/0/123",sourcePath:"/v/1/0/123"}]};
 const packet=buildPreparationPacket(scion);
 assert.equal(packet.jobProfile.executionEnabled,false);
 assert.match(packet.jobProfile.specs.find(s=>s.label==="Oil grade").value,/5W-30/);
 assert.match(packet.jobProfile.specs.find(s=>s.label==="Filter").value,/90915-YZZN1/);
 assert.match(packet.jobProfile.specs.find(s=>s.label==="Drain plug").value,/28 ft-lb/);
 assert.equal(packet.externalReview.findings.length,5);assert.ok(packet.externalReview.findings.some(f=>f.kind==="conflict"&&f.summary.includes("three-quarter")));
 assert.ok(packet.externalReview.findings.every(f=>f.executionEnabled===false));
 assert.match(planner.renderRepairPacketHtml(packet),/Vehicle-specific job review/);
 assert.match(planner.renderRepairPacketHtml(packet),/5W-30/);
 assert.equal(planner.scionOilMissionProfile({...scion,scope:"CVT oil change"}),null);
 assert.equal(planner.scionOilMissionProfile({...scion,vehicleId:"subaru-crosstrek"}),null);
});

test("completed repair print is read-only and preserves recorded dates, mileage, notes and actual consumption",()=>{
 const history={status:"Completed",date:"2026-12-18",mileage:141265,notes:"Recorded inspection & completion",parts:[{description:"Sensor",consumedQuantity:1,unit:"each"}]};
 const project={repairPlan:{...plan,documents:[{...doc,pageIllustrations:["images/page-only.png"]}]},status:"Completed",history};
 const before=JSON.stringify(project);
 const packet=buildPreparationPacket(project.repairPlan,history);
 const html=planner.renderRepairPacketHtml(packet,{});
 assert.equal(JSON.stringify(project),before);
 assert.match(html,/Recorded service history/);assert.match(html,/2026-12-18/);assert.match(html,/141265 mi/);
 assert.match(html,/Recorded inspection &amp; completion/);assert.match(html,/Actual use: 1 each/);
 assert.match(html,/Original page illustration/);assert.match(html,/Illustration not embedded/);
 assert.equal(buildPreparationPacket({...plan,documents:[]},history).history.status,"Completed");
});

test("supplemental outline comparison preserves exact factory evidence and never authorizes work",()=>{
 const scoped={...plan,documents:[{...doc,structuredSteps:[{...doc.structuredSteps[0],detail:"Remove using original fixture guidance"}]}]};
 assert.throws(()=>planner.guideDraftFromOutline("Guide","javascript:alert(1)","Instruction"));
 const draft=planner.guideDraftFromOutline("Synthetic guide","https://example.org/guide","A short summarized tip\nUnmatched tip");
 const factory=planner.guideFactoryRows(scoped);assert.equal(factory.length,1);
 draft.rows[0].factoryKey=factory[0].key;draft.rows[0].status="match";
 assert.throws(()=>planner.reviewedGuideForPlan(scoped,draft,"2026-12-25"),/review note/);
 draft.rows[0].note="Fixture matched source context.";
 const reviewed=planner.reviewedGuideForPlan(scoped,draft,"2026-12-25");
 assert.equal(reviewed.executionEnabled,false);assert.equal(reviewed.rows[1].status,"unresolved");
 assert.equal(planner.guideMatchesPlan(reviewed,scoped),true);
 const revised={...scoped,documents:[{...scoped.documents[0],structuredSteps:[{...scoped.documents[0].structuredSteps[0],detail:"Changed original evidence"}]}]};
 assert.equal(planner.guideMatchesPlan(reviewed,revised),false);
 assert.equal(planner.guideMatchesPlan(reviewed,{...scoped,vehicleId:"scion-xb"}),false);
 const packet=buildPreparationPacket({...scoped,reviewedGuide:reviewed});
 const html=planner.renderRepairPacketHtml(packet);
 assert.match(html,/Technician-reviewed supplemental guide/);assert.match(html,/https:\/\/example.org\/guide/);assert.match(html,/Unmatched tip/);
 assert.match(html,/Factory reference \/v\/0\/0\/123 · step 1/);
 assert.equal((html.match(/1\. Fixture operation/g)||[]).length,1,"Factory step appears exactly once in the printout");
 assert.equal(packet.reviewedGuide.rows[0].factory.label,factory[0].label,"Saved factory reconciliation retains the exact label");
 assert.equal(packet.reviewedGuide.current,true);
 assert.equal(buildPreparationPacket({...revised,reviewedGuide:reviewed}).reviewedGuide.current,false);
});
test("preparation explicitly preserves only paired tool dimensions and current inventory review",()=>{
 const tools=planner.preciseToolEvidence("Use a 10 mm socket and 3/8 in drive ratchet.\nUse extension (6 in).\nTorque 15 N·m.\nCheck 17 mm clearance.", "Factory fixture");
 assert.deepEqual(tools.map(t=>t.name),["10 mm socket","3/8 in drive ratchet","6 in extension"]);
 assert.ok(tools.every(t=>t.evidence&&t.executionEnabled===false));
 const packet=buildPreparationPacket({...plan,tools},null,{items:[{kind:"part",name:"Fixture plug",partNumber:"Q1",quantity:4,inventoryMatch:false,detail:"0 / 4 remaining units matched"}]});
 const html=planner.renderRepairPacketHtml(packet);
 assert.match(html,/Inventory and access review/);assert.match(html,/0 \/ 4 remaining units matched/);assert.match(html,/10 mm socket/);assert.match(html,/3\/8 in drive ratchet/);
});
