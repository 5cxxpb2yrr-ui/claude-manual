import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const engine=require("../public/repair-workspace.js"),planner=require("../public/repair-planner.js");
const doc={id:"factory-1-8341",page:8341,route:"#/v/1/0/8341",sourceLabel:"Factory manual #8341"};
test("structured step evidence preserves instruction, source and scoped torque candidates without executable assignments",()=>{
 const html='<ol class="ARABICNUM"><li><span class="clsEmphBOLD">INSTALL GENERATOR</span><p>Tighten bolt A.</p><p>Torque: 18.5 N*m (14 ft.*lbf)</p></li><li><span class="clsEmphBOLD">CONNECT GENERATOR CONNECTOR</span><p>Connect the connector.</p></li></ol>';
 const outline=engine.extractFactoryListSteps(html);
 assert.equal(outline.length,2);
 const rows=planner.structuredFactorySteps(outline,doc,engine);
 assert.equal(rows.length,2);
 assert.equal(rows[0].source.page,8341);
 assert.equal(rows[0].source.route,doc.route);
 assert.equal(rows[0].source.quote,"INSTALL GENERATOR");
 assert.match(rows[0].instruction,/Tighten bolt A/);
 assert.ok(rows[0].torqueCandidates.some(t=>t.value===18.5));
 assert.equal(rows[1].torqueCandidates.length,0);
 assert.notEqual(rows[0].id,rows[1].id);
 assert.ok(rows.every(r=>!r.executionEnabled&&r.review==="candidate"));
 assert.ok(rows[0].torqueCandidates.every(t=>!t.executionEnabled));
});
test("ambiguous repeated factory headings fall back to the full page rather than guessed highlight",()=>{
 const rows=planner.structuredFactorySteps([{id:"a",title:"INSTALL BOLT",number:1},{id:"b",title:"INSTALL BOLT",number:2}],doc,engine);
 assert.ok(rows.every(r=>r.source.matchMode==="full-page"));
 assert.deepEqual(planner.structuredFactorySteps([],doc,engine),[]);
});

test("generator torque groups preserve explicit fastener labels and factory units within a step",()=>{
 const source={...doc,title:"Charging (1NZ-FE): Generator: Installation"};
 const detail="First tighten bolt A, and then tighten bolt B.\nTorque: 18.5 N*m (189 kgf*cm, 14 ft.*lbf) for bolt A\n54 N*m (551 kgf*cm, 40 ft.*lbf) for bolt B";
 const rows=planner.stepTorqueAssociations(detail,source,engine);
 assert.deepEqual(rows.map(r=>[r.association?.fastener,r.values[0].value,r.review]),[["Bolt A",18.5,"source-matched"],["Bolt B",54,"source-matched"]]);
 assert.ok(rows.every(r=>!r.executionEnabled&&r.consistent&&r.source.page===8341));
 const wire=planner.stepTorqueAssociations("Install the generator wire with the nut.\nTorque: 9.8 N*m (100 kgf*cm, 7 ft.*lbf)",source,engine);
 assert.equal(wire[0].association.component,"Generator wire");
 assert.equal(wire[0].review,"source-matched");
 assert.ok(planner.stepTorqueAssociations(detail,{...source,title:"Other procedure"},engine).every(r=>!r.association));
});
test("ambiguous and inconsistent torque evidence is not promoted",()=>{
 const source={...doc,title:"Generator: Installation"};
 const rows=planner.stepTorqueAssociations("Tighten bolt A.\n18.5 N*m for bolt A\n54 N*m for bolt A",source,engine);
 assert.ok(rows.every(r=>r.review==="conflict"&&!r.consistent&&!r.executionEnabled));
 const mixed=planner.stepTorqueAssociations("Tighten bolt A.\n18.5 N*m and 54 N*m for bolt A",source,engine);
 assert.equal(mixed[0].review,"candidate");
 const unlabeled=planner.stepTorqueAssociations("Tighten mounting bolts.\nTorque: 54 N*m",source,engine);
 assert.equal(unlabeled[0].association,null);
});

