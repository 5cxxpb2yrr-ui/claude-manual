import test from "node:test";
import assert from "node:assert/strict";
import {CORPUS_REVISION} from "../public/factory-corpus-adapter.mjs";
import {reconcileFactorySources,reconcileFactoryTorque,reconcileCrossSourceTorque,reconcileFactoryTools,reconcileFactoryMaterials,reconcileFactoryIllustrations,reconcileFactoryReview} from "../public/factory-reconciliation.mjs";

function fixture(vehicle="scion-xb",page=1){
 const id=vehicle+":page:"+page,proc=id+":procedure",a=id+":dom:1",b=id+":dom:2",c=id+":dom:3";
 const candidate={sourceId:id,review:"candidate",executionEnabled:false};
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,id,status:"review-required",executionEnabled:false,
 source:{id,scope:["Synthetic system","Synthetic component"]},
 procedure:{...candidate,id:proc,orderedItems:3,blocks:[{kind:"ordered-list",children:[{kind:"item",id:a,children:[{kind:"ordered-list",children:[{kind:"item",id:b}]}]},{kind:"item",id:c}]}]},
 technicalRecords:[{...candidate,id:id+":tech:1",kind:"tool",procedureId:proc,stepId:b},{...candidate,id:id+":tech:2",kind:"torque",procedureId:proc,stepId:id+":dom:missing"},{...candidate,id:id+":tech:3",kind:"part",procedureId:id+":other",stepId:a}],
 figureTorqueRecords:[{...candidate,id:id+":figure:1",kind:"torque",procedureId:proc,stepId:c}]};
}
for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" preserves nested source order and exact evidence associations",()=>{
  const ref=fixture(vehicle),before=structuredClone(ref),id=ref.id;
  const result=reconcileFactorySources(vehicle,[ref]);
  assert.equal(result.executionEnabled,false);assert.equal(result.status,"review-required");
  assert.deepEqual(result.scopes,[{sourceId:id,path:ref.source.scope}]);
  assert.deepEqual(result.procedures[0].steps.map(s=>[s.id,s.parentStepId,s.sourceOrder,s.evidenceIds]),[
   [id+":dom:1",null,0,[]],[id+":dom:2",id+":dom:1",1,[id+":tech:1"]],[id+":dom:3",null,2,[id+":figure:1"]]]);
  assert.deepEqual(result.unassigned.map(r=>r.recordId),[id+":tech:2",id+":tech:3"]);
  assert.deepEqual(ref,before);
 });
}
test("source order remains local; no cross-page executable sequence",()=>{
 const a=fixture("scion-xb",9),b=fixture("scion-xb",2);
 const r=reconcileFactorySources("scion-xb",[a,b]);
 assert.deepEqual(r.procedures.map(p=>[p.sourceId,p.sequenceStatus,p.steps[0].sourceOrder]),[[a.id,"source-order-only",0],[b.id,"source-order-only",0]]);
 assert.ok(r.blockers.length);
});
test("rejects foreign, stale, duplicate or authorized sources",()=>{
 const a=fixture();
 for(const refs of [[fixture("subaru-crosstrek")],[{...a,corpusRevision:"old"}],[a,a],[{...a,executionEnabled:true}],[{...a,status:"approved"}]]){
  assert.throws(()=>reconcileFactorySources("scion-xb",refs),/Foreign, duplicate or unauthorized/);
 }
 assert.throws(()=>reconcileFactorySources("other",[a]),/Invalid reconciliation scope/);
});
test("rejects foreign, duplicate or executable evidence and duplicate steps",()=>{
 for(const mutation of [
  a=>a.technicalRecords[0].sourceId="subaru-crosstrek:page:1",
  a=>a.technicalRecords[0].executionEnabled=true,
  a=>a.figureTorqueRecords.push(a.technicalRecords[0]),
  a=>a.procedure.blocks[0].children.push({kind:"item",id:a.id+":dom:1"}),
  a=>a.procedure.review="approved"
 ]){
  const a=fixture();mutation(a);
  assert.throws(()=>reconcileFactorySources("scion-xb",[a]),/Invalid candidate|Duplicate or foreign/);
 }
});
test("missing procedures and extracted count mismatches remain unresolved",()=>{
 const a=fixture();a.procedure=null;
 const r=reconcileFactorySources("scion-xb",[a]);
 assert.equal(r.procedures.length,0);assert.equal(r.unassigned.length,4);
 const b=fixture();b.procedure.orderedItems=99;
 assert.ok(reconcileFactorySources("scion-xb",[b]).blockers.some(x=>/item count/.test(x.reason)));
 b.procedure.blocks=[];b.procedure.orderedItems=0;
 assert.ok(reconcileFactorySources("scion-xb",[b]).blockers.some(x=>/No ordered/.test(x.reason)));
});

