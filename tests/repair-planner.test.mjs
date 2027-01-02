import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const plannerSource=readFileSync(new URL("../public/repair-planner.js",import.meta.url),"utf8");
const garage=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const module={exports:{}};
new Function("module",plannerSource)(module);
const planner=module.exports;
const doc=(id,title,role="component")=>({id,title,role,sourcePath:"/v/0/0/"+id,sourceLabel:"Factory manual #"+id,specs:[]});
const plan={vehicleId:"subaru-crosstrek",sections:["Front Oxygen (A/F) Sensor","Rear Oxygen Sensor"],documents:[doc(7655,"Front Oxygen (A/F) Sensor: Removal"),doc(7656,"Front Oxygen (A/F) Sensor: Installation"),doc(7657,"Front Oxygen (A/F) Sensor: Inspection"),doc(7658,"Rear Oxygen Sensor: Removal"),doc(7659,"Rear Oxygen Sensor: Installation"),doc(7660,"Rear Oxygen Sensor: Inspection"),doc(14661,"Repair Contents: Note: Battery","support"),doc(14687,"Front Under Cover: Removal","support"),doc(14688,"Front Under Cover: Installation","support")]};
test("Subaru oxygen repair phases include shared dependencies and both installation sources",()=>{
 const phases=planner.buildGuidedPhases(plan);
 assert.deepEqual(phases.map(p=>p.id),["scope","readiness","isolate","access","remove","inspect","install","reassemble","verify"]);
 assert.deepEqual(phases.find(p=>p.id==="install").documents.map(d=>d.id),[7656,7659]);
 assert.deepEqual(phases.find(p=>p.id==="reassemble").documents.map(d=>d.id),[14688,14661]);
});
test("missing supporting sources do not produce a prescriptive oxygen sensor sequence",()=>{
 const phases=planner.buildGuidedPhases({...plan,documents:plan.documents.filter(d=>d.id!==14688)});
 assert.ok(phases.some(p=>p.id==="manual-work"));
 assert.ok(!phases.some(p=>p.id==="install"));
});
test("Garage guided phases persist, lock later phases and roll back failed saves",async()=>{
 const code=garage.slice(garage.indexOf("inventoryMatchKey(value) {"),garage.indexOf("guidedRepairProgress(entry) {"));
 const mock={...new Function("window","return ({"+code+"})")({MotorNoteRepairPlanner:planner}),selectedProject:{repairPlan:plan},modals:{},closeProjectDetail(){this.modals.projectDetail=false;},guidedSaving:false,saveToStorage:async()=>true};
 const offlineRefreshes=[];
 // The guided-method fixture excludes the IndexedDB reference helpers; verify the handoff without opening browser storage.
 mock.refreshOfflineFactorySaved=project=>{offlineRefreshes.push(project);};
 mock.openProjectGuided(mock.selectedProject);
 assert.equal(offlineRefreshes.length,1);
 assert.equal(offlineRefreshes[0],mock.selectedProject);
 assert.equal(mock.projectGuidedCanOpen(mock.selectedProject,1),false);
 await mock.completeGuidedPhase();
 assert.equal(mock.guidedPhaseIndex,1);
 assert.equal(mock.projectGuidedDone(mock.selectedProject),1);
 await mock.completeGuidedPhase();
 assert.equal(mock.projectGuidedDone(mock.selectedProject),1);
 assert.match(mock.guidedError,/Confirm all preparation/);
 for(const item of mock.projectReadiness(mock.selectedProject).items)await mock.setProjectReadiness(mock.selectedProject,item.id,true);
 assert.equal(mock.projectReadiness(mock.selectedProject).ready,true);
 mock.saveToStorage=async()=>false;
 await mock.completeGuidedPhase();
 assert.equal(mock.projectGuidedDone(mock.selectedProject),1);
 assert.ok(mock.guidedError);
 mock.selectedProject=JSON.parse(JSON.stringify(mock.selectedProject));
 mock.openProjectGuided(mock.selectedProject);
 assert.equal(offlineRefreshes.length,2);
 assert.equal(offlineRefreshes[1],mock.selectedProject);
 assert.equal(mock.guidedPhaseIndex,1);
});

