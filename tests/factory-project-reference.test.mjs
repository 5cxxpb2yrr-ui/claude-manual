import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const html=fs.readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("                    resetFactoryReference(){"),end=html.indexOf("\t\t\t\t\tguidedRepairRoute(entry)",start);
const methods=vm.runInNewContext("({"+html.slice(start,end)+"})");
function fixture(){return {...methods,manualLibrary:{vehicles:{"scion-xb":{idx:1},"subaru-crosstrek":{idx:0}}},guidedRepairEntries:p=>p.procedures||[],guidedRepairRoute:e=>e.route||"",selectedProject:{vehicleId:"scion-xb"},factoryReferenceRun:0};}
test("factory evidence panel remains in existing Manual tab and uses text bindings",()=>{
 const panel=html.slice(html.indexOf("data-factory-intelligence"),html.indexOf("Search factory manuals for this project"));
 assert.match(panel,/Review required/);assert.match(panel,/x-text="record.evidence"/);assert.doesNotMatch(panel,/x-html|saveToStorage|completeGuidedPhase/);
 assert.match(html,/openProjectDetail\(proj\) \{\s*this.projectDetailView = 'overview';\s*this.resetFactoryReference\(\)/);
 const manual=html.slice(html.indexOf('<section data-project-view="manual"'),html.indexOf('</section>',html.indexOf('<section data-project-view="manual"')));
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