for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" torque evidence preserves original values, scope, and exact step links",()=>{
  const a=fixture(vehicle),id=a.id;
  Object.assign(a.figureTorqueRecords[0],{values:[{value:15,unit:"N·m"},{value:11.1,unit:"ft·lbf"},{value:153,unit:"kgf·cm"}],fastener:"Synthetic fastener A",applicability:"Synthetic condition A",figure:{caption:"Synthetic diagram"},evidence:"Synthetic evidence"});
  const before=structuredClone(a),r=reconcileFactoryTorque(vehicle,[a]),row=r.rows.find(x=>x.origin==="figure");
  assert.equal(r.status,"review-required");assert.equal(r.executionEnabled,false);
  assert.equal(row.executionEnabled,false);assert.equal(row.sourceId,id);assert.equal(row.stepId,id+":dom:3");assert.equal(row.procedureId,a.procedure.id);
  assert.equal(row.fastener,"Synthetic fastener A");assert.equal(row.applicability,"Synthetic condition A");
  assert.deepEqual(row.values.map(v=>v.original),a.figureTorqueRecords[0].values);
  assert.ok(row.values.every(v=>Math.abs(v.newtonMetres-15)<0.1));
  assert.deepEqual(row.issues,["Original illustration and callout require verification"]);
  assert.deepEqual(row.figure,a.figureTorqueRecords[0].figure);
  assert.deepEqual(a,before);
 });
}
test("unresolved torque identities cannot inherit associations from neighboring records",()=>{
 const a=fixture(),r=reconcileFactoryTorque(a.vehicleId,[a]),row=r.rows.find(x=>x.origin==="technical");
 assert.equal(row.fastener,null);assert.equal(row.applicability,null);assert.equal(row.stepId,null);assert.equal(row.procedureId,null);
 assert.ok(row.issues.includes("Fastener identity unresolved"));assert.ok(row.issues.includes("Applicability unresolved"));assert.ok(row.issues.includes("No exact source procedure and step association"));
 assert.equal(r.rows.length,2);
});
test("torque ranges, stages and numerical differences remain unresolved rather than averaged",()=>{
 const a=fixture(),record=a.technicalRecords[1];
 record.values=[{value:10,unit:"N·m"},{value:20,unit:"N·m"},{value:90,unit:"degree"}];
 const row=reconcileFactoryTorque(a.vehicleId,[a]).rows[0];
 assert.deepEqual(row.values.map(v=>v.newtonMetres),[10,20,null]);
 assert.ok(row.issues.some(x=>x.includes("ranges or stages")));
 assert.ok(row.issues.includes("Unresolved numerical form or unit"));
 assert.equal(row.executionEnabled,false);
});
test("invalid or unsupported numerical forms are preserved but not normalized",()=>{
 const a=fixture(),record=a.technicalRecords[1];
 record.values=[{value:0,unit:"N·m"},{value:-1,unit:"N·m"},{value:"10",unit:"N·m"},{value:10,unit:"unknown"},{value:Infinity,unit:"N·m"},{value:12,unit:"in·lbf"}];
 const row=reconcileFactoryTorque(a.vehicleId,[a]).rows[0];
 assert.deepEqual(row.values.map(v=>v.original),record.values);
 assert.deepEqual(row.values.slice(0,5).map(v=>v.newtonMetres),[null,null,null,null,null]);
 assert.ok(Math.abs(row.values[5].newtonMetres-1.355817948)<1e-9);
});
test("torque reconciliation rejects foreign vehicles and duplicate source records",()=>{
 const a=fixture();
 assert.throws(()=>reconcileFactoryTorque("subaru-crosstrek",[a]),/Foreign/);
 assert.throws(()=>reconcileFactoryTorque(a.vehicleId,[a,a]),/duplicate/);
 a.figureTorqueRecords[0].executionEnabled=true;
 assert.throws(()=>reconcileFactoryTorque(a.vehicleId,[a]),/Invalid candidate evidence/);
});