test("readiness uses explicit checks and missing source documents block completion",async()=>{
 const code=garage.slice(garage.indexOf("inventoryMatchKey(value) {"),garage.indexOf("guidedRepairProgress(entry) {"));
 const mock={...new Function("window","return ({"+code+"})")({MotorNoteRepairPlanner:planner}),saveToStorage:async()=>true};
 const project={repairPlan:{...plan,parts:[{name:"Sensor",relationship:"candidate"}],tools:[{name:"Socket"}],unavailable:[]}};
 assert.equal(mock.projectReadiness(project).ready,false);
 for(const item of mock.projectReadiness(project).items)await mock.setProjectReadiness(project,item.id,true);
 assert.equal(mock.projectReadiness(project).ready,true);
 project.repairPlan.unavailable=[{page:14661}];
 assert.equal(mock.projectReadiness(project).ready,false);
 assert.equal(mock.projectReadiness(project).items.find(i=>i.id==="sources").blocked,true);
});
test("dashboard maintenance indicator reflects overdue and unknown history without expanded cards",()=>{
 const source=garage.slice(garage.indexOf("get predictiveStatus() {"),garage.indexOf("get nextMaintenanceCountdown() {"));
 const get=Object.getOwnPropertyDescriptor(new Function("return ({"+source+"})")(),"predictiveStatus").get;
 assert.equal(get.call({predictiveItems:[]}).label,"No schedules");
 assert.equal(get.call({predictiveItems:[{status:"Green",hasHistory:true}]}).tone,"bg-emerald-400");
 assert.equal(get.call({predictiveItems:[{status:"Red",hasHistory:true},{status:"Review",hasHistory:false}]}).label,"1 overdue · 1 history unconfirmed");
 assert.equal(get.call({predictiveItems:[{status:"Green",hasHistory:false,hasReviewedSkip:true}]}).label,"On track");
 assert.doesNotMatch(garage,/predictiveItems\.slice\(0, 4\)/);
});

test("stock and tool suggestions respect compatibility, reservations and explicit confirmation",async()=>{
 const code=garage.slice(garage.indexOf("inventoryMatchKey(value) {"),garage.indexOf("guidedRepairProgress(entry) {"));
 const mock={...new Function("return ({"+code+"})")(),inventory:[{id:1,description:"Rear Oxygen Sensor",quantity:2,reservedQuantity:1,vehicleCompatibility:"Subaru"},{id:2,description:"Front Oxygen (A/F) Sensor",quantity:2,vehicleCompatibility:"Scion"}],vehicles:[{id:"sub",name:"Subaru"}],toolInventory:[{id:"t",name:"Torque wrench",notes:"5–50 N·m"}],saveToStorage:async()=>true};
 const project={id:"p",vehicleId:"sub",repairPlan:{parts:[{name:"Rear Oxygen Sensor",quantity:1,relationship:"candidate"},{name:"Front Oxygen (A/F) Sensor",quantity:1,relationship:"candidate"}],tools:[{name:"Torque wrench (appropriate range)"}],unavailable:[]}};
 assert.equal(mock.projectReadiness(project).matched,2);
 assert.equal(mock.projectReadiness(project).unmatched,1);
 assert.equal(mock.projectReadiness(project).ready,false);
 assert.equal(mock.projectReadiness(project).items.find(i=>i.id==="part-1").inventoryMatch,false);
 mock.inventory[0].reservedQuantity=2;
 assert.equal(mock.projectReadiness(project).matched,1);
 await mock.addOwnedTool("OBD-II scanner");
 assert.equal(mock.toolInventory.length,2);
 assert.equal(await mock.addOwnedTool("OBD-II scanner"),false);
 mock.saveToStorage=async()=>false;
 await mock.removeOwnedTool("t");
 assert.equal(mock.toolInventory.length,2);
});


