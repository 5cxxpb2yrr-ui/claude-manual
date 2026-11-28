import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
test("retired knowledge base has no runtime catalog, navigation, search indexing or procedure generation",()=>{
 assert.doesNotMatch(html,/knowledgeBase|knowledge base|Knowledge Base|kbExpandedIds|kbSearchQuery|currentTab\s*===?\s*['"]kb['"]/);
 assert.match(html,/openManualSearch\(nextScheduledMaintenance.serviceName\)/);
 assert.match(html,/manualSearchLink\(selectedProject.title,selectedProject.vehicleId\)/);
 assert.match(html,/manualSearchLink\(garageManualQuery,garageSearchVehicle\)/);
 const maintenance=html.slice(html.indexOf("async createProjectFromMaintenanceItem(item)"),html.indexOf("openMaintenancePlanner(item = null)"));
 assert.match(maintenance,/Find and verify factory manual procedure/);
 assert.match(maintenance,/procedures: \[\]/);
 assert.match(maintenance,/plan\?\.tasks/);
});
test("historical procedure snapshots remain visible but never guide new repair execution",()=>{
 assert.match(html,/legacyProcedure\(reference\).*startsWith\("kb-"\)/);
 assert.match(html,/guidedRepairRoute\(entry\) \{ if\(this.legacyProcedure\(entry\)\)return ""/);
 assert.match(html,/Historical saved specifications \(unverified\)/);
 assert.match(html,/procedureQuickSpecs\(reference\) \{ return Array.isArray\(reference\?\.specs\)\?reference.specs:\[\]/);
 assert.match(html,/projectProcedureUrl\(procedure,selectedProject.vehicleId\)/);
 assert.match(html,/projectProcedureUrl\(reference,repairRecordVehicle\(selectedRepair\)\?\.id\)/);
 assert.match(html,/Recorded rear differential identification/);
});