function crossSourceFixture(vehicle="scion-xb"){
 const procedure=fixture(vehicle,10),specification=fixture(vehicle,20),unrelated=fixture(vehicle,30);
 specification.procedure=null;
 specification.figureTorqueRecords=[];
 specification.technicalRecords=[{sourceId:specification.id,id:specification.id+":tech:torque",review:"candidate",executionEnabled:false,kind:"torque",values:[{value:15,unit:"N·m"}],fastener:"Synthetic fastener",applicability:"Synthetic condition"}];
 procedure.technicalRecords=[];procedure.figureTorqueRecords=[];
 unrelated.technicalRecords=[];unrelated.figureTorqueRecords=[];
 return {procedure,specification,unrelated,refs:[procedure,specification,unrelated]};
}
for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" cross-page torque requires explicit relationship, not shared component scope",()=>{
  const {procedure,specification,refs}=crossSourceFixture(vehicle);
  assert.deepEqual(reconcileCrossSourceTorque(vehicle,refs).rows,[]);
  procedure.references=[{targetId:specification.id,targetExists:true}];
  const before=structuredClone(refs),result=reconcileCrossSourceTorque(vehicle,refs);
  assert.equal(result.status,"review-required");assert.equal(result.executionEnabled,false);
  assert.equal(result.rows.length,1);
  const row=result.rows[0];
  assert.equal(row.sourceId,specification.id);assert.equal(row.recordId,specification.technicalRecords[0].id);
  assert.equal(row.procedureId,procedure.procedure.id);assert.equal(row.stepId,null);
  assert.equal(row.sameScope,true);assert.deepEqual(row.basis,["manual-page-link"]);
  assert.equal(row.fastener,"Synthetic fastener");assert.equal(row.applicability,"Synthetic condition");
  assert.equal(row.status,"review-required");assert.equal(row.executionEnabled,false);
  assert.deepEqual(refs,before);
 });
}
test("reverse links and compiler candidates combine without duplicating associations",()=>{
 const {procedure,specification,refs}=crossSourceFixture(),vehicle=procedure.vehicleId;
 specification.references=[{targetId:procedure.id,targetExists:true}];
 const relationship={sourceId:specification.id,targetId:procedure.id,status:"page-resolved",review:"candidate",executionEnabled:false,candidateProcedureIds:[procedure.procedure.id],operationCandidates:[{procedureId:procedure.procedure.id,executionEnabled:false}]};
 const before=structuredClone(relationship),result=reconcileCrossSourceTorque(vehicle,refs,[relationship,relationship]);
 assert.equal(result.rows.length,1);
 assert.deepEqual(new Set(result.rows[0].basis),new Set(["manual-page-link","compiler-page-link","compiler-procedure-candidate"]));
 assert.equal(result.rows[0].stepId,null);assert.deepEqual(relationship,before);
});
test("explicit compiler procedure candidate can link different scopes but requires review",()=>{
 const {procedure,specification,refs}=crossSourceFixture(),vehicle=procedure.vehicleId;
 specification.source.scope=["Synthetic specifications"];
 specification.technicalRecords[0].fastener=null;
 const result=reconcileCrossSourceTorque(vehicle,refs,[{sourceId:specification.id,review:"candidate",executionEnabled:false,candidateProcedureIds:[procedure.procedure.id]}]);
 assert.equal(result.rows.length,1);const row=result.rows[0];
 assert.deepEqual(row.basis,["compiler-procedure-candidate"]);assert.equal(row.sameScope,false);
 assert.equal(row.fastener,null);assert.equal(row.stepId,null);
 assert.ok(row.issues.includes("Component scope differs or is unresolved"));
 assert.ok(row.issues.includes("Fastener identity unresolved"));
});
test("unresolved links and unrelated unloaded pages cannot create torque associations",()=>{
 const {procedure,specification,refs}=crossSourceFixture(),vehicle=procedure.vehicleId;
 procedure.references=[{targetId:specification.id,targetExists:false},{targetId:vehicle+":page:999",targetExists:true}];
 const relationships=[{sourceId:specification.id,targetId:procedure.id,status:"unresolved",review:"candidate",executionEnabled:false},{sourceId:specification.id,review:"candidate",executionEnabled:false,candidateProcedureIds:[vehicle+":page:999:procedure"]}];
 assert.deepEqual(reconcileCrossSourceTorque(vehicle,refs,relationships).rows,[]);
});
test("cross-source relationships reject unauthorized or foreign identities",()=>{
 const {procedure,specification,refs}=crossSourceFixture(),vehicle=procedure.vehicleId;
 const base={sourceId:specification.id,review:"candidate",executionEnabled:false};
 for(const relation of [{...base,executionEnabled:true},{...base,review:"approved"},{...base,sourceId:"subaru-crosstrek:page:20"},{...base,targetId:"subaru-crosstrek:page:10"},{...base,candidateProcedureIds:["subaru-crosstrek:page:10:procedure"]},{...base,operationCandidates:[{procedureId:procedure.procedure.id,executionEnabled:true}]}]){
  assert.throws(()=>reconcileCrossSourceTorque(vehicle,refs,[relation]),/Invalid candidate relationship|Foreign relationship target|Foreign procedure candidate|Unsafe operation candidate/);
 }
 assert.throws(()=>reconcileCrossSourceTorque(vehicle,[...refs,fixture("subaru-crosstrek")]),/Foreign/);
});