test("editing inventory preserves identity and reservations and rolls back failed saves",async()=>{
 const code=garage.slice(garage.indexOf("inventoryCompatibilityOptions() {"),garage.indexOf("async handleFileUpload(event)"));
 const mock={...new Function("return ({"+code+"})")(),inventory:[{id:1,description:"Filter",quantity:4,reservedQuantity:2,unitCost:6,partNumber:"A",vehicleCompatibility:"Scion",custom:"keep"}],projects:[],vehicles:[{name:"Scion"}],modals:{},$nextTick:()=>{},saveToStorage:async()=>true};
 mock.openEditPartModal(mock.inventory[0]);
 mock.newPartForm.quantity=1;
 assert.equal(await mock.saveNewPart(),false);
 mock.newPartForm.quantity=3;mock.newPartForm.unitCost=7;
 assert.equal(await mock.saveNewPart(),true);
 assert.equal(mock.inventory[0].id,1);
 assert.equal(mock.inventory[0].reservedQuantity,2);
 assert.equal(mock.inventory[0].custom,"keep");
 mock.openEditPartModal(mock.inventory[0]);mock.newPartForm.partNumber="B";
 assert.equal(await mock.saveNewPart(),false);
 mock.newPartForm.partNumber="A";mock.newPartForm.quantity=5;mock.saveToStorage=async()=>false;
 assert.equal(await mock.saveNewPart(),false);
 assert.equal(mock.inventory[0].quantity,3);
});
test("owned tool editing keeps its ID and rejects duplicate names",async()=>{
 const code=garage.slice(garage.indexOf("inventoryMatchKey(value) {"),garage.indexOf("guidedRepairProgress(entry) {"));
 const mock={...new Function("return ({"+code+"})")(),toolInventory:[{id:"a",name:"Torque wrench",notes:""},{id:"b",name:"Ratchet",notes:""}],saveToStorage:async()=>true};
 mock.editOwnedTool(mock.toolInventory[0]);mock.toolDraftName="Ratchet";
 assert.equal(await mock.saveOwnedTool(),false);
 mock.toolDraftName="Torque wrench";mock.toolDraftNotes="5–50 N·m";
 assert.equal(await mock.saveOwnedTool(),true);
 assert.equal(mock.toolInventory[0].id,"a");
 assert.equal(mock.toolInventory[0].notes,"5–50 N·m");
 mock.editOwnedTool(mock.toolInventory[0]);mock.toolDraftNotes="changed";mock.saveToStorage=async()=>false;
 assert.equal(await mock.saveOwnedTool(),false);
 assert.equal(mock.toolInventory[0].notes,"5–50 N·m");
});

 test("Scion rear brakes resolve actual operation documents and numbered headings, not ABS diagnostic pages",async()=>{
 const engineModule={exports:{}};new Function("module",readFileSync(new URL("../public/repair-workspace.js",import.meta.url),"utf8"))(engineModule);
 const engine=engineModule.exports,component="Rear Brake Shoe, Wheel Cylinder & Brake Drum",makePage=(title,headings,extra="")=>'<div class="main"><h1>'+title+'</h1><ol class="ARABICNUM">'+headings.map(h=>'<li><span class="clsEmphBOLD">'+h+'</span><ol class="LOWERALPHA"><li>Review source instruction.</li></ol></li>').join("")+'</ol>'+extra+'</div>';
 const fixture={c:[{n:"Brakes",c:[{n:"DTC rear brake",c:[{p:99,n:"Inspection Procedure"}]},{n:component,c:["Components","Disassembly","Inspection","Reassembly"].map((name,i)=>({p:1269+i,n:component+": "+name}))}]}]};
 const html={1269:makePage(component+": Components",[]),1270:makePage(component+": Disassembly",["REMOVE REAR WHEEL","REMOVE REAR BRAKE SHOE"]),1271:makePage(component+": Inspection",["CHECK BRAKE SHOE LINING THICKNESS"]),1272:makePage(component+": Reassembly",["TEMPORARILY TIGHTEN BLEEDER PLUG","INSTALL REAR BRAKE SHOE"],'<a href="../pages/7711.html#Brake%20Fluid/">BLEEDING</a><a href="../pages/7732.html">ADJUSTMENT</a>'),7711:makePage("Brake Fluid: Bleeding",["BLEED AIR FROM BRAKE LINE"]),7732:makePage("Parking Brake System: Adjustment",["ADJUST PARKING BRAKE LEVER TRAVEL"])};
 const fetcher=async url=>url.startsWith("/api/navigation/")?{ok:true,json:async()=>fixture}:{ok:!!html[Number(url.match(/(\d+)\.html$/)?.[1])],text:async()=>html[Number(url.match(/(\d+)\.html$/)?.[1])]};
 const result=await planner.generate({vehicleId:"scion-xb",scope:"Replace rear brakes",fetcher,engine});
 assert.deepEqual(result.documents.map(d=>d.sourceLabel),[1269,1270,1271,1272,7711,7732].map(p=>"Factory manual #"+p));
 assert.equal(result.documents[3].steps.length,2);assert.equal(result.documents[3].steps[0].title,"TEMPORARILY TIGHTEN BLEEDER PLUG");
 assert.ok(result.tasks.some(t=>/Disassembly/.test(t.name)));assert.ok(result.tasks.some(t=>/Reassembly/.test(t.name)));assert.equal(result.unavailable.length,0);
 assert.ok(result.parts.some(p=>p.name==="Rear brake shoe set"&&p.relationship==="candidate"));assert.ok(!result.parts.some(p=>p.relationship==="required"));assert.match(result.limitations[0],/shoe-only/);
 const phases=planner.buildGuidedPhases(result);
 assert.ok(phases.some(p=>p.id==="manual-work"));
 assert.deepEqual(phases.find(p=>p.id==="scope").documents.map(d=>d.sourceLabel),["Factory manual #1269"]);
 assert.deepEqual(phases.find(p=>p.id==="verify").documents.map(d=>d.sourceLabel),["Factory manual #1271"]);
 assert.ok(phases.find(p=>p.id==="readiness").documents.some(d=>d.sourceLabel==="Factory manual #1271"));
 const saved=JSON.parse(JSON.stringify(result));
 assert.equal(planner.buildGuidedPhases(saved)[0].documents[0].sourcePath,"/v/1/0/1269");
 assert.equal(planner.buildGuidedPhases(plan)[0].documents[0].id,7657);
 html[1272]=makePage(component+": Reassembly",["UNRECOGNIZED STEP"]);
 const incomplete=await planner.generate({vehicleId:"scion-xb",scope:"Replace rear brakes",fetcher,engine});assert.ok(incomplete.unavailable.some(x=>x.page===1272));
 });

