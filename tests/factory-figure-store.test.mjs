import test from "node:test";
import assert from "node:assert/strict";
import {createFactoryFigureStore} from "../public/factory-figure-store.mjs";
import {CORPUS_REVISION} from "../public/factory-corpus-adapter.mjs";
import {readFileSync} from "node:fs";
const vehicle="scion-xb",sourceId=vehicle+":page:7910",origin="https://motornote.example";
const pack=(overrides={})=>({schemaVersion:1,corpusRevision:CORPUS_REVISION,vehicleId:vehicle,sourceId,figures:[{id:"G04227375",label:"Generator terminal",path:"images/G04227375.gif",url:"/m/scion-service-manual/2006%20Scion%20xB%20Standard/images/G04227375.gif",extension:"gif",...overrides}]});
const adapter=(value=pack())=>({prepareOfflineFigures:async()=>value});
test("figure store is explicit and requires IndexedDB only after successful preparation",async()=>{
 const store=createFactoryFigureStore({indexedDB:null,origin,fetcher:async()=>{throw Error("must not fetch");}});
 assert.equal(await store.save(adapter(null),vehicle,sourceId),null);
 await assert.rejects(store.save(adapter({...pack(),figures:[]}),vehicle,sourceId),/No factory illustrations/);
});
test("figure store rejects unsafe paths and cross-origin URLs before fetching",async()=>{
 let calls=0;const store=createFactoryFigureStore({indexedDB:null,origin,fetcher:async()=>{calls++;}});
 for(const d of [
  {path:"images/../secret.gif"},
  {url:"https://evil.example/images/G04227375.gif"},
  {url:"/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/images/G04227375.gif"},
  {url:"/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/G04227375.gif"},
  {extension:"svg",path:"images/G04227375.svg"}
 ]) await assert.rejects(store.save(adapter(pack(d)),vehicle,sourceId));
 assert.equal(calls,0);
});
test("figure store rejects failed, redirected, and mismatched media responses",async()=>{
 for(const response of [
  new Response("forbidden",{status:403,headers:{"content-type":"text/plain"}}),
  new Response("<html>login</html>",{status:200,headers:{"content-type":"text/html"}}),
  new Response(new Uint8Array([1,2,3]),{status:200,headers:{"content-type":"image/png"}})
 ]){
  const store=createFactoryFigureStore({indexedDB:null,origin,fetcher:async()=>response});
  await assert.rejects(store.save(adapter(),vehicle,sourceId));
 }
});
test("figure store rejects image bytes that do not match the declared raster format",async()=>{
 const store=createFactoryFigureStore({indexedDB:null,origin,fetcher:async()=>new Response(new Uint8Array([60,104,116,109,108,62]),{status:200,headers:{"content-type":"image/gif"}})});
 await assert.rejects(store.save(adapter(),vehicle,sourceId),/content signature mismatch/);
});
test("figure store requires IndexedDB and never reports success without a committed package",async()=>{
 const store=createFactoryFigureStore({indexedDB:null,origin,fetcher:async()=>new Response(new Uint8Array([71,73,70,56,57,97]),{status:200,headers:{"content-type":"image/gif"}})});
 await assert.rejects(store.save(adapter(),vehicle,sourceId),/IndexedDB required/);
});

test("offline figure module is pinned and Guided Repair only uses local bytes offline",()=>{
 const worker=readFileSync(new URL("../scripts/garage-sw.template.js",import.meta.url),"utf8");
 const garage=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 assert.ok(worker.includes('"/factory-figure-store.mjs"'));
 assert.ok(worker.includes('"/factory-figure-store.mjs": ["/factory-corpus-adapter.mjs"]'));
 assert.ok(garage.includes("async refreshOfflineFactoryFigures(project)"));
 assert.ok(garage.includes("Figures offline-ready (verified)"));
 assert.ok(garage.includes("URL.revokeObjectURL(url)"));
 assert.ok(garage.includes('url:typeof url==="string"?url:url?.href||null'));
 assert.ok(garage.includes('action==="remove"&&!confirm("Remove the saved factory figures'));
 assert.ok(garage.includes("releaseGuidedOfflineFigureUrls(){"));
 assert.ok(garage.includes("for(const url of Object.values(urls))URL.revokeObjectURL(url)"));
 assert.ok(garage.includes('URL.revokeObjectURL(url)'));
 assert.ok(garage.includes('closeProjectDetail(){this.releaseGuidedOfflineFigureUrls();this.modals.projectDetail=false;}'));
 assert.match(garage,/openProjectDetail\(proj\)\s*\{\s*this.releaseGuidedOfflineFigureUrls\(\);\s*this.projectDetailView/);
 assert.ok(garage.includes('String(this.selectedProject?.id)!==projectId||!this.modals.projectDetail'));
 assert.ok(garage.includes('this.closeProjectDetail();this.modals.projectGuided=true;'));
 assert.ok(garage.includes('openOriginReminder(project){if(!this.reminderOriginAvailable(project))return;this.closeProjectDetail();'));
 assert.ok(garage.includes('this.kanbanStatusFilter="Cancelled";this.closeProjectDetail();this.selectedProject={};'));
 assert.ok(garage.includes('this.closeProjectDetail();this.selectedProject={};return true;'));
 const offline=garage.indexOf("if(globalThis.navigator?.onLine===false)",garage.indexOf("guidedSubstepIllustrations(project,doc,sub)"));
 assert.ok(offline>0&&garage.slice(offline,garage.indexOf("\n },",offline)).includes("guidedOfflineFigureUrls"));
});


test("offline package validator requires a real positive page number",()=>{
 const source=readFileSync(new URL("../public/factory-figure-store.mjs",import.meta.url),"utf8");
 assert.ok(source.includes("/^[1-9]\\d*$/"));
 assert.ok(!source.includes("/^[1-9]\\\\d*$/"));
});