for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" SST exact identity reconciliation retains source and step",()=>{
  const a=fixture(vehicle),record=a.technicalRecords[0];
  record.toolNumbers=["09703-30011","0970330011","09703 30011","499207400","09718-00010"];
  record.evidence="Synthetic tool reference";
  const inventory=[{id:"owned",name:"Synthetic SST",specialToolNumber:"09703-30011",storageLocation:"Fixture drawer"},{id:"nine",name:"Synthetic nine-digit SST",specialToolNumber:"499207400"},{id:"wrong",name:"09718-00010",specialToolNumber:"09718-00011"},{id:"name-only",name:"09718-00010"},{id:"multi",specialToolNumber:"09718-00010 / 09703-30011"}];
  const before=structuredClone({a,inventory}),result=reconcileFactoryTools(vehicle,[a],inventory);
  assert.equal(result.status,"review-required");assert.equal(result.executionEnabled,false);
  assert.equal(result.rows.length,1);const row=result.rows[0];
  assert.equal(row.recordId,record.id);assert.equal(row.sourceId,a.id);assert.equal(row.procedureId,a.procedure.id);assert.equal(row.stepId,record.stepId);
  assert.deepEqual(row.originalNumbers,record.toolNumbers);assert.equal(row.evidence,record.evidence);
  assert.deepEqual(row.tools.map(t=>[t.number,t.inventoryMatches.map(m=>m.id),t.identityStatus]),[["0970330011",["owned"],"exact-number-candidate"],["499207400",["nine"],"exact-number-candidate"],["0971800010",[],"not-recorded"]]);
  assert.ok(row.tools.every(t=>t.accessStatus==="unverified"&&t.substituteApproved===false));
  assert.equal(row.necessity,"unverified");assert.equal(row.executionEnabled,false);
  assert.deepEqual({a,inventory},before);
 });
}
test("SST candidates preserve unresolved numbers and never infer tool identity from descriptions",()=>{
 const a=fixture(),record=a.technicalRecords[0];
 record.toolNumbers=["SST","09703-3001","09703-30011 extra",null];record.stepId=a.id+":missing";
 const row=reconcileFactoryTools(a.vehicleId,[a],[{id:"x",name:"SST",specialToolNumber:"09703-30011"}]).rows[0];
 assert.deepEqual(row.originalNumbers,record.toolNumbers);assert.deepEqual(row.tools,[]);
 assert.equal(row.stepId,null);assert.equal(row.procedureId,null);
 assert.ok(row.issues.includes("No exact SST number extracted"));
 assert.ok(row.issues.includes("Unrecognized tool number format retained for review"));
 assert.ok(row.issues.includes("No exact source procedure and step association"));
});
test("multiple exact owned-tool matches do not establish access or select a preferred tool",()=>{
 const a=fixture();a.technicalRecords[0].toolNumbers=["09703-30011"];
 const inventory=[{id:"a",specialToolNumber:"0970330011",available:true},{id:"b",specialToolNumber:"09703 30011",available:false},{specialToolNumber:"09703-30011"}];
 const tool=reconcileFactoryTools(a.vehicleId,[a],inventory).rows[0].tools[0];
 assert.deepEqual(tool.inventoryMatches.map(x=>x.id),["a","b"]);
 assert.equal(tool.accessStatus,"unverified");assert.equal(tool.substituteApproved,false);
});
test("SST reconciliation rejects foreign or executable evidence and invalid inventory inputs",()=>{
 const a=fixture();
 assert.throws(()=>reconcileFactoryTools("subaru-crosstrek",[a]),/Foreign/);
 assert.throws(()=>reconcileFactoryTools(a.vehicleId,[a],{}),/Invalid tool inventory/);
 a.technicalRecords[0].executionEnabled=true;
 assert.throws(()=>reconcileFactoryTools(a.vehicleId,[a]),/Invalid candidate evidence/);
});