test("Spark Plug replacement selects actual removal and installation side pages, not inspection references",async()=>{
 const makeSparkPlug=pages=>({n:"Spark Plug",c:[
  {n:"Removal",c:[{n:"RH Side",p:pages[0]},{n:"LH Side",p:pages[1]}]},
  {n:"Installation",c:[{n:"RH Side",p:pages[2]},{n:"LH Side",p:pages[3]}]},
  {n:"Inspection",p:pages[4]}
 ]});
 const tree={c:[
  {n:"Engine Performance",c:[
   {n:"Engine Ignition System",c:[makeSparkPlug([8368,8369,8370,8371,8372])]},
   {n:"Tune-Up",c:[{n:"Engine Ignition System",c:[makeSparkPlug([10492,10493,10494,10495,10496])]}]}
  ]},
  {n:"General Information",c:[{n:"OEM General Information",c:[{n:"General Information & Specifications",c:[{n:"Periodic Maintenance Services",c:[{n:"Spark Plug",c:[{n:"Replacement",p:11945}]}]}]}]}]}
 ]};
 const titles={8368:"Spark Plug: Removal RH Side",8369:"Spark Plug: Removal LH Side",8370:"Spark Plug: Installation RH Side",8371:"Spark Plug: Installation LH Side"};
 const fetcher=async url=>{
  if(url==="/api/navigation/subaru-repair.json")return {ok:true,json:async()=>tree};
  const page=Number(url.match(/(\d+)\.html$/)?.[1]);
  if(!titles[page])return {ok:false,text:async()=>""};
  return {ok:true,text:async()=>`<div class="main"><h1>${titles[page]}</h1><img src="images/G${page}.png"></div>`};
 };
 const engine={
  extractProcedure:html=>({title:html.match(/<h1>(.*?)<\/h1>/)?.[1]||"Manual procedure"}),
  extractFactoryListSteps:()=>[{id:"factory-step-1",number:1,title:"Spark plug operation",detail:"Follow the page-specific factory instruction."}]
 };
 const result=await planner.generate({vehicleId:"subaru-crosstrek",scope:"Spark plug replacement",fetcher,engine});
 assert.deepEqual(result.documents.map(d=>Number(d.sourcePath.split("/").at(-1))),[8368,8369,8370,8371]);
 assert.ok(result.documents.every(d=>d.role==="component"&&d.structuredSteps.length===1));
 assert.ok(result.documents.every(d=>d.pageIllustrations.length===1&&d.pageIllustrations[0].startsWith("images/")));
 assert.deepEqual(planner.resolveSections(tree,"Spark plug inspection")[0].pages.map(p=>p.page),[8372]);
});