test("tools and precautions retain only local source evidence and do not become mandatory by mention",()=>{
 const source={...doc,title:"Generator: Installation"};
 const rows=planner.structuredFactorySteps([
 {id:"first",number:1,title:"INSTALL GENERATOR",detail:"Use a torque wrench.\nSST is required only if specified.\nSST Installation\nSST: 09960-10010\nCAUTION: Protect the oil control valve.\nDo not lever against the valve."},
 {id:"second",number:2,title:"CONNECT GENERATOR CONNECTOR",detail:"Connect the generator connector."}],source,engine);
 const resources=rows[0].resources;
 assert.deepEqual(resources.tools.map(t=>t.name),["Torque wrench","09960-10010"]);
 assert.ok(resources.tools.every(t=>!t.required&&t.review==="candidate"&&t.source.page===8341));
 assert.match(resources.precautions[0].text,/Do not lever against the valve/);
 assert.equal(resources.precautions[0].type,"CAUTION");
 assert.deepEqual(rows[1].resources,{tools:[],precautions:[]});
});

test("cross-document comparison keeps original conflicting fastener values and source locations without selecting a winner",()=>{
 const first={...doc,title:"Generator: Installation"},second={...doc,id:"factory-1-8568",page:8568,route:"#/v/1/0/8568",title:"Torque Specifications"};
 first.structuredSteps=planner.structuredFactorySteps([{id:"s",title:"INSTALL GENERATOR",number:1,detail:"First tighten bolt A, then tighten bolt B.\n18.5 N*m for bolt A\n54 N*m for bolt B"}],first,engine);
 second.facts={torqueSpecs:[{association:{component:"Alternator",fastener:"Bolt A",associationSource:"Explicit factory torque label",evidence:"Bolt A specification"},values:[{value:20,unit:"N·m"}],consistent:true,selectable:true},{association:{component:"Generator",fastener:"Bolt B",associationSource:"Explicit factory torque label",evidence:"Bolt B specification"},values:[{value:54,unit:"N·m"}],consistent:true,selectable:true}]};
 const review=planner.reviewCrossDocumentTorque([first,second]);
 assert.equal(review.status,"review-required");
 assert.equal(review.conflicts.length,1);
 assert.deepEqual(review.conflicts[0].values,[18.5,20]);
 assert.deepEqual(review.conflicts[0].sources.map(s=>s.page),[8341,8568]);
 assert.equal(first.structuredSteps[0].torqueAssociations[0].crossDocumentReview,"conflict");
 assert.equal(first.structuredSteps[0].torqueAssociations[1].crossDocumentReview,undefined);
 assert.ok(first.structuredSteps[0].torqueAssociations.every(t=>!t.executionEnabled));
});
test("absence of a cross-document conflict never implies complete coverage",()=>{
 const review=planner.reviewCrossDocumentTorque([{...doc,structuredSteps:[]}]);
 assert.equal(review.status,"partial-coverage");
 assert.equal(review.comparedDocumentCount,0);
 assert.deepEqual(review.conflicts,[]);
 assert.ok(review.limitations.length);
});

test("supplemental reference discovery retains variant warnings and never authorizes supersession",()=>{
 const tree={c:[{n:"Charging System",c:[{n:"Torque Specifications",p:42},{n:"Mechanical Specifications",p:43}]},{n:"Technical Service Bulletins",c:[{n:"Accessory Drive Belts",c:[{n:"Accessory Drive Belt Noise",p:44}]},{n:"Other Variant",c:[{n:"Accessory Drive Belts",c:[{n:"Accessory Drive Belt Noise",p:44}]}]},{n:"Air Conditioning",c:[{n:"Compressor Noise",p:45}]}]}]};
 const review=planner.discoverApplicabilityReferences(tree,"scion-xb","Replace alternator");
 assert.equal(review.status,"review-required");
 assert.deepEqual(review.references.map(r=>r.page),[42,43,44]);
 assert.equal(review.references[2].applicability,"variant-review-required");
 assert.equal(review.references[2].kind,"technical-bulletin");
 assert.equal(review.references[2].route,"#/v/1/0/44");
 assert.ok(review.references.every(r=>!r.executionEnabled&&r.supersedes===null&&r.review==="candidate"));
 assert.deepEqual(planner.discoverApplicabilityReferences(tree,"subaru-crosstrek","Replace alternator").references,[]);
 assert.equal(planner.discoverApplicabilityReferences({c:[]},"scion-xb","Replace alternator").status,"review-required");
});