function materialFixture(vehicle="scion-xb"){
 const a=fixture(vehicle),step=a.procedure.blocks[0].children[0].id;
 const candidate={sourceId:a.id,review:"candidate",executionEnabled:false,procedureId:a.procedure.id,stepId:step};
 a.technicalRecords=[
  {...candidate,id:a.id+":material:1",kind:"consumable",mentions:["Synthetic fluid","Synthetic grease (if servicing cylinder)"],quantity:null,applicability:"Conditional service",evidence:"Synthetic materials evidence"},
  {...candidate,id:a.id+":material:2",kind:"replacement-part",mentions:["Synthetic replacement"],quantity:2,applicability:"If damaged",evidence:"Synthetic replacement evidence"},
  {...candidate,id:a.id+":material:3",kind:"replacement-part",mentions:[],quantity:null,stepId:a.id+":missing"}
 ];
 a.figureTorqueRecords=[];
 return a;
}
for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" material reconciliation matches exact existing requirements and compatible stock read-only",()=>{
  const a=materialFixture(vehicle),vehicleName=vehicle==="scion-xb"?"2006 Scion xB":"2019 Subaru Crosstrek Limited",other=vehicle==="scion-xb"?"subaru-crosstrek":"scion-xb";
  const project={vehicleId:vehicle,partRequirements:[
   {id:"fluid",description:" synthetic  FLUID ",status:"Required",inventoryId:"stock-fluid"},
   {id:"replacement",displayDescription:"Synthetic replacement",status:"Ordered"},
   {id:"conditional",description:"Synthetic grease (if servicing cylinder)"},
   {id:"short",description:"Synthetic grease"},
   {id:"used",description:"Synthetic fluid",used:true},
   {id:"installed",description:"Synthetic fluid",status:"Installed"},
   {id:"cancelled",description:"Synthetic fluid",status:"Cancelled"},
   {id:"partial",description:"Synthetic fluid extra"}
  ]};
  const inventory=[
   {id:"stock-fluid",description:"Synthetic fluid",vehicleCompatibility:"Universal",quantity:3,reservedQuantity:2,unit:"L"},
   {id:"vehicle-stock",description:"Synthetic replacement",vehicleCompatibility:vehicleName,vehicleId:vehicle,quantity:4},
   {id:"foreign",description:"Synthetic fluid",vehicleCompatibility:"Universal",vehicleId:other},
   {id:"wrong-compat",description:"Synthetic fluid",vehicleCompatibility:"Other vehicle"},
   {id:"unknown-compat",description:"Synthetic fluid"},
   {id:"conversion",description:"Synthetic fluid",vehicleCompatibility:"Universal",componentConversion:true},
   {id:"partial-stock",description:"Synthetic fluid extra",vehicleCompatibility:"Universal"}
  ];
  const before=structuredClone({a,project,inventory}),result=reconcileFactoryMaterials(vehicle,[a],{project,inventory,vehicleName});
  assert.equal(result.status,"review-required");assert.equal(result.executionEnabled,false);
  assert.equal(result.rows.length,3);
  const [fluid,replacement,unknown]=result.rows;
  assert.equal(fluid.stepId,a.technicalRecords[0].stepId);assert.equal(fluid.procedureId,a.procedure.id);
  assert.equal(fluid.sourceId,a.id);assert.equal(fluid.recordId,a.technicalRecords[0].id);
  assert.deepEqual(fluid.originalMentions,a.technicalRecords[0].mentions);
  assert.deepEqual(fluid.requirements.map(r=>r.id),["fluid","conditional"]);
  assert.deepEqual(fluid.stock.map(p=>p.id),["stock-fluid"]);
  assert.equal(fluid.stock[0].availability,"unverified");assert.equal(fluid.requirements[0].inventoryId,"stock-fluid");
  assert.equal(fluid.sourceQuantity,null);assert.equal(fluid.applicability,"Conditional service");
  assert.ok(fluid.issues.includes("Quantity unresolved"));
  assert.deepEqual(replacement.requirements.map(r=>r.id),["replacement"]);
  assert.deepEqual(replacement.stock.map(p=>p.id),["vehicle-stock"]);
  assert.equal(replacement.sourceQuantity,2);assert.equal(replacement.applicability,"If damaged");
  assert.equal(unknown.stepId,null);assert.equal(unknown.procedureId,null);
  assert.deepEqual(unknown.requirements,[]);assert.deepEqual(unknown.stock,[]);
  assert.ok(unknown.issues.includes("No explicit material name extracted"));
  assert.ok(unknown.issues.includes("No exact source procedure and step association"));
  assert.ok(result.rows.every(r=>r.necessity==="unverified"&&r.executionEnabled===false&&r.status==="review-required"));
  assert.deepEqual({a,project,inventory},before);
 });
}
test("material evidence can be reviewed without a project or inventory",()=>{
 const a=materialFixture(),result=reconcileFactoryMaterials(a.vehicleId,[a]);
 assert.equal(result.rows.length,3);
 assert.ok(result.rows.every(r=>r.requirements.length===0&&r.stock.length===0));
});
test("material reconciliation rejects foreign projects, unauthorized sources and invalid inventory",()=>{
 const a=materialFixture();
 assert.throws(()=>reconcileFactoryMaterials(a.vehicleId,[a],{project:{vehicleId:"subaru-crosstrek"}}),/Foreign or invalid project/);
 assert.throws(()=>reconcileFactoryMaterials(a.vehicleId,[a],{project:{vehicleId:a.vehicleId,partRequirements:{}}}),/Foreign or invalid project/);
 assert.throws(()=>reconcileFactoryMaterials(a.vehicleId,[a],{inventory:{}}),/Invalid material inventory/);
 assert.throws(()=>reconcileFactoryMaterials("subaru-crosstrek",[a]),/Foreign/);
 a.technicalRecords[0].executionEnabled=true;
 assert.throws(()=>reconcileFactoryMaterials(a.vehicleId,[a]),/Invalid candidate evidence/);
});