test("resolver keeps both explicitly requested front and rear oxygen sensors",()=>{
 const tree={c:["Front Oxygen (A/F) Sensor","Rear Oxygen Sensor"].map(n=>({n,c:[{n:"Removal",p:n.startsWith("Front")?1:2}]}))};
 assert.deepEqual(planner.resolveSections(tree,"Replace front and rear oxygen sensors").map(s=>s.component).sort(),["Front Oxygen (A/F) Sensor","Rear Oxygen Sensor"]);
 assert.deepEqual(planner.resolveSections(tree,"Replace rear oxygen sensor").map(s=>s.component),["Rear Oxygen Sensor"]);
});
test("scope selects diagrams per component without discarding other component inspection",()=>{
 const docs=[doc(1,"A: Components"),doc(2,"A: Inspection"),doc(3,"B: Inspection")];
 assert.deepEqual(planner.buildGuidedPhases({documents:docs})[0].documents.map(d=>d.id),[1,3]);
});
test("generic repair retains disassembly and reassembly and rejects explicit title mismatch",async()=>{
 const tree={c:[{n:"Water Pump",c:[{n:"Water Pump: Components",p:1},{n:"Water Pump: Disassembly",p:2},{n:"Water Pump: Reassembly",p:3},{n:"Water Pump: Inspection",p:4}]}]};
 const titles={1:"Water Pump: Components",2:"Water Pump: Disassembly",3:"Water Pump: Reassembly",4:"Alternator: Inspection"};
 const fetcher=async url=>url.startsWith("/api/navigation/")?{ok:true,json:async()=>tree}:{ok:true,text:async()=>titles[Number(url.match(/(\d+)\.html$/)?.[1])]};
 const engine={extractProcedure:title=>({title}),extractFactoryListSteps:()=>[]};
 const result=await planner.generate({vehicleId:"scion-xb",scope:"Repair water pump",fetcher,engine});
 assert.deepEqual(result.documents.map(d=>d.sourceLabel),["Factory manual #1","Factory manual #2","Factory manual #3"]);
 assert.ok(result.unavailable.some(p=>p.page===4&&/title does not match/.test(p.reason)));
});

test("Scion charging reference discovery uses vehicle navigation and includes connector and circuit pages without unrelated pages",async()=>{
 const tree={c:[{n:"Starting and Charging",c:[{n:"Charging System",c:[{n:"Diagrams",c:[{p:42,n:"Electrical Diagrams"},{p:43,n:"Wiring Color Codes"}]},{p:44,n:"Locations"}]}]},{n:"OEM Connector End Views",c:[{p:45,n:"Generator Connector End View"},{p:46,n:"Radio Connector End View"}]}]};
 const refs=await planner.electricalReferences({vehicleId:"scion-xb",scope:"Alternator replacement",fetcher:async url=>{assert.equal(url,"/api/navigation/scion-repair.json");return {ok:true,json:async()=>tree}}});
 assert.deepEqual(refs.map(r=>r.page).sort(),[42,43,44,45]);assert.ok(refs.every(r=>r.sourcePath.startsWith("/v/1/0/")));
 assert.deepEqual(await planner.electricalReferences({vehicleId:"subaru-crosstrek",scope:"Alternator replacement",fetcher:()=>{throw Error("Unexpected fetch")}}),[]);
 const chargingPlan={vehicleId:"scion-xb",scope:"Alternator replacement",documents:[doc(1,"Generator: Installation"),doc(2,"Generator: Inspection"),doc(3,"Generator: Removal"),doc(4,"Generator: Components")]};
 const phases=planner.buildGuidedPhases(chargingPlan);assert.deepEqual(phases.map(p=>p.id),["scope","readiness","manual-work","verify"]);assert.deepEqual(phases.find(p=>p.id==="manual-work").documents.map(d=>d.id),[4,3,2,1]);
});

