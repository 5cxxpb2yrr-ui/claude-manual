import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const html=fs.readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("                    resetFactoryReference(){"),end=html.indexOf("\t\t\t\t\tguidedRepairRoute(entry)",start);
const methods=vm.runInNewContext("({"+html.slice(start,end)+"})");
function fixture(){return {...methods,manualLibrary:{vehicles:{"scion-xb":{idx:1},"subaru-crosstrek":{idx:0}}},guidedRepairEntries:p=>p.procedures||[],guidedRepairRoute:e=>e.route||"",selectedProject:{vehicleId:"scion-xb"},factoryReferenceRun:0};}
test("factory evidence panel remains in existing Manual tab and uses text bindings",()=>{
 const manualStart=html.indexOf('<section data-project-view="manual"');
 const manualEnd=html.indexOf('<section data-project-view="parts"',manualStart);
 assert.ok(manualStart>=0&&manualEnd>manualStart,"Manual tab bounds");
 const manual=html.slice(manualStart,manualEnd);
 const panelStart=manual.indexOf("data-factory-intelligence"),navigationStart=manual.indexOf("data-project-manual-navigation");
 assert.ok(navigationStart>=0&&panelStart>navigationStart,"Manual navigation precedes technical evidence");
 const panel=manual.slice(panelStart);
 assert.match(panel,/Review required/);assert.match(panel,/x-text="record.evidence"/);assert.doesNotMatch(panel,/x-html|saveToStorage|completeGuidedPhase/);
 assert.match(html,/openProjectDetail\(proj\) \{\s*this.releaseGuidedOfflineFigureUrls\(\);\s*this.projectDetailView = 'overview';\s*this.resetFactoryReference\(\)/);
 assert.match(manual,/data-factory-intelligence/);assert.match(manual,/open source \/ cart/);assert.match(manual,/Attached repair procedures/);
});
test("project source selection is exact, vehicle-isolated and deduplicated",()=>{
 const a=fixture(),p={vehicleId:"scion-xb",procedures:[{route:"#/v/1/0/1270",title:"Example"},{route:"#/v/0/0/1270"},{route:"#/v/1/1/1270"}],repairPlan:{documents:[{route:"#/v/1/0/1270"},{route:"#/v/1/0/1272"}]}};
 assert.equal(JSON.stringify(a.factoryProjectSources(p).map(x=>x.id)),JSON.stringify(["scion-xb:page:1270","scion-xb:page:1272"]));
 assert.equal(a.factoryRelatedSourceUrl("subaru-crosstrek:page:1","scion-xb"),null);
 assert.match(a.factoryRelatedSourceUrl("scion-xb:page:1270","scion-xb"),/\/pages\/1270.html$/);
});
test("opening another project invalidates prior reference requests",()=>{
 const a=fixture();a.factoryReference={id:"old"};a.factoryRelationships=[{}];a.resetFactoryReference();
 assert.equal(a.factoryReferenceRun,1);assert.equal(a.factoryReference,null);assert.equal(a.factoryRelationships.length,0);
});

test("guided phase only exposes exact phase documents and exact step containment",()=>{
 const a=fixture(),p={vehicleId:"scion-xb"};
 const phase={documents:[{route:"#/v/1/0/1270"},{route:"#/v/0/0/1270"},{route:"#/v/1/0/1270"}]};
 assert.equal(JSON.stringify(a.factoryPhaseSources(p,phase).map(s=>s.id)),JSON.stringify(["scion-xb:page:1270"]));
 const id="scion-xb:page:1270",proc=id+":procedure",step=id+":dom:0.0";
 const ref={id,procedure:{id:proc,blocks:[{kind:"ordered-list",children:[{kind:"item",id:step,children:[{kind:"text",text:"Fixture"}]}]}]},technicalRecords:[{id:"linked",sourceId:id,procedureId:proc,stepId:step,review:"candidate",executionEnabled:false},{id:"unassigned",sourceId:id,stepId:null,review:"candidate",executionEnabled:false},{id:"different",sourceId:id,procedureId:proc,stepId:"other",review:"candidate",executionEnabled:false}],illustrationRelationships:[{kind:"procedure-illustration",sourceId:id,procedureId:proc,stepId:step,diagramId:"diagram",review:"candidate",executionEnabled:false}],diagrams:[{id:"diagram"},{id:"other"}]};
 assert.equal(JSON.stringify(a.factoryStepEvidence(ref,step).map(r=>r.id)),JSON.stringify(["linked"]));
 assert.equal(JSON.stringify(a.factoryUnassignedEvidence(ref).map(r=>r.id)),JSON.stringify(["unassigned","different"]));
 assert.equal(JSON.stringify(a.factoryStepDiagrams(ref,step).map(d=>d.id)),JSON.stringify(["diagram"]));
});
test("guided structured evidence is read-only and separate from execution",()=>{
 const panelStart=html.indexOf("data-guided-factory-evidence"),panelEnd=html.indexOf("</section>",panelStart);
 assert.ok(panelStart>html.indexOf("data-guided-docs")&&panelEnd>panelStart,"Advanced review follows the guided instructions");
 const panel=html.slice(panelStart,panelEnd);
 assert.match(panel,/Preparation evidence/);assert.match(panel,/source containment only/);assert.match(panel,/Unassigned technical evidence/);
 assert.doesNotMatch(panel,/x-html|saveToStorage|completeGuidedPhase|recordGuidedDocumentStep|setProjectReadiness/);
 assert.match(html,/resetGuidedDraft\(\)\{this.resetFactoryReference\?\.\(\)/);
});

test("factory material reconciliation is read-only, uses exact material mentions and preserves conditional scope",()=>{
 const a=fixture(),id="scion-xb:page:1270";
 const record={id:id+":technical:1",sourceId:id,kind:"consumable",review:"candidate",executionEnabled:false,mentions:["Lithium soap base glycol grease"]};
 const ref={id,vehicleId:"scion-xb",executionEnabled:false,technicalRecords:[record]};
 const p={id:"p",vehicleId:"scion-xb",partRequirements:[{id:"r",description:"Lithium soap base glycol grease (if servicing wheel cylinder)",status:"Needs review"},{id:"g",description:"Grease",status:"Required"},{id:"dismissed",description:"Lithium soap base glycol grease",status:"Cancelled"}]};
 a.vehicles=[{id:p.vehicleId,name:"Scion"}];a.inventory=[{id:"s",description:"Lithium soap base glycol grease",vehicleCompatibility:"Universal",unit:"oz",quantity:4},{id:"wrong",description:"Lithium soap base glycol grease",vehicleCompatibility:"Subaru",quantity:9}];a.projectReceiptAvailable=x=>x.quantity;
 const before=JSON.stringify({p,stock:a.inventory}),out=a.factoryMaterialReconciliation(p,ref,record);
 assert.equal(JSON.stringify(out.requirements.map(r=>r.id)),JSON.stringify(["r"]));assert.equal(JSON.stringify(out.stock.map(r=>r.id)),JSON.stringify(["s"]));
 assert.equal(out.stock[0].unit,"oz");assert.equal(JSON.stringify({p,stock:a.inventory}),before);
 assert.equal(a.factoryMaterialReconciliation({...p,vehicleId:"subaru-crosstrek"},ref,record).requirements.length,0);
});
test("replacement language without a named part only proposes same-source existing requirements",()=>{
 const a=fixture(),id="scion-xb:page:1270",record={id:id+":technical:0",sourceId:id,kind:"replacement-part",review:"candidate",executionEnabled:false,evidence:"Replace if necessary"};
 const ref={id,vehicleId:"scion-xb",executionEnabled:false,technicalRecords:[record]};
 const p={vehicleId:"scion-xb",repairPlan:{documents:[{route:"#/v/1/0/1270",sourceLabel:"Factory #1270"}]},partRequirements:[{id:"one",description:"Shoe",source:"Factory #1270"},{id:"two",description:"Drum",source:"Factory #1272"}]};
 const out=a.factoryMaterialReconciliation(p,ref,record);assert.equal(out.mentions.length,0);assert.equal(out.requirements.length,1);assert.equal(out.requirements[0].id,"one");assert.match(out.requirements[0].reason,/verify identity/);
});

test("diagnostic branch selection is transient and next-step navigation uses only exact source step IDs",()=>{
 const a=fixture(),id="scion-xb:page:1270",step=id+":dom:0.1",d1={id:id+":d1",stepId:id+":dom:0.0",review:"candidate",branches:[{label:"yes",evidence:"YES: Go to next step",candidateNextStepId:step},{label:"no",evidence:"NO: See source",references:[{targetId:"scion-xb:page:1272",targetExists:true,anchor:"test 1"},{targetId:"subaru-crosstrek:page:1272",targetExists:true},{targetId:"scion-xb:page:1273",targetExists:false}]}]},d2={id:id+":d2",stepId:step,review:"candidate",branches:[{label:"ok",evidence:"OK"}]};
 const ref={id,vehicleId:"scion-xb",executionEnabled:false,diagnostic:{sourceId:id,review:"candidate",executionEnabled:false,decisions:[d1,d2]},procedure:{blocks:[{kind:"ordered-list",children:[{kind:"item",id:step,children:[{kind:"text",text:"Review the next factory test"}]}]}]}};
 a.factoryReference=ref;const before=JSON.stringify(ref);
 assert.equal(a.factoryDiagnosticDecision(ref).id,d1.id);assert.equal(a.factoryDiagnosticBranch(ref),null);
 a.selectFactoryDiagnosticBranch(ref,d1.id,0);assert.equal(a.factoryDiagnosticNext(ref).decisionId,d2.id);
 a.selectFactoryDiagnosticDecision(ref,d2.id);assert.equal(a.factoryDiagnosticBranch(ref),null);
 a.selectFactoryDiagnosticDecision(ref,d1.id);a.selectFactoryDiagnosticBranch(ref,d1.id,1);
 const links=a.factoryDiagnosticLinks(ref,a.factoryDiagnosticBranch(ref).references);
 assert.equal(links.length,1);assert.match(links[0].url,/1272\.html#test%201$/);
 assert.equal(a.factoryDiagnosticNext(ref),null);assert.equal(JSON.stringify(ref),before);
 a.resetFactoryReference();assert.equal(a.factoryDiagnosticSelection.branchIndex,-1);
});
test("diagnostic selection rejects foreign, unreviewed and stale reference data",()=>{
 const a=fixture(),id="scion-xb:page:1270",d={id:id+":d",review:"candidate",branches:[{label:"yes"}]},ref={id,vehicleId:"scion-xb",executionEnabled:false,diagnostic:{sourceId:id,review:"candidate",executionEnabled:false,decisions:[d,{...d,id:"subaru-crosstrek:page:1270:d"}]}};
 a.factoryReference=ref;a.factoryDiagnosticSelection={decisionId:"",branchIndex:-1};
 assert.equal(a.factoryDiagnosticDecisions(ref).length,1);a.selectFactoryDiagnosticBranch({...ref},d.id,0);assert.equal(a.factoryDiagnosticBranch(ref),null);
 assert.equal(a.factoryDiagnosticDecisions({...ref,executionEnabled:true}).length,0);
});

test("factory SST reconciliation uses exact stored tool numbers and refuses foreign or detached evidence",()=>{
 const a=fixture(),id="scion-xb:page:1270",p={id:"project",vehicleId:"scion-xb"};
 const record={id:id+":technical:1",kind:"tool",sourceId:id,review:"candidate",executionEnabled:false,toolNumbers:["09703-30011","09718-00010","0970330011"]};
 const ref={id,vehicleId:p.vehicleId,executionEnabled:false,technicalRecords:[record]};
 const begin=html.indexOf(" factoryToolNumbers(value){"),finish=html.indexOf(" preparationToolCoverage(tool,project){",begin);
 Object.assign(a,vm.runInNewContext("({"+html.slice(begin,finish)+"})"));
 a.inventoryMatchKey=v=>String(v).toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
 a.toolAvailability=t=>({available:t.id==="exact",label:t.id==="exact"?"Available":"Unavailable"});
 a.toolInventory=[{id:"exact",name:"Fixture puller",specialToolNumber:"09703-30011",storageLocation:"Drawer"},{id:"borrowed",name:"Fixture spare",specialToolNumber:"0970330011"},{id:"name-only",name:"09718-00010"},{id:"near",name:"Other",specialToolNumber:"09718-00011"},{id:"ambiguous",name:"Set",specialToolNumber:"09703-30011 09718-00010"}];
 const before=JSON.stringify(a.toolInventory),rows=a.factoryReferenceToolRows(p,ref,record);
 assert.equal(JSON.stringify(rows.map(r=>r.number)),JSON.stringify(["0970330011","0971800010"]));
 assert.equal(JSON.stringify(rows[0].matches.map(t=>t.id)),JSON.stringify(["exact","borrowed"]));
 assert.equal(rows[0].available.length,1);assert.match(rows[0].detail,/Drawer/);
 assert.equal(rows[1].matches.length,0);assert.match(rows[1].detail,/No exact SST number recorded/);
 assert.equal(a.factoryReferenceToolRows(p,ref,{...record}).length,0);
 assert.equal(a.factoryReferenceToolRows({...p,vehicleId:"subaru-crosstrek"},ref,record).length,0);
 assert.equal(a.factoryReferenceToolRows(p,{...ref,executionEnabled:true},record).length,0);
 assert.equal(JSON.stringify(a.toolInventory),before);
});

test("torque review binds exact phase source and ordered step without inventing fastener or conditions",()=>{
 const a=fixture(),id="scion-xb:page:1270",proc=id+":procedure",step=id+":dom:0.0",p={id:"p",vehicleId:"scion-xb"};
 const doc={id:"d",title:"Synthetic reference",sourceLabel:"Factory #1270",route:"#/v/1/0/1270"},phase={id:"reassemble",documents:[doc]};
 a.guidedTorquePhase=phase=>["install","reassemble","manual-work"].includes(phase?.id);
 a.guidedDraft={torqueTarget:"",torqueSpec:"",torqueSource:"",torqueVerified:false};
 const record={id:id+":technical:0",sourceId:id,kind:"torque",review:"candidate",executionEnabled:false,procedureId:proc,stepId:step,evidence:"Synthetic evidence only",values:[{value:10,unit:"N·m"},{value:"10",unit:"N·m"},{value:20,unit:""}],fastener:null,applicability:null};
 const ref={id,vehicleId:p.vehicleId,executionEnabled:false,procedure:{id:proc,blocks:[{kind:"ordered-list",children:[{kind:"item",id:step,children:[{kind:"text",text:"Synthetic step"}]}]}]},technicalRecords:[record,{...record,id:"foreign",sourceId:"subaru-crosstrek:page:1270"},{...record,id:"executable",executionEnabled:true},{...record,id:"wrong-kind",kind:"tool"}],figureTorqueRecords:[{...record,id:"figure"}]};
 const before=JSON.stringify({p,ref,phase,draft:a.guidedDraft}),rows=a.factoryTorqueReviewRows(p,phase,ref);
 assert.equal(rows.length,1);assert.equal(rows[0].source,"Factory #1270 · Synthetic reference");
 assert.equal(rows[0].step,"Synthetic step");assert.equal(JSON.stringify(rows[0].values),JSON.stringify(["10 N·m"]));
 assert.equal(rows[0].fastener,"");assert.equal(rows[0].applicability,"");
 const loose={...ref,technicalRecords:[{...record,stepId:"unknown",fastener:{text:"Literal fixture fastener"},applicability:"Literal fixture condition"}]};
 const unassigned=a.factoryTorqueReviewRows(p,phase,loose)[0];
 assert.equal(unassigned.step,"");assert.equal(unassigned.fastener,"Literal fixture fastener");assert.equal(unassigned.applicability,"Literal fixture condition");
 assert.equal(a.factoryTorqueReviewRows(p,phase,{...loose,technicalRecords:[{...record,procedureId:"wrong"}]})[0].step,"");
 assert.equal(a.factoryTorqueReviewRows(p,{...phase,id:"readiness"},ref).length,0);
 assert.equal(a.factoryTorqueReviewRows(p,{...phase,documents:[{...doc,route:"#/v/1/0/1271"}]},ref).length,0);
 assert.equal(a.factoryTorqueReviewRows(p,{...phase,documents:[doc,{...doc,id:"duplicate"}]},ref).length,0);
 assert.equal(a.factoryTorqueReviewRows({...p,vehicleId:"subaru-crosstrek"},phase,ref).length,0);
 assert.equal(a.factoryTorqueReviewRows(p,phase,{...ref,executionEnabled:true}).length,0);
 assert.equal(JSON.stringify({p,ref,phase,draft:a.guidedDraft}),before);
});
test("torque review remains read-only and source changes invalidate manual confirmation",()=>{
 const start=html.indexOf("data-factory-torque-review"),end=html.indexOf("I applied the verified specification",start);
 assert.ok(start>=0&&end>start);
 const panel=html.slice(start,end);
 assert.match(panel,/No values or fasteners are entered automatically/);
 assert.match(panel,/Fastener not established/);
 assert.match(panel,/Applicability and conditions not established/);
 assert.doesNotMatch(panel,/x-model="guidedDraft.torque(?:Target|Spec)"|saveGuidedEvidence|saveToStorage/);
 assert.match(html,/<select x-model="guidedDraft.torqueSource" @change="guidedDraft.torqueVerified=false"/);
});

test("inline guided source evidence is vehicle and document scoped, uses exact step IDs, and stays read only",()=>{
 const a=fixture(),id="scion-xb:page:1270",step=id+":dom:0.0",doc={route:"#/v/1/0/1270"},p={vehicleId:"scion-xb"};
 const record={id:"torque",kind:"torque",sourceId:id,procedureId:id+":procedure",stepId:step,review:"candidate",executionEnabled:false};
 const ref={id,vehicleId:p.vehicleId,executionEnabled:false,procedure:{id:id+":procedure",sourceId:id,blocks:[{kind:"ordered-list",children:[{kind:"item",id:step,children:[{kind:"text",text:"Fixture operation"}]}]}]},technicalRecords:[record,{...record,id:"unassigned",stepId:null}],illustrationRelationships:[{kind:"procedure-illustration",sourceId:id,procedureId:id+":procedure",stepId:step,diagramId:"exact",review:"candidate",executionEnabled:false}],diagrams:[{id:"exact"},{id:"unrelated"}]};
 const before=JSON.stringify(ref),rows=a.guidedInlineSteps(p,doc,ref);
 assert.equal(rows.length,1);assert.equal(rows[0].evidence.length,1);assert.equal(rows[0].evidence[0].id,"torque");assert.equal(rows[0].diagrams.length,1);assert.equal(rows[0].diagrams[0].id,"exact");
 assert.equal(a.guidedInlineSteps(p,{route:"#/v/1/0/1272"},ref).length,0);
 assert.equal(a.guidedInlineSteps(p,doc,{...ref,vehicleId:"subaru-crosstrek"}).length,0);
 assert.equal(a.guidedInlineSteps(p,doc,{...ref,executionEnabled:true}).length,0);
 assert.equal(JSON.stringify(ref),before);
});

test("standalone factory diagrams display without procedure records and never inherit unrelated step associations",()=>{
 const a=fixture(),id="scion-xb:page:1270",p={vehicleId:"scion-xb"},doc={route:"#/v/1/0/1270"};
 const diagram={id:"d1",url:"/m/scion/diagram.png",assetExists:true};
 const ref={id,vehicleId:p.vehicleId,executionEnabled:false,procedure:null,diagrams:[diagram,{id:"missing",assetExists:false}]};
 const before=JSON.stringify(ref);
 assert.equal(a.guidedInlineSource(p,doc,ref),ref);
 assert.equal(a.guidedInlineSteps(p,doc,ref).length,0);
 assert.equal(a.guidedInlineDocumentDiagrams(p,doc,ref)[0],diagram);
 assert.equal(a.guidedInlineDocumentDiagrams(p,doc,ref).length,1);
 assert.equal(a.guidedInlineDocumentDiagrams(p,{route:"#/v/1/0/1271"},ref).length,0);
 assert.equal(a.guidedInlineDocumentDiagrams(p,doc,{...ref,vehicleId:"subaru-crosstrek"}).length,0);
 assert.equal(a.guidedInlineDocumentDiagrams(p,doc,{...ref,procedure:{sourceId:"wrong"}}).length,0);
 const step=id+":dom:0.0",proc=id+":procedure";
 const withStep={...ref,procedure:{id:proc,sourceId:id,blocks:[{kind:"ordered-list",children:[{kind:"item",id:step,children:[{kind:"text",text:"Fixture"}]}]}]},illustrationRelationships:[{kind:"procedure-illustration",sourceId:id,procedureId:proc,stepId:step,diagramId:diagram.id,review:"candidate",executionEnabled:false}]};
 assert.equal(a.guidedInlineSteps(p,doc,withStep)[0].diagrams.length,1);
 assert.equal(a.guidedInlineDocumentDiagrams(p,doc,withStep).length,0);
 assert.equal(JSON.stringify(ref),before);
});