function illustrationFixture(vehicle="scion-xb"){
 const a=fixture(vehicle),id=a.id,proc=a.procedure.id;
 const first=id+":dom:1",last=id+":dom:3";
 a.diagrams=[
  {id:id+":diagram:1",label:"Synthetic shared diagram",assetExists:true,url:"/synthetic/diagram.png"},
  {id:id+":diagram:2",label:"Synthetic missing asset",assetExists:false,url:null},
  {id:id+":diagram:3",label:"Synthetic unassigned diagram",assetExists:true,url:"/synthetic/unassigned.png"}
 ];
 const link=(diagramId,stepId)=>({kind:"procedure-illustration",sourceId:id,review:"candidate",executionEnabled:false,procedureId:proc,stepId,diagramId});
 a.illustrationRelationships=[link(a.diagrams[0].id,last),link(a.diagrams[0].id,first),link(a.diagrams[0].id,first),link(a.diagrams[1].id,last),link(a.diagrams[2].id,id+":missing"),link(id+":diagram:missing",first)];
 Object.assign(a.figureTorqueRecords[0],{diagramId:a.diagrams[0].id,figure:{caption:"Synthetic figure",callout:"A"},evidence:"Synthetic figure torque evidence"});
 return a;
}
for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" illustration reconciliation preserves exact shared step associations and missing assets",()=>{
  const a=illustrationFixture(vehicle),before=structuredClone(a),r=reconcileFactoryIllustrations(vehicle,[a]);
  assert.equal(r.status,"review-required");assert.equal(r.executionEnabled,false);
  assert.equal(r.rows.length,3);assert.equal(r.unresolved.length,2);
  const [shared,missing,unassigned]=r.rows;
  assert.deepEqual(shared.stepIds,[a.id+":dom:1",a.id+":dom:3"]);
  assert.equal(shared.procedureId,a.procedure.id);assert.equal(shared.sourceId,a.id);
  assert.deepEqual(shared.diagram,a.diagrams[0]);
  assert.deepEqual(missing.stepIds,[a.id+":dom:3"]);
  assert.ok(missing.issues.includes("Illustration asset unavailable; consult original source"));
  assert.deepEqual(unassigned.stepIds,[]);assert.equal(unassigned.procedureId,null);
  assert.ok(unassigned.issues.includes("No exact procedure step association"));
  assert.ok(r.rows.every(row=>row.executionEnabled===false&&row.status==="review-required"));
  const figure=r.figureEvidence[0];
  assert.equal(figure.diagramId,a.diagrams[0].id);assert.equal(figure.stepId,a.id+":dom:3");
  assert.deepEqual(figure.figure,a.figureTorqueRecords[0].figure);
  assert.ok(figure.issues.includes("Original figure and torque callout require verification"));
  assert.equal(figure.executionEnabled,false);assert.deepEqual(a,before);
 });
}
test("figure locators do not imply diagram or step identities",()=>{
 const a=illustrationFixture();
 delete a.figureTorqueRecords[0].diagramId;
 a.figureTorqueRecords[0].stepId=a.id+":missing";
 const r=reconcileFactoryIllustrations(a.vehicleId,[a]),figure=r.figureEvidence[0];
 assert.equal(figure.diagramId,null);assert.equal(figure.stepId,null);assert.equal(figure.procedureId,null);
 assert.deepEqual(figure.figure,a.figureTorqueRecords[0].figure);
 assert.ok(figure.issues.includes("No explicit local diagram association"));
});
test("illustrations cannot be associated through foreign procedure or diagram IDs",()=>{
 const a=illustrationFixture(),b=illustrationFixture();
 b.id=b.vehicleId+":page:2";
 const rel=a.illustrationRelationships[0];
 a.illustrationRelationships=[{...rel,procedureId:b.id+":procedure"},{...rel,diagramId:b.id+":diagram:1"}];
 const r=reconcileFactoryIllustrations(a.vehicleId,[a]);
 assert.equal(r.unresolved.length,2);assert.ok(r.rows.every(row=>row.stepIds.length===0));
});
test("illustration reconciliation rejects duplicate diagrams and unsafe relationships",()=>{
 for(const mutate of [
  a=>a.diagrams.push(a.diagrams[0]),
  a=>a.illustrationRelationships[0].sourceId="subaru-crosstrek:page:1",
  a=>a.illustrationRelationships[0].executionEnabled=true,
  a=>a.illustrationRelationships[0].review="approved"
 ]){
  const a=illustrationFixture();mutate(a);
  assert.throws(()=>reconcileFactoryIllustrations(a.vehicleId,[a]),/Invalid or duplicate diagram|Invalid illustration relationship/);
 }
 const a=illustrationFixture();
 assert.throws(()=>reconcileFactoryIllustrations("subaru-crosstrek",[a]),/Foreign/);
});