test("manual-work presentation groups preserve original source and step identities without changing phase completion",()=>{
 const documents=[{...doc(1,"Generator: Installation"),steps:[{number:1,title:"fixture"}]},doc(2,"Generator: Removal"),doc(3,"Generator: Components"),doc(4,"Drive Belt: Technical Service Bulletins"),doc(5,"Charging system: Electrical Diagrams"),doc(6,"Alternator: Removal and Installation"),doc(7,"General precautions"),doc(8,"Unknown reference")];
 const plan={vehicleId:"scion-xb",scope:"Alternator and drive belt replacement",documents};
 const phase=planner.buildGuidedPhases(plan).find(p=>p.id==="manual-work"),before=JSON.stringify(plan);
 const groups=planner.guidedDocumentGroups(plan,phase);
 assert.deepEqual(groups.map(g=>g.id),["prepare","identify","remove","combined","install","adjust","verify","other"]);
 assert.deepEqual(groups.flatMap(g=>g.documents.map(d=>d.id)).sort(),documents.map(d=>d.id).sort());
 assert.equal(groups.find(g=>g.id==="install").documents[0],documents[0]);assert.equal(JSON.stringify(plan),before);
 assert.deepEqual(planner.buildGuidedPhases(plan).map(p=>p.id),["scope","readiness","manual-work","verify"]);
});

test("guided document navigator retains distinct source identities and order",()=>{
 const first=doc(1,"Generator: Removal"),second=doc(2,"Generator: Installation"),plan={vehicleId:"scion-xb",scope:"Alternator replacement",documents:[second,first,first]};
 const phase=planner.buildGuidedPhases(plan).find(p=>p.id==="manual-work"),rows=planner.guidedDocumentSequence(plan,phase);
 assert.deepEqual(rows.map(r=>r.doc.id),[1,2]);assert.equal(rows[0].doc,first);assert.equal(rows[1].stage,"Installation");
 assert.equal(planner.guidedDocumentSequence(plan,{id:"manual-work",documents:[first,first]}).length,1);
});

test("focused work references omit background pages without changing original phase documents",()=>{
 const documents=[doc(1,"Generator: Components"),doc(2,"Generator: Removal"),doc(3,"Generator: Installation"),doc(4,"Drive Belt: Adjustment"),doc(5,"Drive Belt: Technical Service Bulletins"),doc(6,"Charging system: Electrical Diagrams"),doc(7,"Service Precautions"),doc(8,"Generator: Inspection")];
 const plan={vehicleId:"scion-xb",scope:"Alternator replacement",documents},before=JSON.stringify(plan);
 const phases=planner.buildGuidedPhases(plan),work=phases.find(p=>p.id==="manual-work"),prep=phases.find(p=>p.id==="readiness");
 assert.deepEqual(planner.guidedPrimaryDocumentSequence(plan,work).map(r=>r.doc.id),[2,3,4]);
 assert.deepEqual(planner.guidedPrimaryDocumentSequence(plan,prep).map(r=>r.doc.id),[7]);
 assert.equal(planner.guidedDocumentSequence(plan,work).length,8);
 assert.equal(JSON.stringify(plan),before);
 assert.equal(planner.guidedPrimaryDocumentSequence(plan,{id:"manual-work",documents:[doc(9,"Unknown source")]}).length,1);
 const brake={id:"manual-work",documents:[doc(10,"Rear brake: Disassembly"),doc(11,"Rear brake: Reassembly")]};
 assert.deepEqual(planner.guidedPrimaryDocumentSequence(plan,brake).map(r=>r.doc.id),[10,11]);
});

