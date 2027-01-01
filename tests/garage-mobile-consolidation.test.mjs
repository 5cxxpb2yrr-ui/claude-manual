import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
test("primary and secondary navigation covers all existing destinations",()=>{
 const ids=[...html.matchAll(/\{ id: '([^']+)', label: '[^']+', icon:/g)].map(m=>m[1]);
 const primary=html.match(/primaryTabIds: \[([^\]]+)\]/)[1].match(/'[^']+'/g).map(x=>x.slice(1,-1));
 assert.deepEqual(primary,["dashboard","profile","service","inventory"]);
 for(const id of ids)assert.ok(html.includes("data-garage-tab=\""+id+"\"")||html.includes("currentTab='"+id+"'"),"Retained destination "+id);
 for(const id of ["maintenance","predictive","projects","timeline","repairs","attachments","advisor","analytics","reports","database"])assert.ok(html.includes("currentTab='"+id+"'"),"Direct route "+id);
});
test("capture delegates to existing forms and detail sections retain controls",()=>{
 for(const action of ["this.openNewRepairModal()","this.modals.newProject=true","this.openNewPartModal()","this.modals.updateMileage=true"])assert.ok(html.slice(html.indexOf("openCaptureDestination(kind){"),html.indexOf("get moreTabActive() {")).includes(action));
 for(const heading of ["Project workspace · additional tasks &amp; planning","Parts & procurement","Supplier purchasing","Receipts & project evidence","Actual expenses"])assert.ok(html.includes('<summary class="text-sm font-bold text-white">'+heading+'</summary>'));
 assert.match(html,/saveProjectWorkspace\(selectedProject\)/);assert.match(html,/openProjectCompletion\(selectedProject\)/);
});
test("mobile details support safe areas and zoom",()=>{
 assert.doesNotMatch(html,/user-scalable=no|maximum-scale=1\.0/);assert.match(html,/\.garage-detail-panel\{[^}]*100dvh/);assert.match(html,/env\(safe-area-inset-bottom\)/);assert.match(html,/\[x-cloak\]\{display:none!important\}/);
});

test("Specs use collapsed details and Service Manuals has one header shortcut and modal",()=>{
 const profile=html.slice(html.indexOf("<!-- 12. VEHICLE SPECS"),html.indexOf("<!-- 13. DATABASE HEALTH"));
 assert.match(profile,/<details[^>]*data-vehicle-spec-summary>/);assert.match(profile,/<details[^>]*data-common-specs>/);assert.match(profile,/<details[^>]*data-spec-category>/);
 assert.match(profile,/@click="openServiceManuals\(\)"/);assert.match(profile,/@click="openEditVehicleModal\(\)"/);
 assert.doesNotMatch(profile,/x-model="manualQuery"/);assert.equal((html.match(/x-model="manualQuery"/g)||[]).length,1);
 assert.match(html,/<dialog x-ref="serviceManualsDialog"[^>]*aria-label="Vehicle service manuals"/);
 assert.match(html,/openServiceManuals\(\)\{this\.\$refs\.serviceManualsDialog\.showModal\(\);\}/);
});