function conflictFixture(vehicle="scion-xb"){
 const {procedure,specification,refs}=crossSourceFixture(vehicle);
 const local={...structuredClone(specification.technicalRecords[0]),id:procedure.id+":tech:local-torque",sourceId:procedure.id,procedureId:procedure.procedure.id,stepId:procedure.id+":dom:1",values:[{value:25,unit:"N·m"}]};
 procedure.technicalRecords=[local];
 procedure.references=[{targetId:specification.id,targetExists:true}];
 return {procedure,specification,refs,local};
}
for(const vehicle of ["scion-xb","subaru-crosstrek"]){
 test(vehicle+" unified review flags related scalar torque discrepancies without selecting a value",()=>{
  const {procedure,specification,refs,local}=conflictFixture(vehicle),before=structuredClone(refs);
  const report=reconcileFactoryReview(vehicle,refs);
  assert.equal(report.sourceCount,3);assert.equal(report.executionEnabled,false);assert.equal(report.status,"review-required");
  const conflicts=report.findings.filter(x=>x.code==="potential-value-conflict");
  assert.equal(conflicts.length,1);
  assert.deepEqual(conflicts[0].locations.map(x=>x.recordId),[local.id,specification.technicalRecords[0].id]);
  assert.ok(report.findings.every(x=>x.executionEnabled===false&&x.status==="review-required"));
  assert.equal(report.torque.rows.length,2);
  assert.equal(report.crossSourceTorque.rows.length,1);
  assert.deepEqual(refs,before);
 });
}
test("equivalent alternate units do not create scalar conflicts",()=>{
 const {procedure,specification,refs,local}=conflictFixture();
 local.values=[{value:15,unit:"N·m"},{value:11.1,unit:"ft·lbf"}];
 const report=reconcileFactoryReview(procedure.vehicleId,refs);
 assert.equal(report.findings.filter(x=>x.code==="potential-value-conflict").length,0);
});
test("different applicability, missing identities, unrelated scopes and unlinked procedures do not produce scalar conflicts",()=>{
 for(const mutate of [
  x=>x.local.applicability="Different condition",
  x=>x.local.fastener=null,
  x=>x.specification.source.scope=["Different component"],
  x=>x.procedure.references=[],
  x=>x.local.values=[{value:25,unit:"N·m"},{value:90,unit:"degree"}]
 ]){
  const x=conflictFixture();mutate(x);
  const report=reconcileFactoryReview(x.procedure.vehicleId,x.refs);
  assert.equal(report.findings.filter(f=>f.code==="potential-value-conflict").length,0);
  assert.equal(report.executionEnabled,false);
 }
});
test("distinct repair steps are not treated as the same tightening operation",()=>{
 const {procedure,refs,local}=conflictFixture();
 procedure.references=[];
 procedure.technicalRecords.push({...local,id:procedure.id+":tech:other-step",stepId:procedure.id+":dom:3",values:[{value:15,unit:"N·m"}]});
 const report=reconcileFactoryReview(procedure.vehicleId,refs);
 assert.equal(report.findings.filter(x=>x.code==="potential-value-conflict").length,0);
});
test("unified report preserves missing coverage and category-specific findings",()=>{
 const empty=reconcileFactoryReview("scion-xb",[]);
 assert.ok(empty.findings.some(x=>x.code==="no-sources"));
 assert.ok(empty.findings.some(x=>x.code==="no-procedures"));
 const a=illustrationFixture(),material=materialFixture("scion-xb");
 // Use one source identity and unique record IDs for the mixed evidence fixture.
 a.technicalRecords.push(...material.technicalRecords);
 const report=reconcileFactoryReview(a.vehicleId,[a]);
 for(const category of ["procedure","torque","tools","materials","illustrations","figure-torque"]){
  assert.ok(report.findings.some(x=>x.category===category),category);
 }
 assert.ok(report.findings.some(x=>x.code==="unresolved-relationship"));
 assert.ok(report.findings.some(x=>x.reason==="Quantity unresolved"));
 assert.equal(report.executionEnabled,false);
});
test("unified review refuses foreign project and unauthorized relationship inputs",()=>{
 const {procedure,specification,refs}=conflictFixture();
 assert.throws(()=>reconcileFactoryReview(procedure.vehicleId,refs,{project:{vehicleId:"subaru-crosstrek"}}),/Foreign or invalid project/);
 assert.throws(()=>reconcileFactoryReview(procedure.vehicleId,refs,{relationships:[{sourceId:specification.id,review:"approved",executionEnabled:true}]}),/Invalid candidate relationship/);
});