test("Scion replacement selects exact 1NZ-FE access and bounded plug subsection; repeated inspection aliases are reference-only",async()=>{
 const tree={c:[{n:"Engine Performance",c:[{n:"Ignition System",c:[{n:"Ignition (1NZ-FE)",c:[{n:"Ignition System",c:[{n:"On-Vehicle Inspection",p:3364},{n:"On-Vehicle Inspection",p:12346}]},{n:"Ignition Coil",c:[{n:"Ignition Coil: Removal",p:3366},{n:"Ignition Coil: Installation",p:3367}]}]},{n:"Ignition System - Service Specifications",c:[{n:"Ignition System (1NZ-FE)",c:[{n:"Service Data",p:3368},{n:"Torque Specifications",p:3369}]}]}]}]},{n:"General Information",c:[{n:"Map - Engine Performance & Maintenance",c:[{n:"Spark Plugs",p:3737},{n:"Spark Plugs",p:4851},{n:"Spark Plugs",p:9054},{n:"Spark Plugs",p:9394}]}]}]};
 const page=(title,body)=>'<div class="main"><h1>'+title+'</h1>'+body+'</div>';
 const criteria=page("Spark Plugs","<p>Condition code; replace if damaged. Inspect only.</p>");
 const pages={3364:page("On-Vehicle Inspection",'<ol><li>Diagnostic spark test — NOT replacement</li><li><span class="clsEmphBOLD">INSPECT SPARK PLUG</span><ol class="LOWERALPHA"><li>Using a 16 mm plug wrench, remove the 4 spark plugs.<img src="../images/fixture-remove.gif"></li><li>Clean the old plugs.</li><li>Recommended DENSO K16R-U and NGK BKR5EYA.</li><li>Standard gap 0.7 to 0.8 mm.<img src="../images/fixture-gap.gif"></li><li>Using a 16 mm plug wrench, install the 4 spark plugs. Torque: 18 N*m.</li></ol></li></ol>'),3366:page("Ignition Coil: Removal","Remove 4 ignition coils. <img src='../images/fixture-coil.gif'>"),3367:page("Ignition Coil: Installation","Install 4 ignition coils. Torque 9.0 N*m and cover 7.0 N*m."),3368:page("Service Data","Reference gap."),3369:page("Torque Specifications","Reference torque."),3737:criteria,4851:criteria,9054:criteria,9394:criteria};
 const engine={extractProcedure:html=>({title:/<h1>(.*?)<\/h1>/.exec(html)?.[1],pageText:html.replace(/<[^>]+>/g," ")}),extractFactoryListSteps:html=>[{id:"fixture",number:1,title:"Factory access",detail:html.replace(/<[^>]+>/g," ")}]};
 const generate=async(nav=tree,files=pages)=>planner.generate({vehicleId:"scion-xb",scope:"Spark plug replacement",engine,fetcher:async url=>url==="/api/navigation/scion-repair.json"?{ok:true,json:async()=>nav}:{ok:!!files[/\d+\.html$/.exec(url)?.[0].split(".")[0]],text:async()=>files[/\d+\.html$/.exec(url)?.[0].split(".")[0]]}});
 const p=await generate(),phase=planner.buildGuidedPhases(p).find(x=>x.id==="manual-work"),work=planner.guidedPrimaryDocumentSequence(p,phase);
 assert.deepEqual(work.map(x=>x.doc.sourcePath),["/v/1/0/3366","/v/1/0/3364","/v/1/0/3367"]);
 assert.equal(p.documents.filter(x=>x.title==="Spark Plugs").length,1);assert.equal(p.documents.find(x=>x.title==="Spark Plugs").alternateSources.length,3);
 assert.equal(p.documents.find(x=>x.title==="Spark Plugs").role,"support");assert.equal(p.documents.find(x=>x.title==="Spark Plugs").structuredSteps.length,0);
 const plug=work[1].doc;assert.equal(plug.structuredSteps.length,3);assert.ok(plug.structuredSteps.every(x=>x.source.route===plug.route));assert.ok(!JSON.stringify(plug.structuredSteps).includes("Diagnostic spark test"));assert.equal(plug.pageIllustrations.length,2);
 assert.equal(p.parts[0].quantity,4);assert.ok(p.parts[0].partNumberCandidates.includes("90919-01176"));assert.ok(p.tools.some(t=>t.name.includes("16 mm")));assert.ok(p.tools.some(t=>t.name.includes("10 mm")&&t.source.includes("candidate")));assert.ok(p.specs.some(s=>s.text.includes("18 N·m")));
 const bad=await generate(tree,{...pages,3364:criteria}),badPhase=planner.buildGuidedPhases(bad).find(x=>x.id==="manual-work");assert.match(badPhase.title,/unavailable/i);assert.deepEqual(planner.guidedPrimaryDocumentSequence(bad,badPhase),[]);assert.equal(bad.parts.length,0);
 const criteriaOnly=await generate({c:[tree.c[1]]});assert.equal(criteriaOnly.documents.length,1);assert.equal(criteriaOnly.documents[0].alternateSources.length,3);assert.match(planner.buildGuidedPhases(criteriaOnly).find(x=>x.id==="manual-work").title,/unavailable/i);
 const old={vehicleId:"scion-xb",scope:"Spark plug replacement",documents:[{id:"old",title:"Spark Plugs",role:"component",steps:[{number:1,title:"Condition criteria"}]}]};const oldPhase=planner.buildGuidedPhases(old).find(x=>x.id==="manual-work");assert.match(oldPhase.title,/unavailable/i);assert.deepEqual(planner.guidedPrimaryDocumentSequence(old,oldPhase),[]);await assert.rejects(planner.refreshSavedFactorySteps(old,{engine,fetcher:()=>{throw Error("Old inspection plan must not fetch")}}),/newly reviewed replacement plan/);

 const oldSaved={...old,title:"Spark Plugs Replacement",documents:[3737,4851,9054,9394].map(n=>({id:"factory-1-"+n,title:"Spark Plugs",sourcePath:"/v/1/0/"+n,route:"#/v/1/0/"+n,sourceLabel:"Factory manual #"+n,role:"component",steps:[],structuredSteps:[],pageIllustrations:[]})),parts:[{name:"Spark Plugs",quantity:1,source:"User scope; confirm diagnosis and VIN fitment",relationship:"candidate"}],tools:[],specs:[]};
 const project={id:"saved-project",vehicleId:"scion-xb",status:"Planned",repairPlan:oldSaved,partRequirements:[{id:"saved-project-plan-part-0",description:"Spark Plugs",quantity:1,source:oldSaved.parts[0].source,status:"Needs review"}],guidedExecution:{notes:[{text:"Retain historical notes"}],completed:{scope:"fixture"}},readinessChecks:{scope:true}};
 const original=JSON.stringify(project),fetcher=async url=>url==="/api/navigation/scion-repair.json"?{ok:true,json:async()=>tree}:{ok:!!pages[/\d+\.html$/.exec(url)?.[0].split(".")[0]],text:async()=>pages[/\d+\.html$/.exec(url)?.[0].split(".")[0]]};
 const review=await planner.reviewSparkRegeneration(project,{engine,fetcher,at:"fixture-time"});assert.equal(JSON.stringify(project),original);assert.equal(review.parts[0].quantity,4);assert.equal(review.plan.parts[0].requirementId,project.partRequirements[0].id);assert.deepEqual(review.execution.factoryReconciliationHistory[0].plan,oldSaved);assert.deepEqual(review.execution.notes,project.guidedExecution.notes);
 const used={...project,partRequirements:[{...project.partRequirements[0],used:true,consumedQuantity:1,inventoryId:"stock"}],guidedExecution:{...project.guidedExecution,completed:{scope:"fixture","manual-work":"done"},factoryStepChecks:{one:{title:"Old confirmation"}}}};
 const usedReview=await planner.reviewSparkRegeneration(used,{engine,fetcher});assert.deepEqual(usedReview.parts,used.partRequirements);assert.equal(usedReview.placeholderCorrected,false);assert.equal(usedReview.physicalReview,true);assert.deepEqual(usedReview.execution.factoryReconciliationHistory[0].factoryStepChecks,used.guidedExecution.factoryStepChecks);assert.equal(usedReview.execution.completed["manual-work"],undefined);
 const staleHtml=planner.renderRepairPacketHtml(planner.buildPreparationPacket(oldSaved));assert.match(staleHtml,/OUTDATED SAVED PLAN/);assert.doesNotMatch(staleHtml,/Spark Plugs · 1|Factory manual #4851|Factory manual #9054|Factory manual #9394/);
 const packet=planner.buildPreparationPacket(review.plan),images=Object.fromEntries(packet.references.flatMap(r=>r.figures.map(f=>[JSON.stringify([r.id,f.src]),"data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA=="]))),print=planner.renderRepairPacketHtml(packet,images);
 assert.match(print,/Spark plugs .* · 4/);assert.match(print,/90919-01176/);assert.match(print,/16 mm/);assert.match(print,/18 N·m/);assert.match(print,/data:image\/gif;base64/);assert.doesNotMatch(print,/OUTDATED SAVED PLAN|Diagnostic spark test|Factory manual #4851/);
 await assert.rejects(planner.reviewSparkRegeneration(project,{engine,fetcher:async()=>({ok:false})}),/Source unavailable/);assert.equal(JSON.stringify(project),original);
});