test("V20.1 shared navigation preserves secondary destinations and capture routes",()=>{
 const nav=html.slice(html.indexOf('<nav class="mn-nav'),html.indexOf('</nav>',html.indexOf('<nav class="mn-nav')));
 for(const label of ["Home","Garage","Service","Inventory"])assert.ok(nav.includes('<span>'+label+'</span>'));
 assert.match(html,/else if\(h==="capture"\)\{this.modals.captureMenu=true/);
 assert.match(html,/aria-label="Open quick actions" :aria-expanded="modals.navMenu"/);assert.match(html,/aria-label="Quick actions"/);assert.doesNotMatch(nav,/Capture|Manuals/);
 assert.match(html,/missionGroup=group.name;\$refs.missionDialog.showModal\(\)/);
 assert.match(html,/\$refs.missionDialog.close\(\);openGarageMission\(item\)/);
 const manual=readFileSync(new URL("../public/manuals.html",import.meta.url),"utf8");
 for(const route of ["/garage","/garage#projects","/garage#capture","/garage#inventory"])assert.ok(manual.includes('["'+route+'",'));
 assert.match(manual,/\["#\/","Manuals","book"\]/);
 assert.match(manual,/id="cf"/);assert.match(manual,/id="cr"/);
});

test("V20.1 project workspace isolates presentation tabs without removing existing controls",()=>{
 const start=html.indexOf("<!-- 8. PROJECT DETAIL MODAL -->"),end=html.indexOf("<!-- FULL-SCREEN PROJECT OBJECTIVE",start),modal=html.slice(start,end);
 for(const view of ["overview","work","parts","manual","records"])assert.ok(modal.includes('data-project-view="'+view+'" x-show="projectDetailView===\''+view+'\'"'));
 assert.match(html,/openProjectDetail\(proj\)\s*\{\s*this.releaseGuidedOfflineFigureUrls\(\);\s*this.projectDetailView = 'overview';/);
 for(const action of ["openProjectGuided(selectedProject)","openProjectPartsPicker(selectedProject)","createProjectPurchaseOrder(selectedProject)","addProjectAttachments(selectedProject,$event)","addProjectCostEntry(selectedProject)","openProjectCompletion(selectedProject)","saveProjectWorkspace(selectedProject)","deleteProjectRecord(selectedProject.id)"])assert.equal(modal.split(action).length,2,action);
});

test("universal search has a single header entry point and Capture is for recording",()=>{
 const menu=html.slice(html.indexOf('<template x-if="modals.captureMenu">'),html.indexOf('<template x-if="modals.consumables'));
 const routes=html.slice(html.indexOf("openCaptureDestination(kind){"),html.indexOf("get moreTabActive() {"));
 assert.match(menu,/Record stock used/);assert.match(menu,/Report low \/ empty consumable/);
 assert.doesNotMatch(menu,/Search Garage|id:'search'/);
 assert.doesNotMatch(routes,/smartSearch/);
 assert.equal((html.match(/<button[^>]*aria-label="Search Garage"/g)||[]).length,1);
 assert.match(html,/<button[^>]*@click="modals.smartSearch=true"[^>]*aria-label="Search Garage"/);
});


test("Vehicle dashboard keeps maintenance status and health evidence in their dedicated tap-open detail panels",()=>{
 const dashboard=html.slice(html.indexOf("<!-- 1. DASHBOARD TAB -->"),html.indexOf("<!-- 2. ADVANCED ANALYTICS DASHBOARD TAB -->"));
 const modalStart=dashboard.indexOf('<dialog x-ref="vehicleDialog"'),modalEnd=dashboard.indexOf('</dialog>',modalStart);
 assert.ok(modalStart>0&&modalEnd>modalStart);
 const cards=dashboard.slice(dashboard.indexOf('aria-label="Active vehicle dashboard"'),modalStart);
 const modal=dashboard.slice(modalStart,modalEnd);
 const healthStart=modal.indexOf('aria-label="Health estimate details"'),scheduleStart=modal.indexOf('aria-label="Schedule details"'),projectsStart=modal.indexOf('aria-label="Project details"');
 assert.ok(healthStart>0&&scheduleStart>healthStart&&projectsStart>scheduleStart);
 const health=modal.slice(healthStart,scheduleStart),schedule=modal.slice(scheduleStart,projectsStart);
 assert.match(cards,/showVehiclePanel\('Vehicle health',area.name\)/);
 assert.match(cards,/showVehiclePanel\('Scheduled maintenance'\)/);
 assert.match(cards,/showVehiclePanel\('Vehicle projects'\)/);
 assert.match(cards,/showVehiclePanel\('Recent service'\)/);
 assert.ok(health.includes("Health Evidence"));
 assert.ok(health.includes("dynamicHealth.reasons"));
 assert.ok(health.includes("$refs.vehicleDialog.close();openRepairDetail(log)"));
 assert.ok(health.includes("$refs.vehicleDialog.close();openProjectDetail(item.project)"));
 assert.ok(health.includes("not a mechanical diagnosis"));
 assert.ok(schedule.includes("nextScheduledMaintenance.serviceName"));
 assert.ok(schedule.includes("$refs.vehicleDialog.close();currentTab = 'predictive'"));
 assert.equal((dashboard.match(/predictiveStatus\.label/g)||[]).length,1);
 assert.equal((dashboard.match(/currentTab = 'predictive'/g)||[]).length,1);
 assert.ok(dashboard.includes("Next best action"));
});


test("V20.4 inventory prioritizes actions and shares forecast controls",()=>{
 const inventory=html.slice(html.indexOf("<!-- 7. INVENTORY COMMAND CENTER -->"),html.indexOf("<template x-if=\"inventoryView==='storage'\">"));
 assert.ok(inventory.indexOf("Next best action")>=0);
 assert.ok(inventory.indexOf("Next best action")<inventory.indexOf("inventoryCommandTiles"));
 assert.equal((inventory.match(/aria-label="[^"]*forecast horizon"/gi)||[]).length,1);
 assert.ok(inventory.includes("['soon','review','shopping'].includes(inventoryView)"));
 assert.doesNotMatch(inventory,/inventoryView='shopping';inventoryForecastHorizon=20/);
 assert.doesNotMatch(inventory,/>Stock →</);
 assert.ok(inventory.includes("History →"));
 assert.ok(html.includes("Historical price comparisons for shopping needs"));
 assert.ok(html.includes("openVendorDraft(r.item)"));
});


test("V20.4 project overview delegates details to their primary workspace tabs",()=>{
 const modal=html.slice(html.indexOf("<!-- 8. PROJECT DETAIL MODAL -->"),html.indexOf("<!-- FULL-SCREEN PROJECT OBJECTIVE"));
 const overview=modal.slice(modal.indexOf('data-project-view="overview"'),modal.indexOf('data-project-view="work"'));
 const work=modal.slice(modal.indexOf('data-project-view="work"'),modal.indexOf('data-project-view="manual"'));
 assert.ok(overview.includes("data-project-parts-summary"));
 assert.ok(overview.includes("projectDetailView='parts'"));
 assert.ok(overview.includes("projectDetailView='work'"));
 assert.ok(work.includes("projectDetailView='manual'"));
 assert.doesNotMatch(overview,/openProjectGuided\(selectedProject\)/);
 assert.match(work,/openProjectGuided\(selectedProject\)/);
 assert.doesNotMatch(overview,/x-for="part in \(selectedProject\.partRequirements/);
 assert.equal((overview.match(/@click="modals.projectNotes = true"/g)||[]).length,1);
 assert.doesNotMatch(work,/@click="modals.projectNotes = true"/);
 assert.ok(work.includes('x-show="!projectTaskIsGuided(selectedProject,task)"'));
 assert.ok(work.includes("projectAdditionalTasks(selectedProject)"));
 const records=modal.slice(modal.indexOf('data-project-view="records"'));
 assert.ok(records.includes("Labor estimates &amp; saved repair tasks"));
 assert.ok(records.includes("projectTaskEffectiveDone(selectedProject,task)"));
 assert.ok(modal.includes('manualProjectLink(selectedProject)'));
 assert.ok(modal.includes('openProjectPartsPicker(selectedProject)'));
});


test("V20.4 vehicle profile keeps routine specifications in Common Specs and protects reset visibility",()=>{
 const profile=html.slice(html.indexOf("<!-- 12. VEHICLE SPECS"),html.indexOf("<!-- 13. DATABASE HEALTH"));
 const summary=profile.slice(profile.indexOf("data-vehicle-spec-summary"),profile.indexOf("<!-- COMMON SPECS"));
 assert.ok(summary.includes("activeVehicle.engine"));
 assert.doesNotMatch(summary,/activeVehicle\.(oilType|oilCapacity|oilFilter|sparkPlugs)/);
 assert.ok(profile.includes("commonSpecGroups"));
 assert.ok(profile.includes("setSpec(it, $event.target.value)"));
 assert.match(profile,/<details[^>]*data-garage-reset>/);
 assert.doesNotMatch(profile,/<details[^>]*\bopen\b[^>]*data-garage-reset>/);
 const reset=profile.slice(profile.indexOf("data-garage-reset"),profile.indexOf("</details>",profile.indexOf("data-garage-reset")));
 assert.doesNotMatch(profile,/resetToDefaultData\(\)/);
 assert.match(reset,/@click="exportJSON\(\)"/);
 assert.match(reset,/Export portable backup/);
 assert.match(reset,/Database reset is disabled/);
});


test("V20.4 manual viewer removes redundant shortcuts while preserving repair and navigation",()=>{
 const manual=readFileSync(new URL("../public/manuals.html",import.meta.url),"utf8");
 const home=manual.slice(manual.indexOf("function home(m)"),manual.indexOf("function vlist(m)"));
 const vehicle=manual.slice(manual.indexOf("function vehicle(m"),manual.indexOf("function tview(m"));
 const viewer=manual.slice(manual.indexOf("function viewer(m"),manual.indexOf("function plist(m"));
 assert.equal((home.match(/href="#\/favs"/g)||[]).length,1);
 assert.doesNotMatch(vehicle,/Vehicle Information|Add Note/);
 assert.ok(vehicle.includes('tab==="det"'));
 assert.ok(vehicle.includes('T("not","Notes")'));
 assert.doesNotMatch(viewer,/aria-label="System Deck"/);
 for(const token of ["Find on this page","data-repair-workspace","Index position","zoomreset","data-fav","Previous match","Next match"])assert.ok(viewer.includes(token),token);
});


test("V20.4 shared header retains vehicle selection and navigation without duplicate health badge",()=>{
 const header=html.slice(html.indexOf("<header"),html.indexOf("</header>"));
 assert.ok(header.includes('aria-label="Selected vehicle"'));
 assert.ok(header.includes('aria-label="Quick specs for selected vehicle"'));
 assert.ok(header.includes('aria-label="Search Garage"'));
 assert.ok(!header.includes('aria-label="More"'));assert.ok(html.includes('aria-label="Open quick actions"'));
 assert.doesNotMatch(header,/Health:.*dynamicHealth\.overallHealth/);
 assert.match(html,/x-ref="mainActionMenu"[^>]*aria-label="Quick actions"/);assert.match(html,/@click="closeMainMenu\(\)"/);
});

test("V22 legacy reset fails closed without touching storage",()=>{
 const body=html.match(/resetToDefaultData\(\)\s*\{([^}]+)\}/)?.[1];
 assert.ok(body);
 const reset=Function("indexedDB","localStorage","location",body);
 const forbidden=new Proxy({}, {get(){throw Error("Reset must not access storage or navigation");}});
 assert.equal(reset(forbidden,forbidden,forbidden),false);
});

test("Vehicle model photos use exact model-year references and preparation photos require an explicit inventory link",()=>{
 const methods=html.slice(html.indexOf(" vehicleReferencePhoto(vehicle){"),html.indexOf(" productResultPhoto(value){"));
 const photo=Function("return ({"+methods+"}).vehicleReferencePhoto")();
 assert.match(photo({name:"2006 Scion xB"}).url,/2006_Scion_xB/);
 assert.equal(photo({name:"2019 Subaru Crosstrek Limited"}).license,"CC BY-SA 4.0");
 assert.equal(photo({name:"2018 Subaru Crosstrek"}),null);
 assert.equal(photo(null),null);
 const prep=html.slice(html.indexOf(" linkedPreparationPhoto(project,requirementId){"),html.indexOf(" inventoryPrimaryPhoto(p){"));
 const linked=Function("return ({"+prep+"}).linkedPreparationPhoto")();
 const context={inventory:[{id:"confirmed",photo:"fixture-photo"},{id:"other",photo:"not-linked"}],inventoryPrimaryPhoto:p=>p?.photo||""};
 const project={partRequirements:[{id:"part",inventoryId:"confirmed"},{id:"unmatched",description:"Similar part"}]};
 assert.equal(linked.call(context,project,"part"),"fixture-photo");
 assert.equal(linked.call(context,project,"unmatched"),"");
 assert.equal(linked.call(context,project,null),"");
 assert.match(html,/alt="Linked inventory product photo"/);
 assert.match(html,/Model reference, not your actual vehicle/);
});

test("Compact inventory is a square image gallery and opens modal details rather than expandable cards",()=>{
 const grid=html.slice(html.indexOf('<div class="mn-inventory-rows"'),html.indexOf('No matching stock records.'));
 assert.match(html,/\.mn-compact-image\{[^}]*aspect-ratio:1\/1/);
 assert.match(html,/\.mn-inventory-rows\.mn-compact\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(grid,/data-compact-inventory-card/);
 assert.match(grid,/row.isSet\?\$el.parentElement.querySelector\('dialog'\).showModal\(\):openInventoryCardDetails\(row.item\)/);
 assert.match(grid,/aria-label="Inventory component set"/);
 assert.match(grid,/inventoryCardLayout!==\x27compact\x27&&row.isSet/);
 assert.match(html,/data-compact-consumable-controls/);
 assert.match(html,/aria-label="Inventory item quick actions"/);
});

test("Vehicle reference images never bind a remote URL and explicitly save a bounded local raster cache",()=>{
 const dashboard=html.slice(html.indexOf('aria-label="Active vehicle dashboard"'),html.indexOf("<!-- 2. ADVANCED ANALYTICS DASHBOARD TAB -->"));
 assert.doesNotMatch(dashboard,/:src="vehicleReferencePhoto\(activeVehicle\)\.url"/);
 assert.match(dashboard,/:src="cachedVehicleReferencePhoto\(activeVehicle\)"/);
 assert.match(dashboard,/@click="downloadVehicleReferencePhoto\(activeVehicle\)"/);
 const download=html.slice(html.indexOf(" async downloadVehicleReferencePhoto(vehicle){"),html.indexOf(" vehicleReferencePhoto(vehicle){"));
 assert.match(download,/maxBytes=256\*1024/);
 assert.match(download,/credentials:"omit",referrerPolicy:"no-referrer",redirect:"error"/);
 assert.match(download,/localStorage\.setItem\(key,data\)/);
 assert.match(download,/length>maxBytes/);
 const helpers=html.slice(html.indexOf(" vehicleReferencePhotoKey(vehicle){"),html.indexOf(" productResultPhoto(value){"));
 const obj=Function("localStorage","return ({"+helpers+"})")({getItem:key=>key.includes("2006_Scion_xB")?"data:image/png;base64,AAAA":""});
 assert.equal(obj.cachedVehicleReferencePhoto({name:"2006 Scion xB"}),"data:image/png;base64,AAAA");
 assert.equal(obj.cachedVehicleReferencePhoto({name:"2019 Subaru Crosstrek"}),"");
 assert.equal(obj.cachedVehicleReferencePhoto({name:"Unknown"}),"");
 const invalid=Function("localStorage","return ({"+helpers+"})")({getItem:()=>"https://example.com/photo.jpg"});
 assert.equal(invalid.cachedVehicleReferencePhoto({name:"2006 Scion xB"}),"");
});

 test("Command Center and detail menu expose canonical stock actions without a new ledger path",()=>{
  const dashboard=html.slice(html.indexOf('aria-label="Garage Command Center actions"'),html.indexOf('aria-label="Vehicle health area estimates"'));
  for(const label of ["Maintenance","Repair Projects","Inventory","Service History","Diagnostics","Service Manuals"]) assert.ok(dashboard.includes(">"+label+"<"),label);
  const modal=html.slice(html.indexOf('aria-label="Inventory item quick actions"'),html.indexOf('data-inventory-section="product"'));
  for(const label of ["Use","Receive","Reserve","Stock &amp; Storage","Product Specifications","Vehicle Compatibility","Photos &amp; Documents","Purchase &amp; Usage History","Reserved Projects"])assert.ok(modal.includes(label),label);
  assert.match(html,/inventoryView==="reserved"\?/);assert.match(html,/aria-label="Consumable levels"/);
  assert.match(html,/await this.reserveProjectPart\(liveProject,req.id\)/);
 });