test("unified review flags missing linked sources without claiming completeness",()=>{
 const {procedure,specification,refs}=conflictFixture();
 const report=reconcileFactoryReview(procedure.vehicleId,[procedure]);
 const missing=report.findings.filter(x=>x.code==="linked-source-not-reviewed");
 assert.equal(missing.length,1);
 assert.deepEqual(missing[0].locations.map(x=>x.sourceId),[procedure.id,specification.id]);
 assert.equal(missing[0].executionEnabled,false);
 assert.equal(reconcileFactoryReview(procedure.vehicleId,refs).findings.filter(x=>x.code==="linked-source-not-reviewed").length,0);
});
test("equivalent cross-source torque evidence is flagged but never collapsed or approved",()=>{
 const {procedure,specification,refs,local}=conflictFixture();
 local.values=structuredClone(specification.technicalRecords[0].values);
 const before=structuredClone(refs);
 const report=reconcileFactoryReview(procedure.vehicleId,refs);
 const repeated=report.findings.filter(x=>x.code==="potential-duplicate-evidence");
 assert.equal(repeated.length,1);
 assert.deepEqual(repeated[0].locations.map(x=>x.recordId),[local.id,specification.technicalRecords[0].id]);
 assert.equal(report.torque.rows.length,2);
 assert.equal(repeated[0].executionEnabled,false);
 assert.deepEqual(refs,before);
});
