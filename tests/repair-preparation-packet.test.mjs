import test from "node:test";
import assert from "node:assert/strict";
import planner from "../public/repair-planner.js";
const {buildPreparationPacket}=planner;
const doc={id:"d",title:"Rear Oxygen Sensor: Removal",sourceLabel:"Factory fixture",sourcePath:"/v/0/0/123",route:"#/v/0/0/123",role:"component",steps:[{number:1,title:"Fixture operation"}],structuredSteps:[{title:"Fixture operation",source:{documentId:"d",route:"#/v/0/0/123"},substeps:[{images:["images/fixture.png"]}]}]};
const plan={vehicleId:"subaru-crosstrek",scope:"Rear oxygen sensor fixture",documents:[doc],parts:[{name:"Sensor",relationship:"candidate"},{name:"Material",relationship:"consumable"}],tools:[{name:"Fixture tool"}],specs:[{text:"Fixture torque",source:"Factory fixture",page:123}],warnings:[{text:"Fixture precaution"}]};
test("packet shares evidence without promoting candidates or mutating plan",()=>{
 const before=JSON.stringify(plan),packet=buildPreparationPacket(plan);
 assert.equal(JSON.stringify(plan),before);assert.equal(packet.review,"candidate");assert.equal(packet.executionEnabled,false);
 assert.equal(packet.parts[0].name,"Sensor");assert.equal(packet.materials[0].name,"Material");
 assert.equal(packet.torques[0].executionEnabled,false);assert.equal(packet.references[0].figures[0].src,"images/fixture.png");
 assert.ok(packet.overview.some(p=>p.documents.some(d=>d.steps[0]?.title==="Fixture operation")));
 assert.equal(packet.externalReview.status,"not-reviewed");assert.equal(packet.printReview.status,"not-generated");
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
