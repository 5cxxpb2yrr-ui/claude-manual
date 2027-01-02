import {verifyDocumentVault,verifyCoveredDocumentHistory,verifyLiveDocumentMigration} from "./garage-document-vault-smoke.mjs";
import {verifySyncSession} from "./garage-sync-session-smoke.mjs";
import {verifyBaselineAdoption} from "./garage-sync-baseline-smoke.mjs";
import {verifyInventoryDeletionRecovery} from "./garage-sync-deletion-smoke.mjs";
import {verifyAtomicResolution} from "./garage-sync-resolution-smoke.mjs";
import {verifyAtomicSync} from "./garage-sync-storage-smoke.mjs";
import assert from "node:assert/strict";
import {verifyRepairDraftPdf,verifyOfflineRepairReview} from "./garage-repair-print-smoke.mjs";
import {verifyMultipageServicePdf} from "./garage-service-print-smoke.mjs";
import {createServer} from "node:http";
import {createHash} from "node:crypto";
import {CORPUS_REVISION} from "../public/factory-corpus-adapter.mjs";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {resolve,extname,sep} from "node:path";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {MANUAL_DOCUMENT_CSP} from "../worker.js";
const require=createRequire(import.meta.url);
const {chromium,webkit}=require("../.browser-tests/node_modules/playwright");
async function assertStepHelpIcon(button){
 await button.waitFor({state:"visible"});assert.equal((await button.innerText()).trim(),"?");
 assert.equal(await button.getAttribute("aria-label"),"Need help with this step?");
 assert.ok(await button.evaluate(el=>{const r=el.getBoundingClientRect(),head=el.closest(".mn-step-help-heading"),title=head?.querySelector("p,h3"),t=title?.getBoundingClientRect(),h=head?.getBoundingClientRect();return !!h&&!!t&&r.width>=44&&r.width<=48&&r.height>=44&&r.height<=48&&r.left>=t.right-1&&r.right<=h.right+1&&getComputedStyle(el).borderTopLeftRadius==="50%"&&getComputedStyle(el).justifyContent==="center";}),"Question mark must be a 44px circular card-header target without covering its heading");
}
const root=resolve("public"),types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".webmanifest":"application/manifest+json"};
let networkBlocked=false,blockedRequests=0,rollbackMode=false,documentRollbackMode=false;
const blockedPaths=[];
const rollbackCommit="4a2d43c5cdc8e6e98c72e03a57871a0ace4a5334";
assert.ok(process.env.MOTORNOTE_RECOVERY_ROOT,"Build the pinned recovery fixture and set MOTORNOTE_RECOVERY_ROOT before running browser smoke");
const rollbackRoot=resolve(process.env.MOTORNOTE_RECOVERY_ROOT,"public");
const rollbackHtml=await readFile(resolve(rollbackRoot,"garage.html"),"utf8");
assert.equal(rollbackHtml,execFileSync("git",["show",rollbackCommit+":public/garage.html"],{encoding:"utf8",maxBuffer:8*1024*1024}));
assert.match(rollbackHtml,/appSchemaVersion: 9/);
assert.doesNotMatch(rollbackHtml,/data-common-specs/);
const documentRollbackCommit="7cdcba82e68c7e1835e3598c0a4c0a4e66563ec5";
assert.ok(process.env.MOTORNOTE_DOCUMENT_RECOVERY_ROOT,"Build the pinned document-aware recovery fixture");
const documentRollbackRoot=resolve(process.env.MOTORNOTE_DOCUMENT_RECOVERY_ROOT,"public");
const documentRollbackHtml=await readFile(resolve(documentRollbackRoot,"garage.html"),"utf8");
assert.equal(documentRollbackHtml,execFileSync("git",["show",documentRollbackCommit+":public/garage.html"],{encoding:"utf8",maxBuffer:8*1024*1024}));
assert.match(documentRollbackHtml,/sourceDocuments/);
const shellVersion=async dir=>{
 const source=await readFile(resolve(dir,"garage-sw.js"),"utf8");
 const hash=source.match(/const VERSION = "([a-f0-9]{64})";/)?.[1];
 assert.ok(hash,"Expected generated Garage service worker");
 return hash;
};
const currentShell=await shellVersion(root),recoveryShell=await shellVersion(rollbackRoot);
assert.notEqual(currentShell,recoveryShell,"Recovery must use its own built assets");
const manualSandbox=(await readFile(resolve(root,"manuals.html"),"utf8")).match(/<iframe class="pg"[^>]*sandbox="([^"]+)"/)?.[1];
assert.equal(manualSandbox,"allow-same-origin");
const isolationPath="/m/isolation-fixture/pages/";
// Synthetic manifest and evidence, identical contract to protected R2 reads.
const factoryFiles=new Map(),factoryManifest={schemaVersion:1,corpusRevision:CORPUS_REVISION,status:"candidate-only",executionEnabled:false,vehicles:{}};
for(const [v,manualRoot] of [["scion-xb","scion-service-manual/2006 Scion xB Standard"],["subaru-crosstrek","subaru-service-manual/2019 Subaru Crosstrek Limited"]]){
 const entry=factoryManifest.vehicles[v]={manualRoot,counts:{pages:2},files:[]};
 const add=(name,value)=>{const raw=JSON.stringify(value);factoryFiles.set(v+"/"+name,raw);entry.files.push({path:name,bytes:Buffer.byteLength(raw),sha256:createHash("sha256").update(raw).digest("hex")});};
 const id=v+":page:1270",other=v+":page:1272",candidate={review:"candidate",executionEnabled:false,sourceId:id};
 const row=(n,title)=>({source:{id:v+":page:"+n,page:n,path:"pages/"+n+".html",sha256:"a".repeat(64),title,scope:["Brakes","Fixture"],breadcrumbs:[],review:"candidate",links:[],diagrams:[],anchors:[]},tables:[],passages:[]});
 const main=row(1270,"Synthetic factory source"),linked=row(1272,"Related synthetic factory source");
 main.source.procedure={...candidate,id:id+":procedure",orderedItems:1,blocks:[{kind:"ordered-list",id:id+":dom:0",children:[{kind:"item",id:id+":dom:0.0",children:[{kind:"text",text:"Synthetic ordered operation"}]}]}]};
 main.source.technicalRecords=[{...candidate,id:id+":technical:0",kind:"torque",procedureId:id+":procedure",stepId:id+":dom:0.0",evidence:"Synthetic torque evidence — not a service specification",fastener:null,applicability:null},{...candidate,id:id+":technical:1",kind:"tool",procedureId:id+":procedure",stepId:id+":dom:0.0",evidence:"Synthetic tool evidence",toolNumbers:["00000-00000"]},{...candidate,id:id+":technical:2",kind:"consumable",procedureId:id+":procedure",stepId:id+":dom:0.0",evidence:"Synthetic material evidence",mentions:["Fixture filter"],quantity:null}];
 main.source.diagnostic={...candidate,id:id+":diagnostic",codes:["P0001"],decisions:[{id:id+":dom:0.0:decision",stepId:id+":dom:0.0",review:"candidate",question:{text:"Synthetic diagnostic question?"},criteria:[{text:"Synthetic expected condition"}],branches:[{label:"yes",evidence:"YES: See referenced test",references:[{targetId:other,targetExists:true,anchor:"fixture-test"}]},{label:"no",evidence:"NO: Consult source",references:[]}]}],tables:[]};
 const original=v==="subaru-crosstrek"?row(14687,"Front Under Cover: Removal"):null;
 if(original){
  const sid=original.source.id;entry.counts.pages++;
  original.source.procedure={review:"candidate",executionEnabled:false,sourceId:sid,id:sid+":procedure",orderedItems:2,blocks:[{kind:"ordered-list",id:sid+":dom:1.1",children:[{kind:"item",id:sid+":dom:1.1.1",children:[{kind:"text",text:"Lift up the vehicle."}]},{kind:"item",id:sid+":dom:1.1.3",children:[{kind:"text",text:"Remove the bolts and clips, and remove the under cover - front."}]}]}]};
  original.source.diagrams=["G11246458","G12399174"].map((label,i)=>({id:sid+":image:"+i,path:"images/"+label+".png",label,assetExists:true,calloutReview:"unverified"}));
  original.source.illustrationRelationships=original.source.diagrams.map((d,i)=>({kind:"procedure-illustration",sourceId:sid,diagramId:d.id,procedureId:sid+":procedure",stepId:i===0?sid+":dom:1.1.3":null,association:i===0?"dom-containment":"procedure-only",review:"candidate",executionEnabled:false}));
 }
 add("evidence-0000.json",original?[main,linked,original]:[main,linked]);add("component-scope-index.json",[]);add("dtc-index.json",[]);
 add("relationships-0000.json",[{sourceId:id,targetId:other,status:"page-resolved"}]);
 add("source-directory.json",{schemaVersion:1,vehicleId:v,review:"candidate",executionEnabled:false,relationshipCount:1,sources:{[id]:{evidence:"evidence-0000.json",relationships:["relationships-0000.json"]},[other]:{evidence:"evidence-0000.json",relationships:["relationships-0000.json"]},...(original?{[original.source.id]:{evidence:"evidence-0000.json",relationships:[]}}:{})}});
}
factoryFiles.set("manifest.json",JSON.stringify(factoryManifest));
let factoryDenied=false;
let legacyListingRequests=0;
let researchFallbackNext=false,researchFallbackResponses=0;
const cloudRestoreFixtures=new Map();
const server=createServer(async(req,res)=>{
 // Avoid reusing connections across simulated connectivity transitions.
 // A graceful TCP FIN before any HTTP response is still a transport
 // failure (not an HTTP 503, which the production worker must not mask).
 if(networkBlocked){
  blockedRequests++;blockedPaths.push(req.url);
  req.socket.end();
  return;
 }
 res.shouldKeepAlive=false;
 res.setHeader("Connection","close");
 const proposedFixturePath=new URL(req.url,"http://localhost").pathname;
 if(/^\/m\/scion-service-manual\/2006%20Scion%20xB%20Standard\/images\/(?:fixture-(?:remove|gap|coil)|G04226797)\.gif$/.test(proposedFixturePath)){const body=Buffer.from("R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=","base64");res.writeHead(200,{"Content-Type":"image/gif","Content-Length":body.length,"Cache-Control":"no-store"}).end(body);return;}
 if(proposedFixturePath==="/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/3366.html"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}).end("<html><body><h1>Ignition Coil: Removal</h1><p>Synthetic fixture source</p></body></html>");return;}
 const restoreMatch=/^\/api\/garage-backup\/snapshots\/([a-f0-9]{64})$/.exec(req.url);
 if(restoreMatch){
  const bytes=cloudRestoreFixtures.get(restoreMatch[1]);
  if(req.method!=="GET"){res.writeHead(405).end();return;}
  if(!bytes){res.writeHead(404).end();return;}
  res.writeHead(200,{"Content-Type":"application/json","Content-Length":bytes.length,"Cache-Control":"private, no-store","X-Backup-Sha256":restoreMatch[1]}).end(bytes);return;
 }
 if(req.url==="/api/repair-research/step"){
  let body="";for await(const chunk of req)body+=chunk;const parsed=JSON.parse(body);
  if(Object.keys(parsed).sort().join(",")!=="action,concept,operation,vehicleId"||parsed.vehicleId!=="scion-xb"&&parsed.vehicleId!=="subaru-crosstrek"){res.writeHead(400,{"Content-Type":"application/json"}).end(JSON.stringify({status:"unavailable"}));return;}
  if(researchFallbackNext){researchFallbackNext=false;researchFallbackResponses++;res.writeHead(422,{"Content-Type":"application/json","Cache-Control":"no-store"}).end(JSON.stringify({status:"unavailable",reason:"insufficient_citations",sources:[{id:1,url:"https://fixture.example/public-guide",title:"Synthetic public guide",snippet:"Synthetic guide evidence"}]}));return;}
  res.writeHead(200,{"Content-Type":"application/json","Cache-Control":"no-store"}).end(JSON.stringify({status:"candidate",sources:[{id:1,url:"https://fixture.example/public-guide",title:"Synthetic public guide",snippet:"Synthetic guide evidence"}],answer:[{text:"Synthetic supplemental answer",refs:[1]}],tools:[],specs:[{label:"Synthetic fastener",value:10,unit:"mm",refs:[1]}],cautions:[]}));return;
 }
 if(req.url==="/api/product-lookup/url"){
  if(req.method!=="POST"){res.writeHead(405).end();return;}
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const payload=JSON.parse(Buffer.concat(chunks).toString()),fixtureUrl="https://www.powerstop.com/product/spec-fixture";
  if(payload.url==="https://www.oreillyauto.com/detail/c/v-power/ngk-v-power-plug-number-bkr5eya-spark-plug/ngk6/2087"){res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({schemaVersion:1,provider:"Public product page",sourceUrl:payload.url,title:"Synthetic exact NGK plug",description:"Synthetic exact NGK plug",partNumber:"BKR5EYA",listingOffer:{listingPrice:4.5,currency:"USD",availability:"in-stock",quantityVerified:false,shipping:null,tax:null,eta:null}}));return;}
  if(payload.url==="https://www.rockauto.com/en/moreinfo.php?pk=fixture"){res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({schemaVersion:1,provider:"Public product page",sourceUrl:payload.url,title:"Synthetic spark plug",description:"Synthetic spark plug",partNumber:"K16R-U",listingOffer:{listingPrice:3,currency:"USD",availability:"in-stock",quantityVerified:false,shipping:null,tax:null,eta:null}}));return;}
  if(payload.url!==fixtureUrl){res.writeHead(404).end();return;}
  res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({schemaVersion:1,provider:"Public product page",sourceUrl:fixtureUrl,requestedUrl:fixtureUrl,redirectChain:[fixtureUrl],title:"Fixture public product",description:"Fixture public product",brand:"Fixture",partNumber:"SPEC-FIXTURE",barcode:"",attributes:[{name:"Diameter",value:"42 mm"}],listingRetrievedAt:"2026-12-19T00:00:00.000Z"}));return;
 }
 if(req.url==="/api/product-lookup/amazon/B000BAT002"){
  res.writeHead(503,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({error:"Fixture lookup unavailable"}));return;
 }
 if(req.url==="/api/product-lookup/amazon/B000BAT003"){
  res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({asin:"B000BAT003",sourceUrl:"https://www.amazon.com/dp/B000BAT003",title:"Raybestos H99999",specText:"ASIN: B000BAT003\nBrand: Raybestos\nManufacturer Part Number: H99999",retrievedAt:"2026-12-06T00:00:00.000Z"}));return;
 }
 if(req.url==="/api/product-lookup/barcode/036000291452"){
  if(req.method!=="POST"){res.writeHead(405).end();return;}
  res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({barcode:"036000291452",source:"Fixture provider",attempts:[{source:"Fixture provider",status:"matched"}],items:[{title:"Fixture Brand Full Synthetic Motor Oil 5W-30",brand:"Fixture Brand",model:"LEGACY-OIL-530",size:"5 qt",category:"Motor oil"}]}));return;
 }
 if(req.url==="/api/product-lookup/barcode/5901234123457"){
  if(req.method!=="POST"){res.writeHead(405).end();return;}
  res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({barcode:"5901234123457",source:"Fixture provider",attempts:[{source:"Fixture provider",status:"matched"}],items:[{title:"Fixture barcode product",brand:"Fixture",model:"FIX-BAR-1",size:"5 qt"}]}));return;
 }
 if(req.url==="/api/product-lookup/amazon/B000LEG001"){
  if(req.method!=="POST"){res.writeHead(405).end();return;}
  legacyListingRequests++;
  res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(JSON.stringify({asin:"B000LEG001",sourceUrl:"https://www.amazon.com/dp/B000LEG001",title:"Fixture Brand LEGACY-17387 Brake Hardware",specText:"ASIN: B000LEG001\nBrand: Fixture Brand\nManufacturer Part Number: LEGACY-17387\nPosition: Rear",retrievedAt:"2026-12-06T00:00:00.000Z"}));return;
 }
 if(req.url.startsWith("/api/factory-corpus/")){
  const raw=factoryFiles.get(req.url.slice("/api/factory-corpus/".length));
  if(factoryDenied){res.writeHead(403).end();return;}
  if(raw===undefined){res.writeHead(404).end();return;}
  res.writeHead(200,{"Content-Type":types[".json"],"Cache-Control":"no-store"}).end(raw);return;
 }
 if(req.url==="/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/381.html"){
  res.writeHead(200,{"Content-Type":types[".html"],"Content-Security-Policy":MANUAL_DOCUMENT_CSP,"Cache-Control":"no-store"}).end('<h1>Quick Lookups: Fluids</h1><p>FLUID CAPACITIES</p><table><tr><td>Engine Oil</td><td>Fixture</td></tr><tr><td>Engine Coolant</td><td>Fixture</td></tr></table>');return;
 }
 if(req.url==="/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/3368.html"){
  res.writeHead(200,{"Content-Type":types[".html"],"Content-Security-Policy":MANUAL_DOCUMENT_CSP,"Cache-Control":"no-store"}).end('<h1>Unrelated fixture</h1>');return;
 }
 if(/^\/m\/scion-service-manual\/2006%20Scion%20xB%20Standard\/pages\/99900[34]\.html$/.test(req.url)){
  const nested=req.url.endsWith("999004.html");
  const body='<div class="main"><h1>'+(nested?'Fixture: Inspection':'Fixture: Adjustment')+'</h1><ol class="ARABICNUM"><li><span class="clsEmphBOLD">'+(nested?'CHECK FIXTURE':'ADJUST FIXTURE')+'</span>'+(nested?'': '<p><a href="999004.html">Nested inspection fixture</a></p>')+'</li></ol></div>';
  res.writeHead(200,{"Content-Type":types[".html"],"Content-Security-Policy":MANUAL_DOCUMENT_CSP,"Cache-Control":"no-store"}).end(body);return;
 }
 if(req.url==="/m/scion-service-manual/2006%20Scion%20xB%20Standard/images/synthetic-substep.gif"||req.url==="/m/scion-service-manual/2006%20Scion%20xB%20Standard/images/synthetic-page-context.gif"){
  res.writeHead(200,{"Content-Type":"image/gif","Content-Security-Policy":MANUAL_DOCUMENT_CSP,"Cache-Control":"no-store"}).end(Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7","base64"));return;
 }
 if(req.url==="/api/navigation/scion-repair.json"){
  res.writeHead(200,{"Content-Type":types[".json"]}).end(JSON.stringify({c:[{n:"Fixture",c:[{p:381,n:"Quick Lookups: Fluids"},{p:999001,n:"Wide fixture"},{p:999002,n:"Narrow fixture"}]}]}));return;
 }
 if(req.url==="/api/navigation/scion-parts.json"){res.writeHead(200,{"Content-Type":types[".json"]}).end('{"c":[]}');return;}
 if(/\/pages\/99900[12]\.html$/.test(req.url)){
  const wide=req.url.endsWith("999001.html");res.writeHead(200,{"Content-Type":types[".html"],"Content-Security-Policy":MANUAL_DOCUMENT_CSP}).end('<div class="main"><h1>'+ (wide?'Wide fixture':'Narrow fixture')+'</h1><div style="width:'+(wide?'960px':'150px')+'">Fixture content</div></div>');return;
 }
 // Same-origin inert document for observing activation without starting Garage
 // or registering/updating its worker while the replacement is activating.
 if(req.url?.startsWith("/__garage-activation?")){
  res.writeHead(200,{"Content-Type":types[".html"],"Cache-Control":"no-store"}).end('<!doctype html><title>Garage activation probe</title>');return;
 }
 if(req.url==="/__manual-isolation"){
  res.writeHead(200,{"Content-Type":types[".html"]}).end('<iframe id="manual" sandbox="'+manualSandbox+'" src="'+isolationPath+'1.html"></iframe>');return;
 }
 if(req.url===isolationPath+"1.html"||req.url===isolationPath+"2.html"){
  res.writeHead(200,{"Content-Type":types[".html"],"Content-Security-Policy":MANUAL_DOCUMENT_CSP,"Cache-Control":"no-store"}).end('<h1>Fixture manual</h1><script>window.manualScriptExecuted=true;localStorage.setItem("manual-script-ran","yes")</script><a href="2.html">Next diagram</a>');return;
 }
 try{const url=new URL(req.url,"http://localhost"),assetRoot=documentRollbackMode?documentRollbackRoot:rollbackMode?rollbackRoot:root,p=resolve(assetRoot,"."+decodeURIComponent(url.pathname==="/garage"?"/garage.html":url.pathname));if(!p.startsWith(assetRoot+sep)){res.writeHead(404).end();return;}const bytes=await readFile(p);res.writeHead(200,{"Content-Type":types[extname(p)]||"application/octet-stream","Cache-Control":"no-store",...(documentRollbackMode?{"X-Test-Recovery-Commit":documentRollbackCommit}:rollbackMode?{"X-Test-Recovery-Commit":rollbackCommit}:{})}).end(bytes);}
 catch{if(!res.headersSent)res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const fixture={schemaVersion:9,maintenanceSetupVersion:2,vehicles:[{id:"scion-xb",name:"2006 Scion xB",odometer:100000,engine:"1NZ-FE",oilType:"5W-30",oilCapacity:"3.9 qts",sparkPlugs:"Test",oilFilter:"Test",vin:""}],logs:[],projects:[],inventory:[],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[]};
const cart={procedure:"Fixture manual procedure",source:"/m/fixture/pages/1.html",route:"#/v/0/0/1",vehicle:"2006 Scion xB",cartKey:"fixture-cart",items:[{name:"Fixture filter",oem:"FIX-1",relationship:"required"}],tools:[],torqueSpecs:[],warnings:[]};
const plan={title:"Fixture guided repair",scope:"Synthetic test only",vehicleId:"scion-xb",sections:["Fixture"],documents:[{id:"doc-1",title:"Fixture: Installation",role:"component",sourceLabel:"Fixture source",sourcePath:cart.source,route:cart.route}],parts:[{name:"Fixture filter",quantity:2,relationship:"required",source:"Fixture source"}],tools:[],warnings:[],unavailable:[],tasks:[]};
const selector="[x-data='garageApp()']";
const app=(page,fn,arg)=>page.evaluate(async({source,arg,selector})=>await (0,eval)("("+source+")")(window.Alpine.$data(document.querySelector(selector)),arg),{source:fn.toString(),arg,selector});
const saved=page=>page.waitForFunction(sel=>{const a=window.Alpine?.$data(document.querySelector(sel));return a?.lastSavedAt&&a.saveState==="saved"&&!a.backupBusy&&!a.startupReadFailed&&!a.vendorBusy&&!a.guidedSaving&&!a.readinessSaving&&!a.inventorySaving;},selector);
const tab=(page,name)=>page.locator('[data-garage-tab="'+name+'"]').waitFor({state:"visible"});
const balance=async(page,q,r)=>assert.deepEqual(await app(page,a=>{const p=a.inventory.find(x=>x.partNumber==="FIX-1");return p?[p.quantity,p.reservedQuantity]:[0,0];}),[q,r]);
async function verifyManualIsolation(browser,name){
 const ctx=await browser.newContext();
 try{
  const p=await ctx.newPage();
  await p.goto(origin+"/__manual-isolation");
  const frame=p.frameLocator("#manual");
  await frame.getByRole("heading",{name:"Fixture manual"}).waitFor();
  assert.equal(await p.evaluate(()=>document.getElementById("manual").contentDocument.querySelector("h1").textContent),"Fixture manual","Parent must retain manual DOM access");
  assert.equal(await p.evaluate(()=>localStorage.getItem("manual-script-ran")),null);
  await frame.getByRole("link",{name:"Next diagram"}).click();
  await p.waitForFunction(()=>document.getElementById("manual").contentWindow.location.pathname.endsWith("/2.html"));
  assert.equal(await p.evaluate(()=>localStorage.getItem("manual-script-ran")),null);
  await p.goto(origin+isolationPath+"1.html");
  assert.equal(await p.evaluate(()=>window.manualScriptExecuted||false),false,"Direct manual page must not run scripts");
  assert.equal(await p.evaluate(()=>localStorage.getItem("manual-script-ran")),null);
  console.log(name,"manual content isolation and same-origin navigation passed");
  await p.setViewportSize({width:390,height:844});
  await p.goto(origin+"/manuals.html#/");
 await p.locator('#tabs a').first().waitFor({state:"visible"});
 assert.deepEqual(await p.locator('#tabs a span').allTextContents(),["Home","Projects","Capture","Inventory","Manuals"]);
 await p.locator('#tabs').getByRole("link",{name:"Capture",exact:true}).click();
 await p.getByRole("dialog",{name:"Capture menu"}).waitFor({state:"visible"});
 await p.getByRole("button",{name:"Close capture"}).click();
 await p.getByRole("button",{name:/^Execute:/}).click();
 await p.getByRole("dialog",{name:"Mission Control items"}).waitFor({state:"visible"});
 await p.getByRole("button",{name:"Close mission items"}).click();
 await p.getByRole("dialog",{name:"Mission Control items"}).waitFor({state:"hidden"});
 console.log(name,"shared navigation, cross-workspace capture and mission tiles passed");
 await p.goto(origin+"/manuals.html#/v/1/0/999001");
  const zoom=p.locator("#zoomlevel");
  await p.waitForFunction(()=>document.querySelector("#fr")?.style.visibility==="visible"&&document.querySelector("#zoomlevel")?.textContent.startsWith("Fit "));
  const fit=Number((await zoom.textContent()).match(/(\d+)%/)[1]);assert.ok(fit>20&&fit<60,"Wide page must fit mobile width");
  await p.getByRole("button",{name:"Zoom in",exact:true}).click();
  assert.equal(await zoom.textContent(),(fit+10)+"%");
  await p.getByRole("button",{name:"Fit page to width"}).click();assert.equal(await zoom.textContent(),"Fit "+fit+"%");
  await p.getByRole("link",{name:"Next",exact:true}).click();
  await p.waitForFunction(()=>document.querySelector("#fr")?.style.visibility==="visible"&&document.querySelector("#zoomlevel")?.textContent==="Fit 100%");
  console.log(name,"manual default fit-width, incremental zoom, reset and next-page fit passed");
 }finally{await ctx.close();}
}
async function verifyOwnerNeutralStartup(browser,name){
 const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});
 try{
  const p=await ctx.newPage();
  await p.goto(origin+"/garage");await saved(p);
  const fresh=await app(p,async a=>{const s=await a.loadGarageState();return {vehicles:s.vehicles.map(v=>({odometer:v.odometer,vin:v.vin})),counts:[s.logs.length,s.projects.length,s.inventory.length,s.vendorOrders.length,s.toolInventory.length],version:s.maintenanceSetupVersion};});
  assert.ok(fresh.vehicles.length>0,"Vehicle templates available");
  assert.ok(fresh.vehicles.every(v=>v.odometer===0&&v.vin===""),"Templates contain no owner identifiers");
  assert.deepEqual(fresh.counts,[0,0,0,0,0]);
  assert.equal(fresh.version,2);
  // Persist synthetic owner data using the normal storage path, then reopen
  // with the older setup marker to exercise the former mileage overwrite.
  await app(p,async a=>{
   const v=a.vehicles[0];v.odometer=123456;v.vin="SYNTHETIC-TEST-VIN";
   a.logs.push({id:"privacy-log",vehicleId:v.id,vehicle:v.name,mileage:123450,date:"2025-01-01",serviceType:"Synthetic privacy check",attachments:[],history:[]});
   a.projects.push({id:"privacy-project",vehicleId:v.id,title:"Synthetic preservation project",tasks:[],milestones:[],procedures:[],attachments:[],partRequirements:[],purchaseOrders:[],costEntries:[]});
   a.inventory.push({id:"privacy-stock",partNumber:"SYNTHETIC-ONLY",description:"Synthetic stock",quantity:2,reservedQuantity:0,unitCost:3});
   a.maintenanceSetupVersion=0;
   if(!await a.saveToStorage("Synthetic privacy fixture"))throw Error("Fixture save failed");
  });await saved(p);
  // Deterministically hold the asynchronous IndexedDB initialization, not a
  // timing-dependent screenshot. The normal app markup must remain inaccessible.
  await p.route(origin+"/garage",async route=>{
   const response=await route.fetch(),original=await response.text();
   const body=original.replace("await this.openGarageDB();","await new Promise(resolve=>{window.__releaseStartup=resolve;});await this.openGarageDB();");
   assert.notEqual(body,original);await route.fulfill({response,body});
  });
  await p.reload();
  await p.waitForFunction(()=>typeof window.__releaseStartup==="function");
  await p.locator("[data-startup-screen]").waitFor({state:"visible"});
  assert.equal(await p.locator(".garage-header").isVisible(),false);
  assert.equal(await p.locator("nav.mn-nav").isVisible(),false);
  assert.equal(await p.locator("[data-garage-tab='dashboard']").isVisible(),false);
  await p.evaluate(()=>window.__releaseStartup());
  await p.locator("[data-startup-state='ready']").waitFor({state:"visible"});
  await saved(p);await p.locator("[data-startup-screen]").waitFor({state:"hidden"});
  assert.equal(await p.locator(".garage-header").isVisible(),true);
  assert.match(await p.locator(".garage-header").innerText(),/123,456 mi/);
  await p.unroute(origin+"/garage");
  const restored=await app(p,async a=>{const s=await a.loadGarageState();return {odometer:s.vehicles[0].odometer,vin:s.vehicles[0].vin,logs:s.logs.map(l=>l.id),projects:s.projects.map(x=>x.id),inventory:s.inventory.map(x=>[x.id,x.quantity]),version:s.maintenanceSetupVersion};});
  assert.deepEqual(restored,{odometer:123456,vin:"SYNTHETIC-TEST-VIN",logs:["privacy-log"],projects:["privacy-project"],inventory:[["privacy-stock",2]],version:2});
  console.log(name,"owner-neutral fresh startup and existing synthetic data preservation passed");
  // Long factory-derived task names must stay within the mobile viewport.
  // Exercise legacy plans without completion plus a stale saved percentage.
  await app(p,async a=>{
   const v=a.vehicles[0];a.activeVehicleId=v.id;
   a.maintenancePlans.push({id:"layout-many-tasks",vehicleId:v.id,title:"Synthetic generator and drive belt replacement",status:"Planned",priority:"Medium",parts:[],tasks:Array.from({length:7},(_,i)=>({name:i===0?"Confirm diagnosis and fitment":("Review applicable factory procedure: "+("LongComponentName".repeat(6))+" "+i),done:i===0}))});
   a.maintenancePlans.push({id:"layout-stale-progress",vehicleId:v.id,title:"Synthetic rear brake service",status:"Planned",priority:"Medium",completion:99,parts:[],tasks:[{name:"Inspect",done:false},{name:"Review",done:false}]});
   a.maintenancePlans.push({id:"layout-empty-tasks",vehicleId:v.id,title:"Synthetic empty plan",status:"Planned",priority:"Medium",parts:[],tasks:[]});
   if(!await a.saveToStorage("Synthetic maintenance layout fixture"))throw Error("Fixture save failed");
   a.currentTab="maintenance";
  });await saved(p);await tab(p,"maintenance");
  const planCard=id=>p.locator('[data-garage-search-target="plan:'+id+'"]');
  const many=planCard("layout-many-tasks"),stale=planCard("layout-stale-progress"),empty=planCard("layout-empty-tasks");
  await many.waitFor({state:"visible"});
  assert.equal(await many.locator("[data-maintenance-plan-progress]").textContent(),"14%");
  assert.equal(await stale.locator("[data-maintenance-plan-progress]").textContent(),"0%");
  assert.equal(await empty.locator("[data-maintenance-plan-progress]").textContent(),"No tasks");
  assert.equal(await many.locator("details").evaluate(e=>e.open),false);
  await many.locator("summary").click();
  await stale.locator("summary").click();
  for(const width of [390,320]){
   await p.setViewportSize({width,height:844});
   const layout=await p.locator("[data-maintenance-plan-card]").evaluateAll(cards=>cards.map(card=>{
    const r=card.getBoundingClientRect(),buttons=[...card.querySelectorAll("[data-maintenance-plan-tasks] button")].filter(b=>b.getClientRects().length).map(b=>({rect:b.getBoundingClientRect(),overflow:b.scrollWidth-b.clientWidth}));
    return {cardFits:r.left>=-1&&r.right<=innerWidth+1,cardOverflow:card.scrollWidth-card.clientWidth,buttonsFit:buttons.every(b=>b.rect.left>=r.left-1&&b.rect.right<=r.right+1&&b.rect.height>=44&&b.overflow<=1),vertical:buttons.every((b,i)=>i===0||b.rect.top>=buttons[i-1].rect.bottom-1)};
   }));
   assert.ok(layout.every(x=>x.cardFits&&x.cardOverflow<=1&&x.buttonsFit&&x.vertical),"Maintenance cards and vertical tasks must fit "+width+"px: "+JSON.stringify(layout));
  }
  await stale.locator("[data-maintenance-plan-tasks] button").first().click();await saved(p);
  assert.equal(await stale.locator("[data-maintenance-plan-progress]").textContent(),"50%");
  await p.reload();await saved(p);await app(p,a=>{a.currentTab="maintenance";});await tab(p,"maintenance");
  assert.equal(await stale.locator("[data-maintenance-plan-progress]").textContent(),"50%");
  assert.equal(await app(p,a=>a.maintenancePlans.find(x=>x.id==="layout-stale-progress").tasks[0].done),true);
  console.log(name,"maintenance plan cards fit 320/390px, legacy progress and saved task toggles passed");
  // Drive the actual reminder UI on the narrow viewport.
  await app(p,a=>{a.currentTab="dashboard";});await tab(p,"dashboard");
  await p.getByRole("button",{name:"Open quick actions",exact:true}).click();await p.getByRole("dialog",{name:"Quick actions"}).getByRole("button",{name:"Capture",exact:true}).click();
  await p.getByRole("button",{name:"Reminder / observation",exact:true}).click();
  const editor=p.getByRole("dialog",{name:"Reminder editor"});
  await editor.waitFor({state:"visible"});
  await editor.getByLabel("Reminder",{exact:true}).fill("Synthetic UI observation");
  await editor.getByLabel("Observation / notes").fill("Check before diagnosing");
  assert.equal(await editor.getByLabel("Repeat",{exact:true}).count(),0);
  assert.equal(await editor.getByLabel("Due mileage",{exact:true}).count(),0);
  await editor.getByRole("button",{name:"Tomorrow",exact:true}).click();
  assert.ok(await editor.getByLabel("Due date",{exact:true}).inputValue());
  await editor.getByLabel("Due date",{exact:true}).fill("");
  await editor.getByText("More options",{exact:true}).click();
  await chooseModal(editor.locator('select[x-model="reminderDraft.priority"]'),"high");
  await editor.getByRole("button",{name:"Save reminder",exact:true}).click();
  await editor.waitFor({state:"hidden"});await saved(p);
  const projected=await app(p,a=>a.garageMission.groups.find(g=>g.name==="Execute").rows.find(r=>r.title==="Synthetic UI observation"));
  assert.ok(projected?.target?.reminderId,"Open observation must appear in Execute now");
  await p.locator('[data-group="Execute"]').click();
  await p.getByRole("dialog",{name:"Mission Control items"}).getByRole("button",{name:/Synthetic UI observation/}).click();
  await editor.waitFor({state:"visible"});
  assert.equal(await editor.getByLabel("Reminder",{exact:true}).inputValue(),"Synthetic UI observation");
  await editor.getByRole("button",{name:"Close reminder",exact:true}).click();
  await p.getByRole("button",{name:/Reminders & observations/}).click();
  const inbox=p.getByRole("dialog",{name:"Reminders and observations",exact:true});
  const observationCard=inbox.locator('[data-reminder-id]').filter({hasText:"Synthetic UI observation"});
  await observationCard.waitFor({state:"visible"});
  assert.match(await observationCard.innerText(),/Check before diagnosing/);
  assert.match(await observationCard.innerText(),/Observation/);
  await observationCard.click();
  const detail=p.getByRole("dialog",{name:"Observation details and suggestions",exact:true});
  await detail.waitFor({state:"visible"});
  await detail.getByRole("heading",{name:"Synthetic UI observation",exact:true}).waitFor({state:"visible"});
  await detail.getByText("Check before diagnosing",{exact:true}).waitFor({state:"visible"});
  await detail.getByRole("heading",{name:"Suggestions from this record",exact:true}).waitFor({state:"visible"});
  await detail.getByRole("button",{name:"Edit record",exact:true}).click();
  await editor.waitFor({state:"visible"});
  assert.equal(await editor.getByLabel("Observation / notes").inputValue(),"Check before diagnosing");
  await editor.getByLabel("Reminder",{exact:true}).fill("Synthetic edited observation");
  await editor.getByRole("button",{name:"Save reminder",exact:true}).click();await saved(p);
  const editedCard=inbox.locator('[data-reminder-id]').filter({hasText:"Synthetic edited observation"});
  await editedCard.waitFor({state:"visible"});
  await editedCard.click();
  await detail.waitFor({state:"visible"});
  await detail.getByRole("button",{name:"Edit record",exact:true}).click();
  await editor.waitFor({state:"visible"});
  await editor.getByRole("button",{name:"Snooze 1 hour",exact:true}).click();await saved(p);
  await editedCard.click();
  await detail.waitFor({state:"visible"});
  await detail.getByRole("button",{name:"Edit record",exact:true}).click();
  await editor.waitFor({state:"visible"});
  // Done is a single action, not a maintenance-complete action.
  await editor.getByRole("button",{name:"Done",exact:true}).click();await saved(p);
  await chooseModal(inbox.locator('select[x-model="reminderListFilter"]'),"resolved");
  const resolvedSearch=await app(p,a=>a.searchGarageRecords('type:reminder status:resolved "Check before diagnosing"').map(r=>({id:r.data.id,group:r.group,target:r.target})));
  assert.equal(resolvedSearch.length,1);assert.equal(resolvedSearch[0].group,"Reminders");
  assert.equal(resolvedSearch[0].target.reminderId,resolvedSearch[0].id);
  await inbox.locator('[data-reminder-id]').filter({hasText:"Synthetic edited observation"}).click();
  await detail.waitFor({state:"visible"});
  await detail.getByRole("button",{name:"Edit record",exact:true}).click();
  await editor.waitFor({state:"visible"});
  const reopenState=await app(p,a=>({draftStatus:a.reminderDraft?.status,successor:a.reminderSuccessor?{id:a.reminderSuccessor.id,previousOccurrenceId:a.reminderSuccessor.previousOccurrenceId}:null,record:a.reminderRecords.find(r=>r.title==="Synthetic edited observation")}));
  assert.equal(reopenState.draftStatus,"resolved","Resolved reminder editor must load the resolved status: "+JSON.stringify(reopenState));
  assert.equal(reopenState.successor,null,"Non-recurring synthetic reminder must not have a successor: "+JSON.stringify(reopenState));
  const reopenButton=editor.getByRole("button",{name:"Reopen reminder",exact:true});
  assert.ok(await reopenButton.isVisible(),"Resolved non-recurring reminder must expose Reopen reminder: "+JSON.stringify(reopenState));
  await reopenButton.click();await saved(p);
  await chooseModal(inbox.locator('select[x-model="reminderListFilter"]'),"open");
  await inbox.getByRole("button",{name:/Synthetic edited observation/}).waitFor({state:"visible"});
  await inbox.getByRole("button",{name:"Close reminders"}).click();
  await p.reload();await saved(p);
  assert.equal(await app(p,a=>a.reminderRecords.find(r=>r.title==="Synthetic edited observation").status),"open");
  assert.equal(await app(p,a=>a.logs.length),1,"Reminder lifecycle must not create service history");
  // Search observation text rather than title and reopen the exact reminder.
  await p.getByRole("button",{name:"Search Garage",exact:true}).click();
  const reminderSearch=p.getByRole("dialog",{name:"Garage search"});
  await reminderSearch.getByRole("searchbox",{name:"Search Garage"}).fill('type:reminder status:open "Check before diagnosing"');
  await reminderSearch.getByRole("group",{name:"Result categories"}).getByRole("button",{name:/^Reminders \(1\)/}).click();
  await reminderSearch.getByRole("region",{name:"Reminders",exact:true}).getByRole("button",{name:/Synthetic edited observation/}).click();
  await editor.waitFor({state:"visible"});
  assert.equal(await editor.getByLabel("Reminder",{exact:true}).inputValue(),"Synthetic edited observation");
  assert.equal(await editor.getByLabel("Observation / notes").inputValue(),"Check before diagnosing");
  await editor.getByRole("button",{name:"Close reminder",exact:true}).click();
  assert.equal(await app(p,a=>a.searchGarageRecords("type:reminder status:resolved").length),0);
  assert.equal(await app(p,a=>a.searchGarageRecords("type:reminder vehicle:nonexistent").length),0);
  assert.equal(await app(p,a=>a.searchGarageRecords("type:reminder cost:>0").length),0);
  console.log(name,"reminder search notes, status and exact editor routing passed");
  const original=await app(p,a=>a.reminderRecords.find(r=>r.title==="Synthetic edited observation"));
  await app(p,(a,id)=>a.openReminder(id),original.id);
  await editor.waitFor({state:"visible"});
  await editor.getByText("More actions",{exact:true}).click();
  p.once("dialog",d=>d.accept());
  await editor.getByRole("button",{name:"Create maintenance plan",exact:true}).waitFor({state:"visible"});
  await editor.getByRole("button",{name:"Create repair project",exact:true}).click();
  const projectDialog=p.getByRole("dialog",{name:"Project detail",exact:true});
  await projectDialog.waitFor({state:"visible"});await saved(p);
  const observation=projectDialog.getByRole("region",{name:"Original observation"});
  await observation.getByText("Check before diagnosing",{exact:true}).waitFor({state:"visible"});
  const converted=await app(p,(a,id)=>a.projects.find(p=>p.reminderOrigin?.reminderId===id),original.id);
  assert.equal(converted.status,"Planned");assert.deepEqual(converted.partRequirements,[]);
  assert.deepEqual(await app(p,(a,id)=>a.reminderRecords.find(r=>r.id===id),original.id),original);
  await observation.getByRole("button",{name:"Open original reminder →"}).click();
  await editor.waitFor({state:"visible"});
  await editor.getByText("More actions",{exact:true}).click();
  await editor.getByRole("button",{name:"Open linked repair project",exact:true}).click();
  await projectDialog.waitFor({state:"visible"});
  assert.equal(await app(p,(a,id)=>a.projects.filter(p=>p.reminderOrigin?.reminderId===id).length,original.id),1);
  await projectDialog.getByRole("button",{name:"Close project",exact:true}).click();
  await p.reload();await saved(p);
  assert.equal(await app(p,(a,id)=>a.projects.find(p=>p.id===id).reminderOrigin.note,converted.id),"Check before diagnosing");
  assert.equal(await app(p,a=>a.logs.length),1);
  console.log(name,"explicit reminder conversion, two-way navigation, duplicate prevention and reload passed");
  // Seed a legacy recurring record through the existing storage operation; the simple capture UI no longer offers recurrence.
  assert.equal(await app(p,a=>a.commitReminderChange("create",{draft:{scope:"vehicle",vehicleId:String(a.activeVehicle.id),title:"Synthetic recurring inspection",note:"",priority:"normal",dueDate:"2026-01-01",dueTime:"",dueMileage:null,repeatKind:"days",repeatEvery:7}})),true);await saved(p);
  const recurring=await app(p,a=>a.reminderRecords.find(r=>r.title==="Synthetic recurring inspection"));
  assert.equal(recurring.repeatEvery,7);
  await app(p,(a,id)=>a.openReminder(id),recurring.id);await editor.waitFor({state:"visible"});
  p.once("dialog",d=>d.accept());
  await editor.getByRole("button",{name:"Done & repeat",exact:true}).click();await saved(p);
  const occurrences=await app(p,(a,id)=>a.reminderRecords.filter(r=>r.id===id||r.previousOccurrenceId===id),recurring.id);
  assert.equal(occurrences.length,2);assert.equal(occurrences.find(r=>r.id===recurring.id).status,"resolved");
  const successor=occurrences.find(r=>r.previousOccurrenceId===recurring.id);assert.equal(successor.status,"open");
  const expectedDate=await app(p,a=>{const d=new Date(a.toolToday()+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+7);return d.toISOString().slice(0,10)});
  assert.equal(successor.dueDate,expectedDate);
  await p.reload();await saved(p);
  assert.equal(await app(p,(a,id)=>a.reminderRecords.find(r=>r.previousOccurrenceId===id).id,recurring.id),successor.id);
  assert.equal(await app(p,a=>a.logs.length),1);
  console.log(name,"recurring reminder UI, resolved occurrence history and reload passed");
  // Convert the current occurrence independently; no service log or stock mutation.
  await app(p,(a,id)=>a.openReminder(id),successor.id);await editor.waitFor({state:"visible"});
  const beforePlan=await app(p,a=>({logs:a.logs,inventory:a.inventory,records:a.reminderRecords}));
  p.once("dialog",d=>d.accept());
  assert.equal(await editor.getByRole("button",{name:"Create maintenance plan",exact:true}).count(),0);
  assert.equal(await app(p,a=>a.convertReminderToMaintenancePlan()),true);await saved(p);
  await tab(p,"maintenance");
  const plan=await app(p,(a,id)=>a.maintenancePlans.find(x=>x.reminderOrigin?.reminderId===id),successor.id);
  assert.equal(plan.status,"Planned");assert.equal(plan.scheduleId,null);assert.deepEqual(plan.parts,[]);
  assert.deepEqual(await app(p,a=>({logs:a.logs,inventory:a.inventory,records:a.reminderRecords})),beforePlan);
  const reminderPlanCard=p.locator('[data-garage-search-target="plan:'+plan.id+'"]');
  await reminderPlanCard.getByRole("button",{name:"Open original reminder →"}).click();await editor.waitFor({state:"visible"});
  await editor.getByText("More actions",{exact:true}).click();
  await editor.getByRole("button",{name:"Open linked maintenance plan",exact:true}).click();await reminderPlanCard.waitFor({state:"visible"});
  assert.equal(await app(p,(a,id)=>a.maintenancePlans.filter(x=>x.reminderOrigin?.reminderId===id).length,successor.id),1);
  await p.reload();await saved(p);
  assert.equal(await app(p,(a,id)=>a.maintenancePlans.find(x=>x.id===id).reminderOrigin.reminderId,plan.id),successor.id);
  console.log(name,"reminder maintenance conversion, two-way routing, duplicate prevention and reload passed");
  console.log(name,"universal reminder capture, mobile inbox, edit, snooze, resolve, reopen and reload passed");

 }finally{await ctx.close();}
}
// Use an independent browser profile and switch the assets on one origin.
// The legacy V9 fixture above remains unchanged; it predates library documents.
async function verifyDocumentRecovery(browser,name){
 const ctx=await browser.newContext({serviceWorkers:"block"});
 try{
  const p=await ctx.newPage();
  await p.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
  await ctx.addInitScript(state=>{if(!sessionStorage.getItem("document-recovery-seeded")){localStorage.setItem("motornote_pro_app_state",JSON.stringify(state));sessionStorage.setItem("document-recovery-seeded","1");}},fixture);
  await p.goto(origin+"/garage?document-recovery=before");await saved(p);
  const expected=await app(p,async a=>{
   const part={id:"recovery-document-part",partNumber:"DOC-FIXTURE",description:"Synthetic part",quantity:0,reservedQuantity:0,unitCost:0};
   a.inventory=[part,...a.inventory];
   const bytes=new Uint8Array(2*1024*1024).fill(59);
   bytes.set(new TextEncoder().encode("%PDF-1.4"));
   const source=await window.MotorNoteCapture.receiptFile(new File([bytes],"Recovery original.pdf",{type:"application/pdf"}),{maxBytes:15*1024*1024});
   const text="Synthetic rollback document original";
   const textHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
   const row={id:"document-"+source.sha256,name:source.name,kind:"invoice",source,text,textHash,links:[{kind:"part",id:part.id,label:"Recovery fixture part"}]};
   a.sourceDocuments=[row,...a.sourceDocuments];
   if(!await a.saveToStorage("Document recovery fixture"))throw Error(a.lastSaveError||"Document fixture save failed");
   return {id:row.id,sha256:source.sha256,size:source.size,links:row.links};
  });
  const snapshot=()=>app(p,async(a,expected)=>{
   const {readReviewSnapshot}=await import("/garage-sync-review.mjs");
   const saved=await a.loadGarageState(),row=saved.sourceDocuments.find(d=>d.id===expected.id);
   const ids=(await readReviewSnapshot(a.garageDB)).pending.filter(b=>b.operations.some(op=>op.collection==="sourceDocuments"&&op.recordId===expected.id)).map(b=>b.id);
   const portable=await a.portableGarageState();
   const report=await window.MotorNoteBackup.inspect(portable,a.appSchemaVersion,window.MotorNoteInventoryEngine.audit);
   const hash=async source=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",Uint8Array.from(atob(source.base64),c=>c.charCodeAt(0)))),b=>b.toString(16).padStart(2,"0")).join("");
   return {sha256:await hash(row.source),size:row.source.size,links:row.links,ids,exportSha256:await hash(portable.sourceDocuments.find(d=>d.id===expected.id).source),portable:report.portable};
  },expected);
  const before=await snapshot();
  assert.equal(before.sha256,expected.sha256);assert.equal(before.size,expected.size);assert.deepEqual(before.links,expected.links);
  assert.equal(before.ids.length,1,"The original must be pending in the journal");
  assert.equal(before.exportSha256,expected.sha256);assert.equal(before.portable,true);
  documentRollbackMode=true;
  try{
   const response=await p.goto(origin+"/garage?document-recovery=pinned");
   assert.equal(response?.headers()["x-test-recovery-commit"],documentRollbackCommit);
   await saved(p);
   assert.deepEqual(await snapshot(),before,"Document-aware recovery startup must preserve exact bytes, links, journal and portable export");
  }finally{documentRollbackMode=false;}
  const response=await p.goto(origin+"/garage?document-recovery=return");
  assert.equal(response?.status(),200);assert.equal(response?.headers()["x-test-recovery-commit"],undefined);
  await saved(p);assert.deepEqual(await snapshot(),before,"Current build must reopen the recovered records without duplicating pending operations");
  console.log(name,"document-aware recovery preserved original bytes, links, pending journal and portable export");
 }finally{await ctx.close();}
}
async function verifyHistoricalServiceReview(browser,name){
 const ctx=await browser.newContext({viewport:{width:390,height:844}});
 try{
 const p=await ctx.newPage();await p.goto(origin+"/garage");await saved(p);
 const initial=await app(p,async a=>{
  const v=a.vehicles.find(v=>v.id==="scion-xb");a.activeVehicleId=v.id;v.odometer=80000;
  a.logs=[{id:"service-review-fixture-old",vehicleId:v.id,vehicle:v.name,serviceType:"Spark plugs replaced",date:"2022-05-01",mileage:30000,cost:null,attachments:[],history:[]},{id:"service-review-fixture-filter",vehicleId:v.id,vehicle:v.name,serviceType:"Air filter replaced",date:"2023-06-01",mileage:45000,cost:null,attachments:[],history:[]}];
  a.inventory=[];a.inventoryLedger=[];a.projects=[];a.maintenancePlans=[];a.archivedMaintenance=[];
  if(!await a.saveToStorage("Historical service fixture"))throw Error(a.lastSaveError);
  const projection=a.predictiveForVehicle(v),spark=projection.find(x=>x.id==="spark_plugs"),oil=projection.find(x=>x.id==="oil");return {spark:{last:spark.lastPerformedDate,due:spark.nextDueMileage,status:spark.status},oil:{status:oil.status,due:oil.nextDueMileage},logs:JSON.stringify(a.logs),stock:JSON.stringify(a.inventory),ledger:JSON.stringify(a.inventoryLedger)};
 });await saved(p);assert.deepEqual(initial.spark,{last:"2022-05-01",due:60000,status:"Red"});assert.deepEqual(initial.oil,{status:"Review",due:null});
 await p.getByRole("navigation",{name:"MotorNote navigation"}).getByRole("button",{name:"Service",exact:true}).click();await tab(p,"service");
 const workspace=p.locator('[data-garage-tab="service"]');
 await workspace.getByText("Recorded as: Air filter replaced",{exact:true}).waitFor({state:"visible"});
 assert.equal(await workspace.getByText("Reminder baseline",{exact:false}).count(),0);
 await workspace.getByRole("button",{name:"Maintenance planner & reconciliation",exact:true}).click();await tab(p,"maintenance");
 const row=p.locator('[data-service-review-row="spark_plugs"]');await row.getByText("Last documented service: 2022-05-01",{exact:false}).waitFor({state:"visible"});
 await row.getByRole("button",{name:"Skip historical occurrence…",exact:true}).click();
 const d=p.getByRole("dialog",{name:"Review historical service occurrence"});await d.waitFor({state:"visible"});
 await d.getByRole("button",{name:"Done previously, no completion record",exact:true}).click();
 await d.getByRole("checkbox").check();await d.getByText("Next planned thresholds: 110,000 mi",{exact:false}).waitFor({state:"visible"});
 await d.getByRole("button",{name:"Save skipped occurrence",exact:true}).click();await d.waitFor({state:"hidden"});await saved(p);
 await row.getByText("Skipped historical occurrence — not a service record",{exact:true}).waitFor({state:"visible"});
 const after=await app(p,a=>{const v=a.vehicles.find(v=>v.id==="scion-xb"),q=a.predictiveForVehicle(v).find(x=>x.id==="spark_plugs");return {last:q.lastPerformedDate,due:q.nextDueMileage,status:q.status,logs:JSON.stringify(a.logs),stock:JSON.stringify(a.inventory),ledger:JSON.stringify(a.inventoryLedger)};});
 assert.deepEqual(after,{last:"2022-05-01",due:110000,status:"Green",logs:initial.logs,stock:initial.stock,ledger:initial.ledger});
 await p.reload();await saved(p);await p.getByRole("navigation",{name:"MotorNote navigation"}).getByRole("button",{name:"Service",exact:true}).click();await tab(p,"service");
 await p.locator('[data-garage-tab="service"]').getByRole("button",{name:"Maintenance planner & reconciliation",exact:true}).click();await tab(p,"maintenance");
 await row.getByRole("button",{name:"Undo skipped occurrence…",exact:true}).click();await d.waitFor({state:"visible"});await d.getByRole("checkbox").check();await d.getByRole("button",{name:"Confirm undo",exact:true}).click();await d.waitFor({state:"hidden"});await saved(p);
 assert.equal(await app(p,a=>a.predictiveItems.find(x=>x.id==="spark_plugs").status),"Red");
 await row.getByRole("button",{name:"Skip historical occurrence…",exact:true}).waitFor({state:"visible"});
 console.log(name,"all-date history, canonical display, unknown review, non-completion skip, reload and undo passed");
 }finally{await ctx.close();}
}
async function verifyPredictiveInventory(browser,name){
 const ctx=await browser.newContext({viewport:{width:390,height:844}});
 try{
  const p=await ctx.newPage();
  // Mock the explicit reference download at the fetch boundary, not the network
  // route callback: WebKit may service a cross-origin fetch via its service worker.
  // The independent route guard still rejects any real third-party image request.
  const photoFixture="iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAF0lEQVR4nGPUCNjHwMDAwMDAxAADCBYAIcoBPKnMAoIAAAAASUVORK5CYII=";
  const photoRequestLog=()=>p.evaluate(()=>JSON.parse(sessionStorage.getItem("motornote-test-vehicle-photo-requests")||"[]"));
  let unexpectedPhotoNetwork=0;
  await ctx.route(/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\/thumb\//,route=>{unexpectedPhotoNetwork++;return route.abort();});
  await ctx.addInitScript(({origin,photoFixture})=>{
   if(location.origin!==origin)return;
   const nativeFetch=window.fetch.bind(window);
   window.fetch=async(input,options={})=>{
    const url=typeof input==="string"?input:input instanceof URL?input.href:input?.url;
    if(!/^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\/thumb\//.test(url||""))return nativeFetch(input,options);
    const key="motornote-test-vehicle-photo-requests",calls=JSON.parse(sessionStorage.getItem(key)||"[]");
    calls.push({url,mode:options.mode,credentials:options.credentials,referrerPolicy:options.referrerPolicy,redirect:options.redirect,abortable:!!options.signal});
    sessionStorage.setItem(key,JSON.stringify(calls));
    return new Response(Uint8Array.from(atob(photoFixture),c=>c.charCodeAt(0)),{status:200,headers:{"content-type":"image/png"}});
   };
  },{origin,photoFixture});
  await p.goto(origin+"/garage");await saved(p);
  const fixture=await app(p,async a=>{
   const active=a.vehicles[0],v=a.vehicles[1];if(!v)throw Error("Expected a second vehicle template");
   const schedule=a.schedules.find(s=>s.vehicleId===v.id)||a.schedules.find(s=>!s.vehicleId);
   if(!schedule)throw Error("Expected vehicle schedule");
   a.activeVehicleId=active.id;v.odometer=schedule.intervalMiles*3;
   a.logs.push({id:"predictive-fixture-history",vehicleId:v.id,vehicle:v.name,mileage:100,date:"2026-08-01",serviceType:schedule.serviceName,attachments:[],history:[]});
   a.inventory.push({id:"predictive-fixture-part",description:"Fixture maintenance part",partNumber:"PRED-PART",quantity:2,reservedQuantity:0,unit:"each",unitCost:4,vehicleCompatibility:v.name},{id:"predictive-fixture-fluid",description:"Fixture maintenance fluid",partNumber:"PRED-FLUID",quantity:5,reservedQuantity:0,unit:"qt",unitCost:3,vehicleCompatibility:v.name});
   if(!await a.saveToStorage("Predictive inventory fixture"))throw Error(a.lastSaveError);
   a.currentTab="dashboard";
   const item=a.missionPrediction(a.garageMission.next)[0];if(!item)throw Error("Expected predictive next best action");
   return {vehicleId:v.id,vehicleName:v.name,activeId:active.id,itemId:item.id,serviceName:item.serviceName,mileage:v.odometer};
  });await saved(p);await tab(p,"dashboard");
  const vehicleDashboard=p.getByRole("region",{name:"Active vehicle dashboard"});
  await vehicleDashboard.waitFor({state:"visible"});
  const modelPhotos=await app(p,a=>({scion:a.vehicleReferencePhoto({name:"2006 Scion xB"}),subaru:a.vehicleReferencePhoto({name:"2019 Subaru Crosstrek Limited"}),other:a.vehicleReferencePhoto({name:"2020 Subaru Crosstrek"})}));
  assert.match(modelPhotos.scion.url,/2006_Scion_xB/);assert.match(modelPhotos.subaru.url,/2019_Subaru_Corsstrek/);assert.equal(modelPhotos.other,null);
  const modelImage=vehicleDashboard.locator(".mn-vehicle-hero").getByRole("img",{name:"Vehicle model reference photo"});
  assert.equal(await modelImage.count(),0,"Fresh dashboard must not request model photos");assert.equal((await photoRequestLog()).length,0);
  const dashboardState=()=>app(p,a=>JSON.stringify({activeId:a.activeVehicleId,vehicles:a.vehicles,logs:a.logs,inventory:a.inventory,projects:a.projects,ledger:a.inventoryLedger}));
  const beforeDashboard=await dashboardState();
  const viewport=p.viewportSize();
  try{for(const width of [320,390,1024]){
   await p.setViewportSize({width,height:844});
   const g=await vehicleDashboard.evaluate(el=>{const rect=el.getBoundingClientRect();const buttons=[...el.querySelectorAll("button")].filter(b=>b.getClientRects().length&&!b.closest("dialog"));return {fits:rect.left>=-1&&rect.right<=innerWidth+1,overflow:el.scrollWidth-el.clientWidth,tappable:buttons.every(b=>b.getBoundingClientRect().height>=44)};});
   assert.equal(g.fits,true);assert.ok(g.overflow<=1);assert.equal(g.tappable,true);
  }}finally{await p.setViewportSize(viewport);}
  await vehicleDashboard.getByRole("button",{name:"Review Engine health estimate",exact:true}).click();
  const healthDialog=p.getByRole("dialog",{name:"Vehicle health",exact:true});
  await healthDialog.waitFor({state:"visible"});await healthDialog.getByText("Engine health estimate",{exact:true}).waitFor({state:"visible"});
  assert.match(await healthDialog.textContent(),/not a mechanical diagnosis/);
  await healthDialog.getByText("Model reference, not your actual vehicle.",{exact:false}).waitFor({state:"visible"});
  assert.equal((await photoRequestLog()).length,0,"Opening health details must not contact an external source");
  await healthDialog.getByRole("button",{name:"Save model photo for offline use",exact:true}).click();
  await healthDialog.getByRole("status").filter({hasText:"Model photo saved on this device for offline use."}).waitFor({state:"visible"});
  assert.deepEqual(await photoRequestLog(),[{url:await app(p,a=>a.vehicleReferencePhoto(a.activeVehicle).url),mode:"cors",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",abortable:true}]);assert.equal(unexpectedPhotoNetwork,0);
  await healthDialog.getByRole("button",{name:"Close vehicle details"}).click();await healthDialog.waitFor({state:"hidden"});
  await modelImage.waitFor({state:"visible"});assert.match(await modelImage.getAttribute("src"),/^data:image\/png;base64,/);
  await p.waitForFunction(()=>document.querySelector(".mn-vehicle-hero img")?.naturalWidth>0);
  await ctx.setOffline(true);
  try{await app(p,a=>{a.currentTab="projects";});await tab(p,"projects");await app(p,a=>{a.currentTab="dashboard";});await tab(p,"dashboard");await modelImage.waitFor({state:"visible"});assert.match(await modelImage.getAttribute("src"),/^data:image\/png;base64,/);assert.equal((await photoRequestLog()).length,1);assert.equal(unexpectedPhotoNetwork,0);}finally{await ctx.setOffline(false);}
  console.log(name,"model reference photos require explicit download, then survive offline rendering without further requests");
  await vehicleDashboard.getByRole("button",{name:/Next scheduled maintenance/}).click();
  const scheduleDialog=p.getByRole("dialog",{name:"Scheduled maintenance",exact:true});await scheduleDialog.waitFor({state:"visible"});
  await scheduleDialog.getByRole("button",{name:"Close vehicle details"}).click();await scheduleDialog.waitFor({state:"hidden"});
  await vehicleDashboard.getByRole("button",{name:"Review vehicle projects"}).click();
  const projectsDialog=p.getByRole("dialog",{name:"Vehicle projects",exact:true});await projectsDialog.waitFor({state:"visible"});
  await projectsDialog.getByRole("button",{name:"View projects",exact:true}).click();await tab(p,"projects");
  await app(p,a=>{a.currentTab="dashboard";});await tab(p,"dashboard");
  await vehicleDashboard.getByRole("button",{name:"Review recent service"}).click();
  const recentDialog=p.getByRole("dialog",{name:"Recent service",exact:true});await recentDialog.waitFor({state:"visible"});
  await recentDialog.getByRole("button",{name:"Close vehicle details"}).click();await recentDialog.waitFor({state:"hidden"});
  assert.equal(await dashboardState(),beforeDashboard,"Vehicle dashboard navigation must not mutate service or stock records");
  console.log(name,"vehicle dashboard 320/390/1024px, health evidence, maintenance, projects and service modals passed");
  const card=p.locator('[data-garage-tab="dashboard"] [data-predictive-card]');
  await card.waitFor({state:"visible"});
  for(const label of ["Urgency Meter","NEXT DUE MI","REMAINING MI","ESTIMATED DUE","REMAINING DAYS","Prediction Basis","Confidence"])assert.match(await card.textContent(),new RegExp(label));
  assert.match(await card.textContent(),/Overdue/);
  await card.getByRole("button",{name:"Use / Assign Inventory"}).click();
  assert.deepEqual(await app(p,a=>({id:a.predictiveService.vehicleId,vehicle:a.newRepairForm.vehicle,mileage:a.newRepairForm.mileage})),{id:fixture.vehicleId,vehicle:fixture.vehicleName,mileage:fixture.mileage});
  const section=p.getByRole("region",{name:"Maintenance inventory"});await section.waitFor({state:"visible"});
  await section.getByRole("button",{name:"+ Add inventory used",exact:true}).click();
  const picker=p.getByRole("dialog",{name:"Select maintenance inventory"});await picker.waitFor({state:"visible"});
  const search=picker.getByLabel("Search maintenance inventory");await search.fill("PRED-PART");
  await picker.getByRole("button",{name:/Fixture maintenance part/}).click();
  await search.fill("PRED-FLUID");await picker.getByRole("button",{name:/Fixture maintenance fluid/}).click();
  await picker.getByLabel("Selected maintenance quantity").fill("1.5");
  await picker.getByRole("button",{name:"Add selected (2)",exact:true}).click();
  await picker.waitFor({state:"hidden"});await section.waitFor({state:"visible"});
  assert.equal(await section.getByLabel("Maintenance quantity").count(),2);
  const receipt=await app(p,a=>window.MotorNoteCapture.parseReceiptText("Order Summary\nOrder placed March 23, 2022 Order # 111-1111111-1111111\nOrder Summary\nItem(s) Subtotal: $17.88\nShipping &\nHandling: $0.00\nTotal before tax: $17.88\nEstimated tax to be collected: $1.25\nGift Card Amount: -$19.13\nGrand Total: $0.00\nCompatible with Echo/Scion xA/xB Reusable & Washable Replacement High Flow Drop-in Air Filter (Red)\nSold by: Auto Dynasty\nSupplied by: Other\n$17.88\nCustomer Service About Amazon"));
  assert.equal(receipt.orderedDate,"2022-03-23");assert.equal(receipt.lines.length,1);assert.equal(receipt.lines[0].unitCost,17.88);assert.equal(receipt.lines[0].quantity,1);assert.equal(receipt.receiptTotals.giftCard,-19.13);assert.equal(receipt.receiptTotals.purchaseTotal,19.13);assert.equal(receipt.receiptTotals.total,0);assert.equal(receipt.receiptSelection,true);
  const snapshot=()=>app(p,a=>({stock:a.inventory.filter(x=>String(x.id).startsWith("predictive-fixture-")).map(x=>[x.id,x.quantity]),logs:a.logs.filter(l=>String(l.id).startsWith("predictive-service-")).length,ledger:a.inventoryLedger.filter(e=>e.reference?.action==="predictive-maintenance-use").length}));
  const before=await snapshot();assert.equal(before.logs,0);assert.deepEqual(before.stock.map(x=>x[1]),[2,5]);
  await app(p,a=>{const save=a.saveToStorage;a.saveToStorage=async function(){a.saveToStorage=save;return false;};});
  assert.equal(await app(p,a=>a.savePredictiveService()),false);assert.deepEqual(await snapshot(),before);
  await ctx.setOffline(true);
  assert.equal(await app(p,a=>a.savePredictiveService()),true);await saved(p);
  const after=await snapshot();assert.deepEqual(after.stock.map(x=>x[1]),[1,3.5]);assert.equal(after.logs,1);assert.equal(after.ledger,2);
  const evidence=await app(p,(a,f)=>{const log=a.logs.find(l=>String(l.id).startsWith("predictive-service-")),vehicle=a.vehicles.find(v=>v.id===f.vehicleId),prediction=a.predictiveForVehicle(vehicle).find(x=>x.id===f.itemId);return {vehicleId:log.vehicleId,serviceName:log.serviceType,cost:log.materialConsumedValue,parts:log.installedParts.length,last:prediction.lastPerformedMileage,status:prediction.status,issues:a.inventoryIntegrity.ledgerIssues.length};},fixture);
  assert.deepEqual(evidence,{vehicleId:fixture.vehicleId,serviceName:fixture.serviceName,cost:8.5,parts:2,last:fixture.mileage,status:"Green",issues:0});
  await ctx.setOffline(false);await p.reload();await saved(p);assert.deepEqual(await snapshot(),after);
  assert.match(await app(p,(a,id)=>a.cachedVehicleReferencePhoto(a.vehicles.find(v=>String(v.id)===String(id))),fixture.activeId),/^data:image\/png;base64,/);assert.equal((await photoRequestLog()).length,1);assert.equal(unexpectedPhotoNetwork,0);
  const duplicate=await app(p,async(a,f)=>{const v=a.vehicles.find(v=>v.id===f.vehicleId);const item=a.predictiveForVehicle(v).find(x=>x.id===f.itemId);a.openPredictiveService({...item,vehicleId:v.id,vehicleName:v.name});return {saved:await a.savePredictiveService(),error:a.predictiveServiceError};},fixture);
  assert.equal(duplicate.saved,false);assert.match(duplicate.error,/matching service record/);assert.deepEqual(await snapshot(),after);
  await app(p,a=>{a.modals.newRepair=false;a.openVendorDraft();});
  const mode=p.getByRole("region",{name:"Purchase recording mode"});await mode.waitFor({state:"visible"});
  await mode.getByRole("button",{name:/Historical purchase/}).click();
  const historical=await app(p,async a=>{
   const before=JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,logs:a.logs});
   Object.assign(a.vendorDraft,{vendor:"Amazon",orderNumber:"historical-fixture",orderedDate:"2022-03-23",lines:[{...a.newVendorLine(),description:"Fixture maintenance part",partNumber:"PRED-PART",quantity:1,unitCost:17.88,unit:"each",vehicleCompatibility:a.vehicles[1].name,inventoryId:"predictive-fixture-part"}]});
   await a.saveVendorDraft();
   const order=a.vendorOrders.find(o=>o.orderNumber==="historical-fixture");
   return {status:order?.status,link:order?.lines[0].inventoryId,unchanged:before===JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,logs:a.logs}),open:a.vendorOrders.filter(o=>["Ordered","Partially received"].includes(o.status)).some(o=>o.orderNumber==="historical-fixture")};
  });
  assert.deepEqual(historical,{status:"Historical",link:"predictive-fixture-part",unchanged:true,open:false});await saved(p);
  await p.reload();await saved(p);
  assert.equal(await app(p,a=>a.vendorOrders.find(o=>o.orderNumber==="historical-fixture")?.status),"Historical");
  const historicalService=await app(p,async a=>{
   const v=a.vehicles[1],item=a.predictiveForVehicle(v).find(x=>x.id==="subaru_air_filter");
   a.openPredictiveService({...item,vehicleId:v.id,vehicleName:v.name});
   const row=a.historicalReceiptChoices.find(x=>x.orderNumber==="historical-fixture");if(!row)throw Error("Missing historical purchase choice");
   const serviceDate=a.toolToday(),serviceMileage=Math.max(0,Number(v.odometer)-10);
   a.newRepairForm.date=serviceDate;a.newRepairForm.mileage=serviceMileage;a.newRepairForm.cost=5;
   a.selectHistoricalReceipt(row);
   if(a.newRepairForm.date!==serviceDate||a.newRepairForm.mileage!==serviceMileage||a.newRepairForm.cost!==5)throw Error("Historical purchase selection changed entered service details");
   if(a.predictiveService.scheduleId!==item.id||a.predictiveService.vehicleId!==v.id)throw Error("Historical purchase selection changed recommendation identity");
   if(await a.savePredictiveService())throw Error("Historical work confirmation must remain explicit");
   const before=JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders});
   a.historicalServiceVerified=true;
   if(!await a.savePredictiveService())throw Error(a.predictiveServiceError);
   const log=a.logs.find(l=>l.historicalPurchaseLinks?.length),order=a.vendorOrders.find(o=>o.orderNumber==="historical-fixture");
   return {unchanged:before===JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders}),links:log.historicalPurchaseLinks.length,remaining:a.historicalReceiptRemaining(order,order.lines[0]),cost:log.cost,correctSchedule:log.scheduleId===item.id,correctDate:log.date===serviceDate,correctMileage:log.mileage===serviceMileage};
  });
  assert.deepEqual(historicalService,{unchanged:true,links:1,remaining:0,cost:5,correctSchedule:true,correctDate:true,correctMileage:true});await saved(p);
  await p.reload();await saved(p);
  assert.equal(await app(p,a=>a.logs.filter(l=>l.historicalPurchaseLinks?.length).length),1);
  const component=await app(p,async a=>{
   const v=a.vehicles[1],base=a.schedules.find(s=>s.vehicleId===v.id&&s.id==="subaru_air_filter"),order=a.vendorOrders.find(o=>o.orderNumber==="historical-fixture");
   const before=JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,logs:a.logs,orders:a.vendorOrders});
   a.openInstalledComponent(order,order.lines[0]);
   Object.assign(a.installedComponentDraft,{vehicleId:String(v.id),kind:"reusable",name:"Synthetic reusable filter",date:a.toolToday(),mileage:v.odometer,override:true,baseScheduleId:base.id,serviceName:"Inspect and clean fixture filter",intervalMiles:5000,intervalDays:180,intervalSource:"Synthetic test interval",verified:true});
   const saved=await a.saveInstalledComponent();if(!saved)throw Error(a.installedComponentError);
   const live=a.vehicles.find(x=>x.id===v.id),record=live.motorNoteInstalledComponentsV1[0],items=a.predictiveForVehicle(live);
   return {id:record.id,scheduleId:record.schedule.id,base:base.id,vehicleId:v.id,unchanged:before===JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,logs:a.logs,orders:a.vendorOrders}),baseHidden:!items.some(x=>x.id===base.id),due:items.find(x=>x.id===record.schedule.id)?.nextDueMileage,expected:v.odometer+5000};
  });
  assert.equal(component.unchanged,true);assert.equal(component.baseHidden,true);assert.equal(component.due,component.expected);
  await p.reload();await saved(p);
  assert.equal(await app(p,(a,c)=>a.predictiveForVehicle(a.vehicles.find(v=>v.id===c.vehicleId)).find(x=>x.id===c.scheduleId)?.serviceName,component),"Inspect and clean fixture filter");
  const completed=await app(p,async(a,c)=>{const v=a.vehicles.find(v=>v.id===c.vehicleId),item=a.predictiveForVehicle(v).find(x=>x.id===c.scheduleId);a.openPredictiveService({...item,vehicleId:v.id,vehicleName:v.name});a.newRepairForm.mileage=Number(v.odometer)+50;return await a.savePredictiveService();},component);
  assert.equal(completed,true);await saved(p);
  assert.equal(await app(p,(a,c)=>a.predictiveForVehicle(a.vehicles.find(v=>v.id===c.vehicleId)).find(x=>x.id===c.scheduleId)?.nextDueMileage,component),component.expected+50);
  const stockReconciliation=await app(p,async a=>{
   const v=a.vehicles[1];
   a.modals.newRepair=false;
   a.openVendorDraft();a.setVendorImportMode("historical");
   Object.assign(a.vendorDraft,{vendor:"Fixture",orderNumber:"historical-stock-fixture",orderedDate:"2022-04-01",lines:[{...a.newVendorLine(),description:"Synthetic historical spare",partNumber:"HIST-SPARE",quantity:2,unitCost:10,unit:"each",vehicleCompatibility:v.name}]});
   await a.saveVendorDraft();const order=a.vendorOrders.find(o=>o.orderNumber==="historical-stock-fixture");if(!order)throw Error(a.vendorError);
   const beforeLogs=JSON.stringify(a.logs);
   a.openHistoricalStock(order,order.lines[0]);Object.assign(a.historicalStockDraft,{quantity:1,verified:true});
   if(!await a.saveHistoricalStock())throw Error(a.historicalStockError);
   const live=a.vendorOrders.find(o=>o.id===order.id),line=live.lines[0],part=a.inventory.find(p=>p.id===line.inventoryId);
   return {orderId:live.id,stockId:part.id,qty:part.quantity,cost:part.unitCost,status:live.status,received:line.receivedQuantity,remaining:a.historicalReceiptRemaining(live,line),logsUnchanged:beforeLogs===JSON.stringify(a.logs),issues:a.inventoryIntegrity.ledgerIssues.length};
  });
  assert.equal(stockReconciliation.qty,1);assert.equal(stockReconciliation.cost,10);assert.equal(stockReconciliation.status,"Historical");assert.equal(stockReconciliation.received,0);assert.equal(stockReconciliation.remaining,1);assert.equal(stockReconciliation.logsUnchanged,true);assert.equal(stockReconciliation.issues,0);
  await p.reload();await saved(p);
  const reconciliationPersisted=await app(p,async(a,c)=>{const order=a.vendorOrders.find(o=>o.id===c.orderId),line=order.lines[0];a.openHistoricalStock(order,line);Object.assign(a.historicalStockDraft,{quantity:1,verified:true});const repeated=await a.saveHistoricalStock();a.historicalStockDraft=null;return {repeated,quantity:a.inventory.find(p=>p.id===c.stockId).quantity,registration:line.historicalStockRegistration.quantity};},stockReconciliation);
  assert.deepEqual(reconciliationPersisted,{repeated:false,quantity:1,registration:1});

  // Planned-service completion is a separate UI from the predictive Home form.
  await app(p,async a=>{
   const v=a.vehicles[1];a.currentTab="maintenance";
   const make=(id,description,quantity,unit,unitCost)=>({id,description,partNumber:id,quantity,reservedQuantity:0,unit,unitCost,vehicleCompatibility:v.name});
   a.inventory.push(make("completion-filter","Fixture completion filter",2,"each",6),make("completion-oil","Fixture completion oil",5,"qt",4),make("completion-washer","Fixture completion washer",2,"each",1));
   const plan={id:"completion-picker-plan",vehicleId:v.id,title:"Fixture planned oil service",status:"In Progress",estimatedMin:0,estimatedMax:0,parts:[{inventoryId:"completion-filter",quantity:1,reserved:true,description:"Fixture completion filter"},{inventoryId:"completion-washer",quantity:1,reserved:true,description:"Fixture completion washer"}],tasks:[]};
   a.maintenancePlans.push(plan,{id:"completion-other-plan",vehicleId:v.id,title:"Other reserved service",status:"Parts Reserved",parts:[{inventoryId:"completion-oil",quantity:2,reserved:true}],tasks:[]});
   if(!await a.saveToStorage("Completion picker fixture"))throw Error(a.lastSaveError);
   a.openCompleteMaintenance(plan);
  });await saved(p);
  const completion=p.getByRole("dialog",{name:"Complete service",exact:true});
  const completionPicker=p.getByRole("dialog",{name:"Select service parts and materials"});
  const completionSnapshot=()=>app(p,a=>({stock:a.inventory.filter(x=>String(x.id).startsWith("completion-")).map(x=>[x.id,x.quantity]),plan:a.maintenancePlans.find(x=>x.id==="completion-picker-plan"),logs:a.logs.filter(x=>x.maintenancePlanId==="completion-picker-plan"),ledger:a.inventoryLedger.filter(e=>e.reference?.action==="maintenance-plan-use").length}));
  const originalCompletion=await completionSnapshot();
  await completion.getByRole("button",{name:"Choose inventory used"}).click();
  await completionPicker.getByLabel("Search service inventory").fill("completion-oil");
  await completionPicker.getByRole("button",{name:/Fixture completion oil/}).click();
  await completionPicker.getByRole("button",{name:"Cancel",exact:true}).click();
  assert.deepEqual(await completionSnapshot(),originalCompletion,"Cancel must not mutate plan, stock, or ledger");
  assert.equal(await app(p,a=>a.completeMaintenanceForm.parts.length),2);
  await completion.getByRole("button",{name:"Choose inventory used"}).click();
  await completionPicker.getByRole("button",{name:"Remove Fixture completion washer"}).click();
  await completionPicker.getByLabel("Search service inventory").fill("completion-oil");
  await completionPicker.getByRole("button",{name:/Fixture completion oil/}).click();
  await completionPicker.getByLabel("Quantity for Fixture completion oil").fill("4");
  await completionPicker.getByRole("button",{name:"Use selected (2)",exact:true}).click();
  assert.match(await completionPicker.getByRole("alert").textContent(),/available stock/);
  await completionPicker.getByLabel("Quantity for Fixture completion oil").fill("1.5");
  await completionPicker.getByRole("button",{name:"Use selected (2)",exact:true}).click();
  await completionPicker.waitFor({state:"hidden"});
  assert.deepEqual(await completionSnapshot(),originalCompletion,"Applying picker is draft-only");
  await completion.getByRole("checkbox",{name:/I completed the service/}).check();
  await app(p,a=>{const save=a.saveToStorage;a.saveToStorage=async function(){a.saveToStorage=save;return false;};});
  assert.equal(await app(p,a=>a.completeMaintenancePlan()),false);
  assert.deepEqual(await completionSnapshot(),originalCompletion,"Failed save must roll back all records");
  await ctx.setOffline(true);
  await completion.getByRole("button",{name:"Complete & Record Service"}).click();
  await completion.waitFor({state:"hidden"});await saved(p);
  const recorded=await completionSnapshot();
  assert.deepEqual(recorded.stock.map(x=>x[1]),[1,3.5,2]);assert.equal(recorded.logs.length,1);assert.equal(recorded.logs[0].cost,0);
  assert.equal(recorded.logs[0].installedParts.length,2);assert.equal(recorded.logs[0].materialConsumedValue,12);
  assert.equal(recorded.plan.status,"Completed");assert.equal(recorded.plan.parts.find(r=>r.inventoryId==="completion-washer").status,"Cancelled");
  assert.equal(recorded.ledger,2);
  await ctx.setOffline(false);await p.reload();await saved(p);assert.deepEqual(await completionSnapshot(),recorded);
  assert.equal(await app(p,a=>{a.openCompleteMaintenance(a.maintenancePlans.find(x=>x.id==="completion-picker-plan"));return a.modals.completeMaintenance;}),false);
  console.log(name,"planned service inventory modal cancellation, reservation exclusion, fractional use, rollback, offline save and reload passed");

  // Scion-only launch creates one linked project and resumes it on repeated taps.
  const mission=await app(p,async a=>{
   const v=a.vehicles.find(v=>v.id==="scion-xb");if(!v)throw Error("Missing Scion fixture");
   const recommendation={id:"fixture-scion-oil-mission",vehicleId:v.id,serviceName:"Engine Oil & Filter Replacement",status:"Orange"};
   if(!a.isScionOilMission(recommendation)||a.isScionOilMission({...recommendation,vehicleId:"subaru-crosstrek"})||a.isScionOilMission({...recommendation,serviceName:"Transmission oil change"}))throw Error("Incorrect mission applicability");
   // The actual protected corpus is checked by deployment; this fixture isolates the schedule-to-project route.
   const prepare=a.prepareExistingGuided;let calls=0,scope="";
   a.prepareExistingGuided=async function(project){calls++;scope=a.existingGuidedScope;return false;};
   try{
    if(!await a.openScionOilMission(recommendation))throw Error("Mission launcher did not open");
    const id=a.selectedProject.id,planId=a.selectedProject.maintenancePlanId;
    if(!await a.openScionOilMission(recommendation))throw Error("Mission launcher did not resume");
    return {id,planId,same:a.selectedProject.id===id,projectCount:a.projects.filter(x=>x.maintenanceScheduleId===recommendation.id).length,planCount:a.maintenancePlans.filter(x=>x.scheduleId===recommendation.id).length,vehicle:a.selectedProject.vehicleId,view:a.projectDetailView,scope,calls};
   }finally{a.prepareExistingGuided=prepare;}
  });
  assert.equal(mission.same,true);assert.equal(mission.projectCount,1);assert.equal(mission.planCount,1);assert.equal(mission.vehicle,"scion-xb");assert.equal(mission.view,"work");assert.equal(mission.scope,"Engine oil and filter replacement");assert.equal(mission.calls,2);
  console.log(name,"Scion contextual guided launch, schedule linkage and repeat-open protection passed");


  console.log(name,"historical physical count, receipt allocation, duplicate prevention and persistence passed");
  console.log(name,"installed component source association, no stock change, exact schedule override, reload and service recurrence passed");
  console.log(name,"predictive Home card, cross-vehicle context, fractional inventory, rollback, offline completion, reload and duplicate protection passed");
 }finally{await ctx.close();}
}

let pickerCancelChecked=false;
async function chooseModal(source,value){
 const page=source.page();
 const trigger=source.locator("xpath=following-sibling::*[1]");
 assert.equal(await trigger.getAttribute("aria-haspopup"),"dialog");
 assert.equal(await source.isVisible(),false,"Native dropdown must not be visible");
 await trigger.click();
 const dialog=page.locator("#mn-selection-modal[open]");
 await dialog.waitFor({state:"visible"});
 if(!pickerCancelChecked){
  const original=await source.inputValue();
  await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
  await dialog.waitFor({state:"hidden"});
  assert.equal(await source.inputValue(),original,"Cancel must preserve the selection");
  await trigger.click();
  await dialog.waitFor({state:"visible"});
  pickerCancelChecked=true;
 }
 const target=dialog.locator("[data-picker-value="+JSON.stringify(String(value))+"]").first();
 const search=dialog.getByRole("searchbox",{name:"Search choices"});
 if(await search.isVisible()){
  const label=await source.evaluate((select,v)=>Array.from(select.options).find(o=>o.value===String(v))?.label,String(value));
  if(label)await search.fill(label);
 }
 await target.click();
 await dialog.waitFor({state:"hidden"});
}

async function run(name,launcher){
 pickerCancelChecked=false;
 const browser=await launcher.launch({headless:true}),context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:name==="webkit",hasTouch:true,acceptDownloads:true}),errors=[],dialogs=[],external=[];
 let page=await context.newPage();
 const runtimeDetails=[],consoleDetails=[];
 let phase="startup";
 // WebKit can intermittently reject navigation during service-worker
 // transport transitions. Retry only the exact engine navigation error,
 // never assertions, saves, lifecycle waits or runtime exceptions.
 const navigationRetries=[];
 const navigate=async(label,action)=>{
  for(let attempt=1;attempt<=3;attempt++){
   try{return await action();}
   catch(error){
    if(name!=="webkit"||!/^page\.(?:goto|reload): WebKit encountered an internal error(?:\n|$)/.test(error.message)||attempt===3)throw error;
    const detail={phase,label,attempt,message:error.message,url:page.url(),networkBlocked,rollbackMode};
    navigationRetries.push(detail);
    console.warn(name,"navigation retry",JSON.stringify(detail));
    await new Promise(resolve=>setTimeout(resolve,250*attempt));
   }
  }
 };

 const attachPageDiagnostics=p=>{
 p.setDefaultTimeout(15000);
 p.on("pageerror",e=>{errors.push(e.message);const detail={phase,url:p.url(),name:e.name,message:e.message,stack:e.stack};runtimeDetails.push(detail);console.error(name,"pageerror",JSON.stringify(detail));});
 p.on("console",msg=>{if(["error","warning"].includes(msg.type())){const detail={phase,type:msg.type(),text:msg.text(),location:msg.location()};consoleDetails.push(detail);console.error(name,"browser console",JSON.stringify(detail));}});
 };
 await context.exposeBinding("__garageRuntimeDiagnostic",(_source,detail)=>{runtimeDetails.push({phase,...detail});console.error(name,"browser diagnostic",JSON.stringify({phase,...detail}));});
 await context.addInitScript(()=>{const describe=value=>{try{return {name:value?.name,message:value?.message,stack:value?.stack,text:String(value),properties:JSON.stringify(value,Object.getOwnPropertyNames(value??{}))};}catch{return {text:String(value)};}};
 window.addEventListener("error",event=>{void window.__garageRuntimeDiagnostic({kind:"error",message:event.message,filename:event.filename,line:event.lineno,column:event.colno,error:describe(event.error)}).catch(()=>{});});
 window.addEventListener("unhandledrejection",event=>{void window.__garageRuntimeDiagnostic({kind:"unhandledrejection",reason:describe(event.reason)}).catch(()=>{});});
 });let cancelFactoryCleanup=false;const attachDialogs=p=>p.on("dialog",async d=>{dialogs.push(d.message());if(cancelFactoryCleanup&&/saved factory references? from this device/.test(d.message()))await d.dismiss();else if(d.type()==="prompt"&&/describe the applicable work actually addressed/.test(d.message()))await d.accept("Synthetic prerequisites addressed");else if(d.type()==="prompt"&&/Enter any applicable post-start verification/.test(d.message()))await d.accept("Synthetic post-start check");else if(d.type()==="prompt"&&/Record the actual verification result/.test(d.message()))await d.accept("Synthetic verification passed");else if(d.type()==="prompt"&&/Explain why the entire substep/.test(d.message()))await d.accept("Fixture not equipped");else if(d.type()==="prompt"&&/Explain why this required remainder was not used/.test(d.message()))await d.accept("Fixture retained after inspection");else await d.accept();});
 attachPageDiagnostics(page);attachDialogs(page);
 const iconOrigin="https://raw.githubusercontent.com/5cxxpb2yrr-ui/claude-manual/1a42562d489addb5606c0cea4eaf34bc8b00640f/public/garage-icon-",iconRequests=[];const iconSizes=new Map([180,192,512].map(n=>[iconOrigin+n+".png",n]));
 await context.route("**/*",async route=>{const url=route.request().url();if(iconSizes.has(url)){const headers=await route.request().allHeaders();iconRequests.push({url,referrer:headers.referer||"",cookie:headers.cookie||"",authorization:headers.authorization||""});return route.fulfill({status:200,contentType:"image/png",headers:{"access-control-allow-origin":"*","cross-origin-resource-policy":"cross-origin","cache-control":"no-store"},body:await readFile(resolve(root,"garage-icon-"+iconSizes.get(url)+".png"))});}if(url.startsWith(origin+"/")||url.startsWith("data:")||url.startsWith("blob:"))return route.continue();external.push(url);return route.abort();});
 try{
 await context.addInitScript(({state,cart,origin})=>{if(location.origin!==origin)return;if(!localStorage.getItem("motornote-test-fixture-seeded")){localStorage.setItem("motornote_pro_app_state",JSON.stringify(state));localStorage.setItem("lifeos.repair.project-draft.v1",JSON.stringify({id:"fixture-draft",cart}));localStorage.setItem("motornote-test-fixture-seeded","1");}sessionStorage.setItem("fixture-seeded","1");},{state:fixture,cart,origin});
 await page.goto(origin+"/garage?newProject=1&repairDraft=fixture-draft");await saved(page);await tab(page,"projects");
 phase="Home Screen install assets";
 assert.equal(await page.locator('head link[rel="apple-touch-icon"]').getAttribute("href"),iconOrigin+"180.png");assert.equal(await page.locator('head link[rel="manifest"]').getAttribute("href"),"/garage.webmanifest");
 for(const size of [180,192,512]){const p="/garage-icon-"+size+".png",r=await context.request.get(origin+p,{maxRedirects:0});assert.equal(r.status(),200);assert.match(r.headers()["content-type"],/^image\/png/);const bytes=await r.body();assert.equal(bytes.readUInt32BE(16),size);assert.equal(bytes.readUInt32BE(20),size);assert.equal(bytes[25],2);assert.deepEqual(bytes,await readFile(resolve(root,"."+p)));}
 const apple=await context.request.get(origin+"/apple-touch-icon.png",{maxRedirects:0});assert.equal(apple.status(),200);assert.match(apple.headers()["content-type"],/^image\/png/);assert.deepEqual(await apple.body(),await readFile(resolve(root,"garage-icon-180.png")));
 const manifestResponse=await context.request.get(origin+"/garage.webmanifest",{maxRedirects:0});assert.equal(manifestResponse.status(),200);assert.match(manifestResponse.headers()["content-type"],/^application\/manifest\+json/);const manifest=await manifestResponse.json();assert.equal(manifest.start_url,"/garage");assert.equal(manifest.id,"/garage");assert.deepEqual(manifest.icons.map(i=>i.src),[iconOrigin+"192.png",iconOrigin+"512.png"]);assert.equal(await page.locator('head link[rel="manifest"]').getAttribute("crossorigin"),"use-credentials");assert.equal(await page.locator('head link[rel="apple-touch-icon"]').getAttribute("crossorigin"),"anonymous");assert.equal(await page.locator('meta[name="referrer"]').getAttribute("content"),"no-referrer");
 const decoded=await page.evaluate(async urls=>Promise.all(urls.map(async url=>{const response=await fetch(url,{mode:"cors",credentials:"omit",redirect:"error",cache:"no-store"});const bytes=new Uint8Array(await response.arrayBuffer());const digest=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(n=>n.toString(16).padStart(2,"0")).join("");return {status:response.status,digest};})),[...iconSizes.keys()]);for(const [i,n] of [...iconSizes.values()].entries()){assert.equal(decoded[i].status,200);assert.equal(decoded[i].digest,createHash("sha256").update(await readFile(resolve(root,"garage-icon-"+n+".png"))).digest("hex"));}assert.ok(iconRequests.every(x=>!x.referrer&&!x.cookie&&!x.authorization));
// WebKit's network subprocess can fetch the pinned public files directly without
// exercising Playwright's context route callback. Check actual network-level
// headers independently using a second loopback origin (not a mocked response).
const observedPrivacy=[];const privacyServer=createServer(async(req,res)=>{const size=Number(req.url.match(/^\/garage-icon-(180|192|512)\.png$/)?.[1]);if(req.method!=="GET"||!size){res.writeHead(404).end();return;}observedPrivacy.push({size,referrer:req.headers.referer||"",cookie:req.headers.cookie||"",authorization:req.headers.authorization||""});res.writeHead(200,{"content-type":"image/png","access-control-allow-origin":"*","cross-origin-resource-policy":"cross-origin","cache-control":"no-store"}).end(await readFile(resolve(root,"garage-icon-"+size+".png")));});
await new Promise(resolve=>privacyServer.listen(0,"127.0.0.1",resolve));const privacyOrigin="http://127.0.0.1:"+privacyServer.address().port;
try{
 await context.route(privacyOrigin+"/**",route=>route.continue());
 const privacyResults=await page.evaluate(async urls=>Promise.all(urls.map(async url=>{const response=await fetch(url,{mode:"cors",credentials:"omit",redirect:"error",cache:"no-store"});const bytes=new Uint8Array(await response.arrayBuffer());return {status:response.status,digest:[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(n=>n.toString(16).padStart(2,"0")).join("")};})),[180,192,512].map(n=>privacyOrigin+"/garage-icon-"+n+".png"));
 for(let i=0;i<3;i++){assert.equal(privacyResults[i].status,200);assert.equal(privacyResults[i].digest,decoded[i].digest);}
 assert.deepEqual(observedPrivacy.map(v=>v.size).sort((a,b)=>a-b),[180,192,512]);assert.ok(observedPrivacy.every(x=>!x.referrer&&!x.cookie&&!x.authorization),"No private origin referrer or credential may cross the icon origin");
}finally{await context.unroute(privacyOrigin+"/**");await new Promise(resolve=>privacyServer.close(resolve));}

 console.log(name,"Home Screen install metadata, protected local backup assets and anonymous public icon CORS verified");

 phase="atomic synchronization storage";await verifyAtomicSync(page);console.log(name,"atomic synchronization commit, rollback and reopen passed");
 phase="atomic conflict resolution";await verifyAtomicResolution(page);console.log(name,"atomic conflict resolution and retained recovery history passed");
 phase="local synchronization baseline";await verifyBaselineAdoption(page);console.log(name,"matching baseline adoption, historical journal retention and future operation isolation passed");
 phase="verified local original vault";await verifyDocumentVault(page);await verifyCoveredDocumentHistory(page);await verifyLiveDocumentMigration(page);console.log(name,"document vault deduplication, reopen, corruption rejection and checkpoint preservation passed");
 phase="integrated synchronization session";await verifySyncSession(page);console.log(name,"two-device synchronization, lost receipt recovery, stale tab protection and conflict resolution passed");

 phase="direct mobile navigation and unified service";await app(page,a=>{a.currentTab="dashboard";window.__navPriorModal=a.modals.newProject;a.modals.newProject=false;});await tab(page,"dashboard");const mainNav=page.getByRole("navigation",{name:"MotorNote navigation"});assert.deepEqual(await mainNav.locator("span").allTextContents(),["Home","Garage","Service","Inventory"]);
 await mainNav.getByRole("button",{name:"Garage",exact:true}).click();await tab(page,"profile");await mainNav.getByRole("button",{name:"Service",exact:true}).click();await tab(page,"service");const workspace=page.locator('[data-garage-tab="service"]');await workspace.getByText("Upcoming & recommended",{exact:true}).waitFor({state:"visible"});await workspace.getByText("Active repairs & projects",{exact:true}).waitFor({state:"visible"});await workspace.getByText("Completed timeline",{exact:true}).waitFor({state:"visible"});await workspace.getByRole("button",{name:"All vehicles",exact:true}).click();const timelineDates=await app(page,a=>a.serviceCompletedRows().map(x=>x.date));assert.deepEqual(timelineDates,[...timelineDates].sort((a,b)=>String(b).localeCompare(String(a))));await mainNav.getByRole("button",{name:"Inventory",exact:true}).click();await tab(page,"inventory");await mainNav.getByRole("button",{name:"Home",exact:true}).click();await tab(page,"dashboard");
 await page.getByRole("button",{name:"Open quick actions",exact:true}).click();const mainQuick=page.getByRole("dialog",{name:"Quick actions"});await mainQuick.waitFor({state:"visible"});assert.equal(await mainQuick.getByRole("button",{name:"Capture",exact:true}).count(),1);assert.equal(await mainQuick.getByRole("link",{name:/Reference/}).count(),1);assert.equal(await mainQuick.getByRole("button",{name:"Reports",exact:true}).count(),1);assert.equal(await mainQuick.getByRole("button",{name:"Data Management",exact:true}).count(),1);await mainQuick.getByRole("button",{name:"Close",exact:true}).click();await mainQuick.waitFor({state:"hidden"});await app(page,a=>{a.modals.newProject=window.__navPriorModal;delete window.__navPriorModal;});
 phase="Scion spark plug replacement through repair-plan UI";
 await app(page,async a=>{
  const old=window.fetch;window.__sparkFixtureFetch=old;
  const page=(title,inner)=>'<div class="main"><h1>'+title+'</h1>'+inner+'</div>',criteria=page("Spark Plugs","<p>Condition reference only — replace if damaged.</p>");
  const tree={c:[{n:"Engine Performance",c:[{n:"Ignition System",c:[{n:"Ignition (1NZ-FE)",c:[{n:"Ignition System",c:[{n:"On-Vehicle Inspection",p:3364}]},{n:"Ignition Coil",c:[{n:"Ignition Coil: Removal",p:3366},{n:"Ignition Coil: Installation",p:3367}]}]}]}]},{n:"General Information",c:[{n:"Map - Engine Performance & Maintenance",c:[{n:"Spark Plugs",p:3737},{n:"Spark Plugs",p:4851},{n:"Spark Plugs",p:9054},{n:"Spark Plugs",p:9394}]}]}]};
  const op=(label,text)=>'<ol class="ARABICNUM"><li><span class="clsEmphBOLD">'+label+'</span><p>'+text+'</p></li></ol>';
  const pages={3364:page("On-Vehicle Inspection",'<ol class="ARABICNUM"><li><span class="clsEmphBOLD">CHECK IGNITION COIL</span><p>Diagnostic fixture not replacement.</p></li><li><span class="clsEmphBOLD">INSPECT SPARK PLUG</span><ol class="LOWERALPHA"><li>Using a 16 mm plug wrench, remove the 4 spark plugs.<img src="../images/fixture-remove.gif"></li><li>Clean old plugs.</li><li>DENSO K16R-U or NGK BKR5EYA.</li><li>Gap 0.7 to 0.8 mm.<img src="../images/fixture-gap.gif"></li><li>Using a 16 mm plug wrench, install the 4 spark plugs. Torque 18 N*m.</li></ol></li></ol>'),3366:page("Ignition Coil: Removal",'<ol class="ARABICNUM"><li><span class="clsEmphBOLD">DISCONNECT FIXTURE BATTERY</span><p>Fixture precaution.</p></li><li><span class="clsEmphBOLD">REMOVE NO. 2 CYLINDER HEAD COVER</span><ol class="LOWERALPHA"><li>Remove the 4 cap nuts and head cover.</li></ol></li><li><span class="clsEmphBOLD">REMOVE IGNITION COIL</span><ol class="LOWERALPHA"><li>Disconnect fixture coil connectors.</li><li>Remove 4 ignition coils.<div class="imageHolder"><span class="imageCaption">Fig 1: Fixture coil removal</span><img src="../images/fixture-coil.gif"></div></li></ol></li></ol>'),3367:page("Ignition Coil: Installation",op("INSTALL IGNITION COIL","Install 4 ignition coils. Torque 9.0 N*m and 7.0 N*m.")),3737:criteria,4851:criteria,9054:criteria,9394:criteria};
  window.fetch=async (input,opts)=>{const u=typeof input==="string"?input:input.url;if(u==="/api/navigation/scion-repair.json")return new Response(JSON.stringify(tree));const match=/\/scion-service-manual\/.*\/(\d+)\.html$/.exec(u||"");if(match&&pages[match[1]])return new Response(pages[match[1]]);if(/fixture-(?:remove|gap|coil)\.gif$/.test(u||""))return new Response(Uint8Array.from(atob("R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs="),x=>x.charCodeAt(0)),{headers:{"content-type":"image/gif"}});return old(input,opts);};
  window.__sparkPrior={activeVehicleId:a.activeVehicleId,repairIntent:a.repairIntent,repairPlan:a.repairPlan,repairPlanError:a.repairPlanError,projectCreationMode:a.projectCreationMode,pendingRepairProjectDraft:a.pendingRepairProjectDraft,modal:a.modals.newProject};
  a.activeVehicleId="scion-xb";a.projectCreationMode="guided";a.pendingRepairProjectDraft=null;a.repairIntent="";a.repairPlan=null;a.modals.newProject=true;
 });
 try{
  await page.getByPlaceholder("I need to replace the oxygen sensors in my Subaru…").fill("Spark plug replacement");
  await page.getByRole("button",{name:"Generate repair plan →",exact:true}).click();
  await page.getByText("Spark plugs (DENSO K16R-U or NGK BKR5EYA) × 4",{exact:true}).waitFor({state:"visible"});
  const proposed=page.locator("[data-proposed-work-preview]");await proposed.waitFor({state:"visible"});
  const sourceCard=proposed.locator("[data-proposed-step-source]").first(),imageCard=proposed.locator("[data-proposed-step-image]").first();
  await imageCard.waitFor({state:"visible"});
  const coverStep=proposed.locator("[data-proposed-step]").filter({hasText:"REMOVE NO. 2 CYLINDER HEAD COVER"});await coverStep.waitFor({state:"visible"});await assertStepHelpIcon(coverStep.locator("[data-proposed-step-help]"));assert.equal(await coverStep.locator("[data-proposed-step-image]").count(),0);assert.equal(await coverStep.locator("[data-factory-illustration-missing]:visible").count(),0);await coverStep.locator("[data-related-step-figure] img").waitFor({state:"visible"});assert.match(await coverStep.locator("[data-related-step-figure] img").getAttribute("src"),/G04226797\.gif$/);await coverStep.locator("[data-step-clarification]").getByText("Remove the upper plastic engine cover",{exact:true}).waitFor({state:"visible"});assert.equal(await coverStep.locator("[data-step-clarification]").getByRole("link",{name:/Related factory illustration/}).getAttribute("referrerpolicy"),"no-referrer");
  const coilStep=proposed.locator("[data-proposed-step]").filter({hasText:"REMOVE IGNITION COIL"}),coilA=coilStep.locator('[data-instruction-label="3a"]'),coilB=coilStep.locator('[data-instruction-label="3b"]');assert.equal(await coilA.locator("[data-proposed-step-image]").count(),0);assert.equal(await coilA.locator("[data-factory-illustration-missing]:visible").count(),1);const coilImage=coilB.locator("[data-proposed-step-image]");assert.equal(await coilImage.count(),1);await coilImage.scrollIntoViewIfNeeded();await coilImage.locator("img[src$=\"fixture-coil.gif\"]").waitFor({state:"visible"});await coilImage.locator("img").evaluate(async el=>{for(let i=0;i<40&&!el.naturalWidth;i++)await new Promise(r=>setTimeout(r,100));await el.decode();});assert.match(await coilImage.locator("img").getAttribute("src"),/fixture-coil\.gif$/);assert.ok(await coilImage.evaluate(el=>el.compareDocumentPosition(el.closest("[data-proposed-step]").querySelector("[data-proposed-color-photo]"))&Node.DOCUMENT_POSITION_FOLLOWING),"Factory image precedes optional photo controls");
await imageCard.scrollIntoViewIfNeeded();await imageCard.locator("img[src]").waitFor({state:"visible"});await imageCard.locator("img").evaluate(async el=>{for(let i=0;i<40&&!el.naturalWidth;i++)await new Promise(r=>setTimeout(r,100));await el.decode();});assert.ok(await imageCard.locator("img").evaluate(el=>el.naturalWidth>0),"Proposed original image actually renders before approval");
  for(const card of [sourceCard,imageCard]){const box=await card.boundingBox();assert.ok(box.height>=44&&box.width>=200,"Phone-sized source and image targets");}
  const planBefore=await app(page,a=>JSON.stringify(a.repairPlan));
  await sourceCard.click();assert.match(await app(page,a=>new URL(a.factoryInstruction.src).pathname),/\/pages\/3366\.html$/);
  await page.getByRole("dialog",{name:"Factory instructions"}).getByRole("button",{name:"Close ✕",exact:true}).click();
  assert.equal(await app(page,a=>JSON.stringify(a.repairPlan)),planBefore,"Closing exact source retains proposed plan");
  await imageCard.click();assert.match(await app(page,a=>new URL(a.factoryInstruction.src).pathname),/\/images\/fixture-(?:remove|gap|coil)\.gif$/);
  await page.getByRole("dialog",{name:"Factory instructions"}).getByRole("button",{name:"Close ✕",exact:true}).click();
  assert.equal(await app(page,a=>JSON.stringify(a.repairPlan)),planBefore);
  const refs=page.locator("[data-plan-references]");assert.equal(await refs.evaluate(el=>el.open),false);
  await refs.locator("summary").first().click();const refCard=refs.locator("[data-plan-source-card]").first();assert.ok((await refCard.boundingBox()).height>=44);
  const oldTheme=await page.evaluate(()=>window.MotorNoteTheme.get());await page.evaluate(()=>window.MotorNoteTheme.set("light"));
  const light=await refCard.evaluate(el=>({color:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor}));assert.equal(light.color,"rgb(22, 59, 109)");assert.equal(light.background,"rgb(237, 244, 255)");await page.evaluate(v=>window.MotorNoteTheme.set(v),oldTheme);
  const printDraft=page.locator("[data-proposed-print-review]");await printDraft.waitFor({state:"visible"});
  // Review all proposed steps while shortages remain; no project or execution writes.
  const auditState=await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans}));
  const ownerPrep=page.locator("[data-owner-preparation]");await ownerPrep.getByLabel("Preparation category",{exact:true}).selectOption("Work-area protection");await ownerPrep.getByLabel("Preparation item",{exact:true}).fill("Floor covering fixture");await ownerPrep.getByLabel("Personal preparation note").fill("Keep floor clean");await ownerPrep.getByRole("button",{name:"Add personal preparation item",exact:true}).click();await ownerPrep.getByText("Floor covering fixture",{exact:true}).waitFor({state:"visible"});
  await ownerPrep.getByRole("button",{name:"Edit personal item",exact:true}).click();await ownerPrep.getByLabel("Preparation quantity",{exact:true}).fill("2");await ownerPrep.getByRole("button",{name:"Save personal item changes",exact:true}).click();await ownerPrep.getByText(/Work-area protection · 2 each/).waitFor({state:"visible"});
  const ownerPrint=await Promise.all([page.waitForEvent("download"),printDraft.getByRole("button",{name:/Download repair review/}).click()]);assert.match(await readFile(await ownerPrint[0].path(),"utf8"),/Personal job preparation — supplementary.*Floor covering fixture/);
  await page.locator("[data-proposed-audit-launch]").getByRole("button",{name:/Review full guide/}).click();const audit=page.getByRole("dialog",{name:"Review full repair guide"});await audit.waitFor({state:"visible"});assert.match(await audit.innerText(),/Still needed/);assert.match(await audit.innerText(),/Floor covering fixture/);
  await audit.getByRole("button",{name:"Next review step",exact:true}).click();const head=await audit.locator("article h3").innerText();await assertStepHelpIcon(audit.getByRole("button",{name:"Need help with this step?",exact:true}));await audit.getByRole("button",{name:"Need help with this step?",exact:true}).click();const help=page.getByRole("dialog",{name:"Contextual step help"});await help.waitFor({state:"visible"});assert.match(await help.getByLabel("Public search terms").inputValue(),/2006 Scion xB 1NZ-FE spark plug replacement/);for(const label of ["Search web","Search images","Search YouTube"])assert.equal(await help.getByRole("link",{name:new RegExp(label)}).getAttribute("referrerpolicy"),"no-referrer");await help.getByLabel("Public search terms").fill("AAAAAAAAAAAAAAAAA");assert.equal(await help.locator("[data-public-search-link]").count(),0);await help.getByRole("button",{name:"Close",exact:true}).click();assert.equal(await audit.locator("article h3").innerText(),head);
  await audit.getByRole("button",{name:"View factory source ↗",exact:true}).click();await page.getByRole("dialog",{name:"Factory instructions"}).getByRole("button",{name:"Close ✕",exact:true}).click();assert.equal(await audit.locator("article h3").innerText(),head);
  const total=await app(page,a=>a.guideAuditRows().length);assert.ok(total>2);for(let k=1;k<total;k++)await audit.getByRole("button",{name:"Next review step",exact:true}).click();await audit.getByText("End of review",{exact:true}).waitFor({state:"visible"});await audit.getByRole("button",{name:"Return to preparation",exact:true}).click();
  await ownerPrep.getByRole("button",{name:"Remove personal item",exact:true}).click();assert.equal(await app(page,a=>a.ownerPreparationItems(a.repairPlan).length),0);assert.equal(await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans})),auditState);
  const storedBefore=await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,logs:a.logs,maintenance:a.maintenancePlans,plan:a.repairPlan}));
  // A part can be compared before project approval, without creating an order or modifying stock.
  await context.addCookies([]); // no merchant credentials or external transaction.
  await page.locator("[data-proposed-part-sourcing]").first().click();
  const sourcing=page.getByRole("dialog",{name:"Compare part offers",exact:true});await sourcing.waitFor({state:"visible"});
  assert.match(await sourcing.innerText(),/90919-01176/);for(const name of ["RockAuto","AutoZone","Advance Auto Parts","O’Reilly Auto Parts","NAPA","Toyota / Scion OEM dealer parts","Amazon"])assert.equal(await sourcing.locator("[data-sourcing-vendor-directory]").getByRole("button",{name:new RegExp(name)}).count(),1);
  assert.match(await sourcing.innerText(),/Best total: unknown\. Fastest delivery: unknown/);assert.equal(await sourcing.locator("[data-sourcing-external-links]").getAttribute("open"),null);
  assert.equal(await sourcing.getByRole("link",{name:/External web search/}).count(),0);
  const openPages=context.pages().length,quoteForm=sourcing.locator("[data-sourcing-quote-form]"),dealer=sourcing.locator('[data-sourcing-vendor="O’Reilly Auto Parts"]');
  await dealer.getByRole("button",{name:/O’Reilly Auto Parts/}).click();assert.equal(await quoteForm.getAttribute("open"),null,"Vendor selection must not open manual quote form");
  await dealer.getByRole("button",{name:"Check public listing price & stock",exact:true}).click();await dealer.getByText(/Public listing candidate — unit\/fitment review needed/).waitFor({state:"visible"});assert.match(await dealer.innerText(),/Listing price: \$4\.50/);assert.match(await dealer.innerText(),/Available count, tax, shipping and delivery unknown/);assert.match(await sourcing.innerText(),/Best total: unknown\. Fastest delivery: unknown/);assert.equal(await sourcing.locator("[data-sourcing-offer]").count(),0);assert.equal(await quoteForm.getAttribute("open"),null);
  await dealer.getByRole("button",{name:"Review this candidate / save quote",exact:true}).click();assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"4.5");assert.equal(await sourcing.getByLabel(/I verified exact manufacturer/).isChecked(),false);await quoteForm.locator(":scope > summary").click();
  const advance=sourcing.locator('[data-sourcing-vendor="Advance Auto Parts"]');await advance.getByRole("button",{name:/Advance Auto Parts/}).click();await advance.getByText(/Automated listing lookup is not approved/).waitFor({state:"visible"});assert.equal(await advance.getByRole("button",{name:"Check public listing price & stock",exact:true}).count(),0);assert.match(await advance.innerText(),/Automated listing lookup is not approved/);
  const amazon=sourcing.locator('[data-sourcing-vendor="Amazon"]');await amazon.getByRole("button",{name:/Amazon/}).click();await amazon.locator("[data-amazon-browser-only]").waitFor({state:"visible"});assert.match(await amazon.getByRole("link",{name:/Check price & stock on Amazon/}).getAttribute("href"),/^https:\/\/www\.amazon\.com\/s\?k=/);assert.equal(await quoteForm.getAttribute("open"),null);
  await amazon.getByRole("button",{name:/Optional: enter observed Amazon quote/}).click();await sourcing.locator("[data-amazon-manual-quote]").waitFor({state:"visible"});
  const amazonRaw="https://www.amazon.com/NGK-Spark-Plug-BKR5EYA-Set/dp/B00M5ESME0/ref=mp_s_a_1_1?crid=synthetic-tracking&keywords=fixture&nsdOptOutParam=true&qid=123456&sr=8-1";
  const amazonRequests=[];const recordAmazon=req=>{if(req.url().includes("/api/product-lookup/amazon/"))amazonRequests.push(req.url());};page.on("request",recordAmazon);
  await sourcing.getByLabel("Public product URL").fill(amazonRaw);await sourcing.getByRole("button",{name:"Import supported product listing",exact:true}).waitFor({state:"hidden"});assert.equal(await sourcing.getByRole("button",{name:"Import supported product listing",exact:true}).count(),0);
  await sourcing.getByRole("button",{name:"Use Amazon product link (no lookup)",exact:true}).click();await sourcing.getByText(/No automated request was sent/).waitFor({state:"visible"});
  assert.equal(await sourcing.getByLabel("Public product URL").inputValue(),"https://www.amazon.com/dp/B00M5ESME0");assert.equal(await sourcing.getByRole("link",{name:/Open exact Amazon product/}).getAttribute("href"),"https://www.amazon.com/dp/B00M5ESME0");
  const priceHistory=sourcing.locator("[data-amazon-price-history]");assert.equal(await priceHistory.getAttribute("open"),null);await priceHistory.locator(":scope > summary").click();assert.equal(await priceHistory.getByRole("link",{name:/Check price history on CamelCamelCamel/}).getAttribute("href"),"https://izer.camelcamelcamel.com/");assert.match(await priceHistory.innerText(),/History is not a current verified checkout price/);assert.equal(await priceHistory.getByLabel("Exact product URL for price history",{exact:true}).inputValue(),"https://www.amazon.com/dp/B00M5ESME0");await priceHistory.getByRole("button",{name:"Copy Amazon product URL",exact:true}).click();await priceHistory.getByRole("status").waitFor({state:"visible"});assert.match(await priceHistory.getByRole("status").innerText(),/Copied exact Amazon product URL|Copy the displayed product URL manually/);assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"");await priceHistory.locator(":scope > summary").click();

  const amazonEvidence=sourcing.locator("[data-amazon-link-evidence]");await amazonEvidence.getByText("URL wording (unverified): NGK Spark Plug BKR5EYA Set").waitFor({state:"visible"});assert.match(await amazonEvidence.innerText(),/ASIN: B00M5ESME0/);assert.doesNotMatch(await amazonEvidence.innerText(),/synthetic-tracking|keywords=fixture/);
  const amazonBefore=await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,plan:a.repairPlan}));
  const copiedAmazon="Brand Name\tNGK\nManufacturer Part Number\t2087\nNumber of Packs\t1\nNumber of Items\t1\nItem Highlight\tReplaces 90919-01177 90919-01177-000 3119 K16-U K16R-U 1765240. Up to 30k mile typical life.\nUPC\t805731361419\nUnit Count\t4 Count\nOEM Equivalent Part Number\t90098-66071-LEXUS,90098-66071-TOYOTA,90919-01176-LEXUS,90919-01176-TOYOTA,90919-01177-000-DAIHATSU,90919-01177-LEXUS,90919-01177-TOYOTA,90919-01244-LEXUS,90919-01244-TOYOTA,90919-01245-LEXUS,90919-01245-TOYOTA,90919-YZZAD-LEXUS,90919-YZZAD-TOYOTA\nIncluded Components\t2087\nItem Weight\t6.7 ounces\nManufacturer\tNGK\nModel Number\t2087\nManufacturer Warranty Description\tIncludes manufacturer provided warranty\nBest Sellers Rank\t\n#38,853 in Automotive (See Top 100 in Automotive)\n#212 in Automotive Replacement Spark Plugs\nASIN\tB00M5ESME0\nCustomer Reviews\t4.8 out of 5 stars 149Reviews\nPrice: $19.99\nAvailable quantity: 19\n",pasteBox=sourcing.getByLabel("Copied Amazon Product details",{exact:true});await pasteBox.evaluate((el,text)=>{const data=new DataTransfer();data.setData("text/plain",text);el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));},copiedAmazon);
  const listing=sourcing.locator("[data-amazon-listing-draft]");await listing.waitFor({state:"visible"});for(const [label,value] of [["Listing ASIN","B00M5ESME0"],["Listing brand","NGK"],["Listing manufacturer","NGK"],["Listing MPN / item number","2087"],["Listing model number","2087"],["Listing UPC","805731361419"],["Listing item weight","6.7 ounces"],["Copied Unit Count","4 Count"],["Units in listed package (review)","4"],["Number of packs","1"],["Number of items","1"]])assert.equal(await listing.getByLabel(label,{exact:true}).inputValue(),value,label+" must be populated by Paste");assert.match(await listing.getByLabel("Listing description").inputValue(),/Replaces/);assert.match(await listing.getByLabel("OEM aliases (copied candidates only)").inputValue(),/90919-01176-TOYOTA/);
  assert.equal(await sourcing.getByLabel("Public product URL").inputValue(),"https://www.amazon.com/dp/B00M5ESME0");await sourcing.getByLabel("Manufacturer part number",{exact:true}).fill("BKR5EYA");assert.equal(await sourcing.getByLabel("Quoted quantity (same units)").inputValue(),"4");await sourcing.locator("[data-amazon-identifier-difference]").waitFor({state:"visible"});
  assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"");assert.equal(await sourcing.getByLabel("Available quantity confirmed").inputValue(),"");assert.equal(await sourcing.getByLabel("Retailer-confirmed pickup / delivery date").inputValue(),"");assert.equal(await sourcing.getByLabel(/Price and availability apply/).isChecked(),false);assert.equal(await sourcing.getByLabel(/I independently verified this listing identifier/).isChecked(),false);assert.equal(await sourcing.locator("[data-sourcing-offer]").count(),0);
  await sourcing.getByLabel("Observed USD price per unit").fill("6.25");await listing.getByLabel("Listing brand",{exact:true}).fill("My reviewed NGK");await pasteBox.fill(copiedAmazon);await sourcing.getByRole("button",{name:"Populate from copied product details",exact:true}).click();assert.equal(await listing.getByLabel("Listing brand",{exact:true}).inputValue(),"My reviewed NGK");assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"6.25");await listing.getByText(/Existing edits retained; copied values differ:.*brand/).waitFor({state:"visible"});
  await sourcing.locator("[data-save-sourcing-quote]").click();await sourcing.getByText(/Confirm exact vehicle fitment and price per required unit/).waitFor({state:"visible"});if(await sourcing.locator("[data-individual-quote-review]").getAttribute("open")===null)await sourcing.locator("[data-individual-quote-review] summary").click();await sourcing.getByLabel(/I verified exact manufacturer/).check();await sourcing.getByLabel(/Price and availability apply/).check();await sourcing.locator("[data-save-sourcing-quote]").click();await sourcing.getByText(/Listing identifier differs from the required part number/).waitFor({state:"visible"});await sourcing.getByLabel(/I independently verified this listing identifier/).check();await sourcing.locator("[data-save-sourcing-quote]").click();
  const savedAmazon=sourcing.locator("[data-sourcing-offer]").filter({hasText:"Amazon"});await savedAmazon.locator("[data-amazon-saved-listing]").waitFor({state:"visible"});assert.match(await savedAmazon.innerText(),/Listing number 2087.*Copied package count 4/);assert.match(await savedAmazon.innerText(),/BKR5EYA/);assert.match(await sourcing.innerText(),/No purchase is placed/);assert.equal(await savedAmazon.locator("[data-draft-sourcing-order]").isEnabled(),false);await savedAmazon.getByRole("button",{name:"Refresh / edit quote",exact:true}).click();assert.equal(await listing.getByLabel("Listing MPN / item number").inputValue(),"2087");assert.equal(await listing.getByLabel("Units in listed package (review)").inputValue(),"4");assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"6.25");assert.equal(await sourcing.getByLabel(/I independently verified this listing identifier/).isChecked(),false);
  await savedAmazon.getByRole("button",{name:"Remove saved quote",exact:true}).click();await savedAmazon.waitFor({state:"hidden"});assert.equal(await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,plan:a.repairPlan})),amazonBefore);assert.equal(amazonRequests.length,0);page.off("request",recordAmazon);await quoteForm.locator(":scope > summary").click();
  const rock=sourcing.locator('[data-sourcing-vendor="RockAuto"]');await rock.getByRole("button",{name:/RockAuto/}).click();await rock.locator("[data-sourcing-vendor-detail]").waitFor({state:"visible"});assert.equal(await quoteForm.getAttribute("open"),null);assert.equal(context.pages().length,openPages,"Vendor main card must remain in-app");await rock.getByRole("button",{name:/Optional: import a product URL/}).click();assert.equal(await sourcing.getByLabel("Retailer",{exact:true}).inputValue(),"RockAuto");
  await sourcing.locator("[data-sourcing-external-links] summary").click();assert.match(await sourcing.getByRole("link",{name:/External web search: BKR5EYA/}).getAttribute("href"),/^https:\/\/www\.google\.com\/search/);await sourcing.locator("[data-sourcing-external-links] summary").click();assert.match(await sourcing.innerText(),/Still needed/);
  const quoteBefore=await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,plan:a.repairPlan}));
  assert.equal(await app(page,a=>a.sourcingContext.needed),4);
  const photoControls=sourcing.locator("[data-sourcing-photo-controls]");await photoControls.locator("summary").click();await photoControls.locator("select").selectOption("K16R-U");
  console.log(name,"sourcing photo selection fixture started");const syntheticPartPhoto=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=24;c.height=16;const g=c.getContext("2d");g.fillStyle="#2072c8";g.fillRect(3,2,10,12);return c.toDataURL("image/png").split(",")[1];});
  await photoControls.locator('input[type=file]').setInputFiles({name:"synthetic-part.png",mimeType:"image/png",buffer:Buffer.from(syntheticPartPhoto,"base64")},{timeout:15000});console.log(name,"sourcing photo file chosen");const savePartPhoto=photoControls.getByRole("button",{name:"Save local exact-part image",exact:true});await savePartPhoto.waitFor({state:"visible"});assert.equal(await savePartPhoto.isEnabled(),false);await photoControls.getByLabel(/This depicts that exact part number/).check();await savePartPhoto.click();console.log(name,"sourcing photo explicitly reviewed");
  const heroPhoto=sourcing.locator(".mn-sourcing-hero .mn-sourcing-photo");await heroPhoto.waitFor({state:"visible"});await page.waitForFunction(()=>{const img=document.querySelector("[data-part-sourcing-dialog] .mn-sourcing-hero img");return !!img&&img.complete&&img.naturalWidth>0;});assert.match(await heroPhoto.locator("img").getAttribute("src"),/^data:image\/png;base64,/,"Small transparent original retains format");
  const darkImageWell=await heroPhoto.evaluate(el=>getComputedStyle(el).backgroundColor);assert.equal(darkImageWell,"rgb(25, 35, 46)");
  console.log(name,"sourcing hero image rendered");await heroPhoto.click();await page.getByRole("dialog",{name:"Reviewed step photo"}).getByRole("button",{name:"Close",exact:true}).click();assert.equal(await sourcing.isVisible(),true);

  await sourcing.getByLabel("Public product URL").fill("https://www.rockauto.com/en/moreinfo.php?pk=fixture");await sourcing.getByRole("button",{name:"Import supported product listing",exact:true}).click();
  await sourcing.getByText(/Listing price candidate only/).waitFor({state:"visible"});assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"3");
  assert.equal(await sourcing.getByLabel("Available quantity confirmed").inputValue(),"");assert.equal(await sourcing.getByLabel("Shipping for this quote ($)").inputValue(),"");assert.equal(await sourcing.getByLabel("Retailer-confirmed pickup / delivery date").inputValue(),"");
  await sourcing.getByLabel("Retailer",{exact:true}).fill("Synthetic A");await sourcing.getByLabel("Shipping for this quote ($)").fill("5");await sourcing.getByLabel("Tax for this quote ($)").fill("1");await sourcing.getByLabel("Available quantity confirmed").fill("4");await sourcing.getByLabel("Fulfillment").selectOption("delivery");await sourcing.getByLabel("Retailer-confirmed pickup / delivery date").fill("2099-01-01");
  if(await sourcing.locator("[data-individual-quote-review]").getAttribute("open")===null)await sourcing.locator("[data-individual-quote-review] summary").click();await sourcing.getByLabel(/I verified exact manufacturer/).check();await sourcing.getByLabel(/Price and availability apply/).check();await sourcing.locator("[data-save-sourcing-quote]").click();
  await sourcing.getByText("Quote saved locally. No stock or order record changed.",{exact:true}).waitFor({state:"visible"});assert.equal(await sourcing.locator("[data-sourcing-offer]").count(),1);
  await sourcing.getByLabel("Retailer",{exact:true}).fill("Synthetic B");await sourcing.getByLabel("Public product URL").fill("https://retailer.example/product/fixture");await sourcing.getByLabel("Manufacturer part number",{exact:true}).fill("K16R-U");await sourcing.getByLabel("Observed USD price per unit").fill("4");const nextQuoteTax=sourcing.getByLabel("Tax for this quote ($)");await nextQuoteTax.focus();await nextQuoteTax.pressSequentially("1");await nextQuoteTax.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await nextQuoteTax.inputValue(),"1","Typed tax remains after post-save scroll settles");assert.ok(await nextQuoteTax.evaluate(el=>document.activeElement===el),"A previous quote confirmation must not steal focus from the next quote");await sourcing.getByLabel("Observed availability").selectOption("in-stock");await sourcing.getByLabel("Available quantity confirmed").fill("4");await sourcing.getByLabel("Fulfillment").selectOption("pickup");await sourcing.getByLabel("Retailer-confirmed pickup / delivery date").fill("2099-01-02");assert.equal(await sourcing.getByLabel("Shipping for this quote ($)").inputValue(),"","Unknown shipping must not be assumed free");await sourcing.getByRole("button",{name:"Confirm $0 shipping",exact:true}).click();for(const [label,value] of [["Observed USD price per unit","4"],["Shipping for this quote ($)","0"],["Tax for this quote ($)","1"]])assert.equal(await sourcing.getByLabel(label).inputValue(),value,"Reviewed quote must retain the explicitly entered amount: "+label);if(await sourcing.locator("[data-individual-quote-review]").getAttribute("open")===null)await sourcing.locator("[data-individual-quote-review] summary").click();await sourcing.getByLabel(/I verified exact manufacturer/).check();await sourcing.getByLabel(/Price and availability apply/).check();await sourcing.locator("[data-save-sourcing-quote]").click();
  const aQuote=sourcing.locator("[data-sourcing-offer]").filter({hasText:"Synthetic A"}),bQuote=sourcing.locator("[data-sourcing-offer]").filter({hasText:"Synthetic B"});await bQuote.waitFor({state:"visible"});
  // Explicit free shipping is zero, not unknown. Inspect persisted fields before ranking.
  const savedAmounts=await app(page,a=>a.localSourcingRows(true).find(o=>o.vendor==="Synthetic B"));assert.deepEqual({unitPrice:savedAmounts?.unitPrice,shipping:savedAmounts?.shipping,tax:savedAmounts?.tax,total:savedAmounts?.total},{unitPrice:4,shipping:0,tax:1,total:17},"Save the exact displayed amounts; do not discard an explicit zero");
  // Verify the single rank projection before testing its rendered badges; no hidden or stale winner is acceptable.
  const rankProof=await app(page,a=>a.sourcingRank().offers.filter(o=>["Synthetic A","Synthetic B"].includes(o.vendor)).map(o=>({vendor:o.vendor,total:o.total,comparable:o.comparable,best:o.bestVerifiedTotal,earliest:o.earliestVerifiedDate})).sort((a,b)=>a.vendor.localeCompare(b.vendor)));
  assert.deepEqual(rankProof,[{vendor:"Synthetic A",total:18,comparable:true,best:false,earliest:true},{vendor:"Synthetic B",total:17,comparable:true,best:true,earliest:false}],"Both complete quote rankings must agree with the exact saved totals and dates");
  // Wait for both rank projections to render after the second quote updates the reactive view.
  await aQuote.getByText("Earliest verified date",{exact:true}).waitFor({state:"visible"});await bQuote.getByText("Best verified total",{exact:true}).waitFor({state:"visible"});await aQuote.getByText("Best verified total",{exact:true}).waitFor({state:"hidden"});await bQuote.getByText("Earliest verified date",{exact:true}).waitFor({state:"hidden"});assert.match(await bQuote.innerText(),/Total: \$17\.00/);assert.equal(await bQuote.locator("[data-draft-sourcing-order]").isEnabled(),false,"No order before project exists");// The nested photo template may update after the reactive ranking badges, especially in WebKit.
  const exactPhotoBinding=await app(page,a=>{const offer=a.sourcingRank().offers.find(o=>o.vendor==="Synthetic B");const photo=a.sourcingPhotoFor(a.sourcingContext,offer?.partNumber);return {partNumber:offer?.partNumber,hasPhoto:!!photo?.data,local:photo?.local===true};});assert.deepEqual(exactPhotoBinding,{partNumber:"K16R-U",hasPhoto:true,local:true},"Ranked offer must resolve the reviewed image for its exact part");
  const rankedPhoto=bQuote.locator(".mn-sourcing-offer-photo img");await rankedPhoto.waitFor({state:"visible"});assert.equal(await rankedPhoto.count(),1);await rankedPhoto.evaluate(img=>img.decode());assert.ok(await rankedPhoto.evaluate(img=>img.naturalWidth>0),"Exact offered part image must decode");assert.equal(await rankedPhoto.getAttribute("src"),await heroPhoto.locator("img").getAttribute("src"),"Ranked offer must use the same exact reviewed photo");await sourcing.getByRole("button",{name:"Fastest",exact:true}).click();assert.match(await sourcing.locator("[data-sourcing-offer]").first().innerText(),/Synthetic A/);await sourcing.getByRole("button",{name:"Best total",exact:true}).click();assert.match(await sourcing.locator("[data-sourcing-offer]").first().innerText(),/Synthetic B/);
  assert.equal(await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,plan:a.repairPlan})),quoteBefore);
  await sourcing.getByRole("button",{name:"Exit",exact:true}).click();assert.equal(await page.locator("[data-proposed-print-review]").isVisible(),true);
  const photoSlot=proposed.locator("[data-proposed-color-photo]").first();await photoSlot.locator("summary").click();await photoSlot.getByText(/No reviewed color photo/).waitFor({state:"visible"});
  const syntheticColorPhoto=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=24;c.height=16;const g=c.getContext("2d");g.fillStyle="#2072c8";g.fillRect(0,0,12,16);g.fillStyle="#ecab36";g.fillRect(12,0,12,16);return c.toDataURL("image/png").split(",")[1];});
  await photoSlot.locator('input[type=file]').setInputFiles({name:"synthetic-color-test.png",mimeType:"image/png",buffer:Buffer.from(syntheticColorPhoto,"base64")});
  const photoReview=photoSlot.locator("[data-photo-review]");await photoReview.waitFor({state:"visible"});const savePhoto=photoReview.getByRole("button",{name:"Save reviewed photo locally",exact:true});assert.equal(await savePhoto.isEnabled(),false);assert.equal(await app(page,a=>a.localStepPhotoRows().length),0,"Unreviewed upload must not persist");
  await photoReview.getByLabel(/I confirm this depicts/).check();assert.equal(await savePhoto.isEnabled(),false);await photoReview.getByLabel(/I own this photo/).check();await savePhoto.click();
  const localPhotoButton=photoSlot.getByRole("button",{name:"Enlarge owner-reviewed step photo",exact:true});await localPhotoButton.waitFor({state:"visible"});
  await localPhotoButton.locator("img").evaluate(el=>el.decode());assert.ok(await localPhotoButton.locator("img").evaluate(el=>el.naturalWidth>0));
  const photoEvidence=await app(page,a=>{const rows=a.localStepPhotoRows();const plan=a.repairPlan,doc=a.proposedPlanWorkRows()[0].doc,step=doc.steps[0],planner=window.MotorNoteRepairPlanner;return {count:rows.length,own:a.localReviewedPhoto(plan,doc,step)?.provenance,other:planner.reviewedStepPhoto(planner.stepPhotoBinding({...plan,vehicleId:"subaru-crosstrek"},doc,step),rows),wrong:planner.reviewedStepPhoto(planner.stepPhotoBinding({...plan,scope:"different scope"},doc,step),rows),unreviewed:planner.reviewedStepPhoto(rows[0].binding,[{...rows[0],reviewed:false}]),duplicate:planner.reviewedStepPhoto(rows[0].binding,[rows[0],rows[0]])};});
  assert.deepEqual(photoEvidence,{count:1,own:"owner-supplied-authorized",other:null,wrong:null,unreviewed:null,duplicate:null});
  await localPhotoButton.click();await page.getByRole("dialog",{name:"Reviewed step photo"}).waitFor({state:"visible"});await page.getByRole("dialog",{name:"Reviewed step photo"}).getByRole("button",{name:"Close",exact:true}).click();
  assert.equal(await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,logs:a.logs,maintenance:a.maintenancePlans,plan:a.repairPlan})),storedBefore,"Local visual review cannot modify project or source plan");
  const originalPrintViewport=page.viewportSize();
  try{for(const width of [320,375,390,430]){await page.setViewportSize({width,height:844});for(const card of [printDraft.getByRole("button",{name:/Download repair review/}),printDraft.getByRole("button",{name:/Print repair guide/})]){const box=await card.boundingBox();assert.ok(box.height>=44&&box.width>=200&&box.x+box.width<=width+1,"Printable cards fit phone width "+width);}}}finally{await page.setViewportSize(originalPrintViewport);}
  const freshDownload=await Promise.all([page.waitForEvent("download"),printDraft.getByRole("button",{name:/Download repair review/}).click()]);
  const draftText=await readFile(await freshDownload[0].path(),"utf8");assert.match(draftText,/Spark plugs .* · 4/);assert.match(draftText,/90919-01176/);assert.match(draftText,/16 mm/);assert.match(draftText,/18 N·m/);assert.match(draftText,/data:image\/gif;base64/);
  assert.doesNotMatch(draftText,/OUTDATED SAVED PLAN|Diagnostic fixture/);assert.match(draftText,/Owner-reviewed supplemental photo/);assert.match(draftText,/data:image\/jpeg;base64/);assert.match(draftText,/GarageNote \| WORKSHOP GUIDE/);assert.match(draftText,/Instruction 3b/);assert.match(draftText,/No factory illustration mapped to this instruction/);assert.match(draftText,/data-kind="parts"/);
  const proposedPopup=await Promise.all([page.context().waitForEvent("page"),printDraft.getByRole("button",{name:/Print repair guide/}).click()]);
  try{await proposedPopup[0].getByText(/REVIEW DRAFT — not an approved executable repair guide/).waitFor({state:"visible"});assert.match(await proposedPopup[0].locator("body").innerText(),/Spark plugs .* · 4/);await proposedPopup[0].locator('img[src^="data:image/gif;base64,"]').first().waitFor({state:"visible"});}finally{await proposedPopup[0].close();}
  assert.equal(await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,logs:a.logs,maintenance:a.maintenancePlans,plan:a.repairPlan})),storedBefore,"Printing a proposed repair cannot create a project or record work");
  await app(page,a=>{window.__freshPrintPrior={selected:a.selectedProject,detail:a.modals.projectDetail,view:a.projectDetailView};a.selectedProject={id:"fresh-print-fixture",vehicleId:"scion-xb",title:"Fresh spark print fixture",status:"Planned",repairPlan:JSON.parse(JSON.stringify(a.repairPlan)),partRequirements:[],tasks:[],procedures:[],readinessChecks:{}};a.modals.newProject=false;a.projectDetailView="work";a.modals.projectDetail=true;window.__freshPrintState=JSON.stringify(a.selectedProject);});
  try{
   const projectPrint=page.locator("[data-project-print-review]");await projectPrint.waitFor({state:"visible"});const savedDownload=await Promise.all([page.waitForEvent("download"),projectPrint.getByRole("button",{name:/Download repair review/}).click()]);assert.match(await readFile(await savedDownload[0].path(),"utf8"),/90919-01176/);
   assert.equal(await app(page,a=>JSON.stringify(a.selectedProject)),await app(page,a=>window.__freshPrintState));
   // Open the existing saved project audit independently of a proposal and before scope/readiness.
   const savedAuditBefore=await app(page,a=>JSON.stringify({project:a.selectedProject,projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans}));
   await app(page,a=>{window.__priorAuditProposal=a.repairPlan;a.repairPlan=null;});
   try{
    await page.locator("[data-saved-audit-launch]").getByRole("button",{name:/Audit full repair guide/}).click();
    await audit.getByText("Preparation & source gaps",{exact:true}).waitFor({state:"visible"});
    assert.match(await audit.innerText(),/Still needed/);
    const savedCount=await app(page,a=>a.guideAuditRows().length);assert.ok(savedCount>2);
    await audit.getByRole("button",{name:"Next review step",exact:true}).click();
    const savedAuditHeading=await audit.locator("article h3").innerText();
    await assertStepHelpIcon(audit.getByRole("button",{name:"Need help with this step?",exact:true}));await audit.getByRole("button",{name:"Need help with this step?",exact:true}).click();
    await help.waitFor({state:"visible"});assert.match(await help.getByLabel("Public search terms").inputValue(),/2006 Scion xB 1NZ-FE spark plug replacement/);
    for(const label of ["Search web","Search images","Search YouTube"])assert.equal(await help.getByRole("link",{name:new RegExp(label)}).count(),1);
    await help.getByRole("button",{name:"Close",exact:true}).click();assert.equal(await audit.locator("article h3").innerText(),savedAuditHeading);
    for(let k=1;k<savedCount;k++)await audit.getByRole("button",{name:"Next review step",exact:true}).click();
    await audit.getByText("End of review",{exact:true}).waitFor({state:"visible"});
    await audit.getByRole("button",{name:"Return to saved project",exact:true}).click();
    assert.equal(await app(page,a=>a.repairPlan),null,"Saved audit must not populate or overwrite the proposal");
    assert.equal(await app(page,a=>JSON.stringify({project:a.selectedProject,projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans})),savedAuditBefore);
   }finally{await app(page,a=>{a.repairPlan=window.__priorAuditProposal;delete window.__priorAuditProposal;});}
   await page.getByRole("button",{name:"Open guided preparation & repair →",exact:true}).click();
   const scopePrint=page.locator("[data-guided-scope-print-review]");await scopePrint.waitFor({state:"visible"});const scopeDownload=await Promise.all([page.waitForEvent("download"),scopePrint.getByRole("button",{name:/Download repair review/}).click()]);assert.match(await readFile(await scopeDownload[0].path(),"utf8"),/18 N·m/);
   assert.equal(await app(page,a=>JSON.stringify(a.selectedProject)),await app(page,a=>window.__freshPrintState),"Opening/printing before scope does not start project");
   // Move only disposable fixture to the active physical phase; local photo must match same exact plan step.
   await app(page,a=>{a.selectedProject.guidedExecution={completed:{scope:"fixture",readiness:"fixture"}};const phase=a.projectGuidedPhases(a.selectedProject).findIndex(p=>p.id==="manual-work");a.goGuidedPhase(phase);});
   const activePhoto=page.locator("[data-active-color-photo]:visible").first();await activePhoto.getByRole("button",{name:"Enlarge owner-reviewed step photo",exact:true}).waitFor({state:"visible"});
   const activeBefore=await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution));await activePhoto.getByRole("button",{name:"Enlarge owner-reviewed step photo",exact:true}).click();await page.getByRole("dialog",{name:"Reviewed step photo"}).getByRole("button",{name:"Close",exact:true}).click();assert.equal(await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution)),activeBefore);
   await app(page,a=>{const p=a.selectedProject,d=p.repairPlan.documents.find(x=>x.sparkOperation==="coil-remove"),steps=a.guidedDocumentSteps(d);p.guidedExecution.factoryStepChecks={[steps[0].key]:{title:steps[0].title}};});
   const currentWorkshop=page.locator('[data-guided-step][data-step-position="current"]:visible');await currentWorkshop.getByText("REMOVE NO. 2 CYLINDER HEAD COVER",{exact:true}).waitFor({state:"visible"});assert.equal(await currentWorkshop.locator("[data-guided-inline-image]").count(),0);assert.equal(await currentWorkshop.locator("[data-guided-page-gallery]:visible").count(),0);assert.equal(await currentWorkshop.locator("[data-workshop-image-missing]:visible").count(),0);await currentWorkshop.locator("[data-related-step-figure] img").waitFor({state:"visible"});await currentWorkshop.locator("[data-step-clarification]").getByText("Remove the upper plastic engine cover",{exact:true}).waitFor({state:"visible"});await assertStepHelpIcon(currentWorkshop.locator("[data-workshop-step-help]"));assert.equal(await page.locator('[data-guided-step][data-step-position="next"]:visible [data-workshop-step-help]').count(),0);const researchRequest=page.waitForRequest(r=>r.url().endsWith("/api/repair-research/step"));await currentWorkshop.locator("[data-workshop-step-help]").click();const requestedResearch=await researchRequest;assert.deepEqual(requestedResearch.postDataJSON(),{vehicleId:"scion-xb",operation:"spark",concept:"cover",action:"remove"});await help.locator("[data-live-step-research]").getByText("Synthetic supplemental answer [1]",{exact:true}).waitFor({state:"visible"});await help.getByRole("heading",{name:"Remove the upper plastic engine cover",exact:true}).waitFor({state:"visible"});const sourcedHero=help.locator("[data-step-research-hero]");await sourcedHero.waitFor({state:"visible"});assert.match(await sourcedHero.locator("img").getAttribute("src"),/G04226797\.gif$/);assert.equal(((await sourcedHero.locator("[data-annotation-fasteners]").getAttribute("d"))||"").match(/M/g)?.length,4);await sourcedHero.locator("img").evaluate(el=>el.decode());for(const action of [help.locator("[data-review-research-save]"),help.locator("[data-step-research-manual]"),help.getByRole("button",{name:"Return to step",exact:true})]){const box=await action.boundingBox();assert.ok(box&&box.height>=50,"Research actions remain thumb-friendly");}await help.locator("[data-review-research-save]").click();await help.getByText(/Saved on this device/).waitFor({state:"visible"});await help.locator("[data-help-clarification]").waitFor({state:"visible"});await help.getByRole("button",{name:"What is this part?",exact:true}).click();assert.match(await help.getByLabel("Public search terms").inputValue(),/upper plastic engine cover.*location diagram/);await help.getByRole("button",{name:"Close",exact:true}).click();await currentWorkshop.locator("[data-workshop-step-help]").click();await help.getByText(/Reviewed answer available offline/).waitFor({state:"visible"});
   const priorFallbackResponses=researchFallbackResponses;researchFallbackNext=true;
   try{await help.getByRole("button",{name:"Refresh online research",exact:true}).click();
    await page.waitForFunction(selector=>{const state=window.Alpine.$data(document.querySelector(selector)).stepHelp;return state?.researchState==="unavailable"&&state.researchSources?.length===1;},selector,{timeout:15000});
    assert.equal(researchFallbackResponses,priorFallbackResponses+1,"Server sent the exact single synthetic sources-only response");
   }catch(error){console.error(name,"synthetic research fallback proof",JSON.stringify({serverResponses:researchFallbackResponses-priorFallbackResponses,state:await app(page,a=>({status:a.stepHelp?.researchState,sources:a.stepHelp?.researchSources?.length,message:a.stepHelp?.researchMessage}))}));throw error;}finally{researchFallbackNext=false;}
   const fallback=help.locator("[data-research-source-fallback]");await fallback.waitFor({state:"visible"});assert.equal(await fallback.getByRole("link",{name:/Synthetic public guide/}).getAttribute("href"),"https://fixture.example/public-guide");
   await help.getByText(/no cited explanation passed verification/).waitFor({state:"visible"});assert.equal(await help.locator("[data-review-research-save]").isVisible(),false);assert.equal(await help.getByText("Synthetic supplemental answer [1]",{exact:true}).count(),0);await help.getByRole("button",{name:"Close",exact:true}).click();
   await app(page,a=>{const p=a.selectedProject,d=p.repairPlan.documents.find(x=>x.sparkOperation==="coil-remove"),steps=a.guidedDocumentSteps(d);p.guidedExecution.factoryStepChecks[steps[1].key]={title:steps[1].title};});
   await currentWorkshop.getByText("REMOVE IGNITION COIL",{exact:true}).waitFor({state:"visible"});assert.equal(await currentWorkshop.locator('[data-guided-substep-position="current"] [data-guided-inline-image]').count(),0);
   await app(page,a=>{const p=a.selectedProject,d=p.repairPlan.documents.find(x=>x.sparkOperation==="coil-remove"),step=a.guidedDocumentSteps(d)[2],sub=a.guidedSubstepRows(d,step)[0];p.guidedExecution.factorySubstepChecks={[sub.key]:{label:sub.label,disposition:"Addressed"}};});
   const activeCoilFigure=currentWorkshop.locator('[data-guided-substep-position="current"] [data-guided-inline-image]');await activeCoilFigure.waitFor({state:"visible"});await activeCoilFigure.evaluate(el=>el.decode());assert.match(await activeCoilFigure.getAttribute("src"),/fixture-coil\.gif$/);


   await page.locator('[data-guided-repair]').getByRole("button",{name:"Exit",exact:true}).click();
  }finally{await app(page,a=>{const p=window.__freshPrintPrior;a.selectedProject=p.selected;a.modals.projectDetail=p.detail;a.projectDetailView=p.view;a.modals.projectGuided=false;a.modals.newProject=true;delete window.__freshPrintPrior;delete window.__freshPrintState;});}

  // Link selected saved quote to an ephemeral project in the existing vendor editor; never persist an order.
  await app(page,a=>{window.__sourcingPrior={projects:a.projects,selected:a.selectedProject,detail:a.modals.projectDetail,view:a.projectDetailView,tab:a.currentTab,inventoryView:a.inventoryView,draft:a.vendorDraft};const plan=JSON.parse(JSON.stringify(a.repairPlan)),part=plan.parts[0],p={id:"sourcing-fixture",vehicleId:plan.vehicleId,title:"Sourcing fixture",status:"Planned",repairPlan:plan,partRequirements:[{id:"sourcing-fixture-plan-part-0",description:part.name,quantity:part.quantity,status:"Needs review",relationship:part.relationship,source:part.source,unit:"each"}],tasks:[],procedures:[],purchaseOrders:[],readinessChecks:{}};a.projects=[...a.projects,p];a.selectedProject=p;a.projectDetailView="work";a.modals.newProject=false;a.modals.projectDetail=true;});
  try{
   const sourcingWork=page.locator("[data-work-part-sourcing]");if(await sourcingWork.getAttribute("open")===null)await sourcingWork.locator("summary").click();await sourcingWork.getByRole("button",{name:/Spark plugs/}).click();
   await sourcing.waitFor({state:"visible"});await sourcing.getByRole("button",{name:"Exit",exact:true}).click();await page.getByRole("dialog",{name:"Project detail"}).getByRole("button",{name:"Parts",exact:true}).click();await page.locator("[data-saved-part-sourcing]:visible").first().click();await sourcing.waitFor({state:"visible"});assert.equal(await sourcing.locator("[data-sourcing-vendor-directory]").getByRole("button",{name:/RockAuto/}).isVisible(),true);assert.match(await sourcing.innerText(),/Still needed/);const selected=sourcing.locator("[data-sourcing-offer]").filter({hasText:"Synthetic B"});await selected.waitFor({state:"visible"});assert.equal(await selected.locator("[data-draft-sourcing-order]").isEnabled(),true);const beforeOrder=await app(page,a=>JSON.stringify({orders:a.vendorOrders,inventory:a.inventory,ledger:a.inventoryLedger,projects:a.projects}));await selected.locator("[data-draft-sourcing-order]").click();
   await page.locator("[data-sourcing-vendor-draft]").waitFor({state:"visible"});assert.equal(await page.locator("[data-sourcing-vendor-draft] .mn-sourcing-photo img").count(),1);assert.equal(await app(page,a=>a.vendorDraft.lines[0].demandKey),"project:sourcing-fixture:sourcing-fixture-plan-part-0");assert.equal(await app(page,a=>a.vendorDraft.lines[0].unitCost),4);assert.equal(await app(page,a=>a.vendorDraft.lines[0].quantity),4);
   assert.equal(await page.getByRole("button",{name:"Record order (no stock added)",exact:true}).isEnabled(),false);assert.equal(await app(page,a=>JSON.stringify({orders:a.vendorOrders,inventory:a.inventory,ledger:a.inventoryLedger,projects:a.projects})),beforeOrder,"Draft never records or reserves an order");
  }finally{await app(page,a=>{const p=window.__sourcingPrior;a.projects=p.projects;a.selectedProject=p.selected;a.modals.projectDetail=p.detail;a.projectDetailView=p.view;a.currentTab=p.tab;a.inventoryView=p.inventoryView;a.vendorDraft=p.draft;a.modals.newProject=true;delete window.__sourcingPrior;localStorage.removeItem("motornote.part-sourcing-quotes.v1");localStorage.removeItem("motornote.part-sourcing-photos.v1");a.sourcingRevision++;});}
  const result=await app(page,a=>{const p=a.repairPlan,phase=window.MotorNoteRepairPlanner.buildGuidedPhases(p).find(x=>x.id==="manual-work");return {docs:window.MotorNoteRepairPlanner.guidedPrimaryDocumentSequence(p,phase).map(x=>x.doc.route),aliases:p.documents.find(x=>x.title==="Spark Plugs").alternateSources.length,parts:p.parts[0].quantity,diagnostics:JSON.stringify(p.documents.find(x=>x.sparkOperation==="plug-excerpt").structuredSteps).includes("Diagnostic fixture")};});
  assert.deepEqual(result,{docs:["#/v/1/0/3366","#/v/1/0/3364","#/v/1/0/3367"],aliases:3,parts:4,diagnostics:false});
  await app(page,a=>{
   const oldSources=[3737,4851,9054,9394].map(n=>({id:"factory-1-"+n,title:"Spark Plugs",sourcePath:"/v/1/0/"+n,route:"#/v/1/0/"+n,sourceLabel:"Factory manual #"+n,role:"component",steps:[],structuredSteps:[],pageIllustrations:[]}));
   const oldPlan={vehicleId:"scion-xb",scope:"Spark plug replacement",title:"Spark Plugs Replacement",sections:["Spark Plugs"],documents:oldSources,parts:[{name:"Spark Plugs",quantity:1,source:"User scope; confirm diagnosis and VIN fitment",relationship:"candidate"}],tools:[],specs:[],warnings:[],tasks:[],unavailable:[]};
   const project={id:"saved-spark-fixture",vehicleId:"scion-xb",title:"Saved spark fixture",category:"Repair",status:"Planned",repairPlan:oldPlan,procedures:oldSources,tasks:[],attachments:[],partRequirements:[{id:"saved-spark-fixture-plan-part-0",description:"Spark Plugs",quantity:1,source:oldPlan.parts[0].source,status:"Needs review"}],purchaseOrders:[],costEntries:[],guidedExecution:{notes:[],completed:{}},readinessChecks:{}};
   window.__sparkProjectPrior={selectedProject:a.selectedProject,detail:a.modals.projectDetail,view:a.projectDetailView,old:JSON.stringify(project)};a.modals.newProject=false;a.selectedProject=project;a.projectDetailView="work";a.modals.projectDetail=true;
  });
  const stale=page.locator("[data-spark-plan-regeneration]");await stale.waitFor({state:"visible"});
  const stalePrint=page.locator("[data-project-print-review]");const oldDownload=await Promise.all([page.waitForEvent("download"),stalePrint.getByRole("button",{name:/Download repair review/}).click()]);const oldText=await readFile(await oldDownload[0].path(),"utf8");assert.match(oldText,/OUTDATED SAVED PLAN/);assert.doesNotMatch(oldText,/Factory manual #4851|Factory manual #9054|Factory manual #9394|data:image\/jpeg;base64/);assert.equal(await app(page,a=>JSON.stringify(a.selectedProject)),await app(page,a=>window.__sparkProjectPrior.old));
  // Regression: legacy saved generic requirement can establish identity without losing copied quote.
  await app(page,a=>{window.__genericSourcingPrior={projects:a.projects,inventory:a.inventory,tab:a.currentTab,inventoryView:a.inventoryView,vendorDraft:a.vendorDraft};const p=a.selectedProject;p.partRequirements[0].quantity=1;p.partRequirements[0].unit="each";a.projects=[...a.projects,p];a.projectDetailView="parts";});
  try{
   await app(page,a=>{a.projectDetailView="work";});const prepSummary=page.locator("[data-saved-prep-summary]");await prepSummary.getByRole("button",{name:"Edit personal preparation",exact:true}).click();const savedPrep=page.getByRole("dialog",{name:"Edit saved project preparation"});await savedPrep.waitFor({state:"visible"});const prepBefore=await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans,docs:a.selectedProject.repairPlan.documents,execution:a.selectedProject.guidedExecution}));
   await savedPrep.getByLabel("Saved preparation category",{exact:true}).selectOption("PPE");await savedPrep.getByLabel("Saved preparation item",{exact:true}).fill("Synthetic glove fixture");await savedPrep.getByRole("button",{name:"Add personal item to review",exact:true}).click();assert.equal(await savedPrep.getByRole("button",{name:"Save reviewed preparation",exact:true}).isEnabled(),false);await savedPrep.getByLabel(/I reviewed the changes/).check();await savedPrep.getByRole("button",{name:"Save reviewed preparation",exact:true}).click();await savedPrep.waitFor({state:"hidden"});await prepSummary.getByText(/Synthetic glove fixture/).waitFor({state:"visible"});await prepSummary.getByRole("button",{name:"Edit personal preparation",exact:true}).click();await savedPrep.getByRole("button",{name:"Edit saved personal item",exact:true}).click();await savedPrep.getByLabel("Saved preparation quantity",{exact:true}).fill("2");await savedPrep.getByRole("button",{name:"Review personal item changes",exact:true}).click();await savedPrep.getByLabel(/I reviewed the changes/).check();await savedPrep.getByRole("button",{name:"Save reviewed preparation",exact:true}).click();await savedPrep.waitFor({state:"hidden"});assert.match(await prepSummary.innerText(),/Synthetic glove fixture × 2 each/);assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans,docs:a.selectedProject.repairPlan.documents,execution:a.selectedProject.guidedExecution})),prepBefore);
   await app(page,a=>{a.projectDetailView="parts";});await page.locator("[data-saved-part-sourcing]:visible").first().click();await sourcing.waitFor({state:"visible"});const identity=sourcing.locator("[data-sourcing-identity-review]");await identity.waitFor({state:"visible"});
   await sourcing.locator('[data-sourcing-vendor="Amazon"]').getByRole("button",{name:/Amazon/}).click();await sourcing.getByRole("button",{name:/Optional: enter observed Amazon quote/}).click();
   await sourcing.getByLabel("Copied Amazon Product details").fill(copiedAmazon);await sourcing.getByRole("button",{name:"Populate from copied product details",exact:true}).click();await sourcing.locator("[data-amazon-listing-draft]").waitFor({state:"visible"});await sourcing.getByLabel("Observed USD price per unit").fill("5.25");await sourcing.getByLabel("Manufacturer part number",{exact:true}).fill("BKR5EYA");await sourcing.getByLabel("Quoted quantity (same units)").fill("4");
   if(await sourcing.locator("[data-individual-quote-review]").getAttribute("open")===null)await sourcing.locator("[data-individual-quote-review] summary").click();await sourcing.getByLabel(/I verified exact manufacturer/).check();await sourcing.getByLabel(/Price and availability apply/).check();await sourcing.locator("[data-save-sourcing-quote]").click();await sourcing.getByText(/Establish the exact required part number/).waitFor({state:"visible"});
   const before=await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans}));
   await identity.getByLabel("Required manufacturer part number",{exact:true}).fill("unknown");await identity.getByLabel("Independent fitment evidence").fill("Synthetic independent manufacturer catalog verification");await identity.getByLabel(/I verified this exact required/).check();await identity.getByRole("button",{name:"Set required part number",exact:true}).click();await identity.getByText(/Enter an exact manufacturer part number/).waitFor({state:"visible"});
   await identity.getByLabel("Required manufacturer part number",{exact:true}).fill("BKR5EYA");assert.equal(await identity.getByLabel("Required quantity",{exact:true}).inputValue(),"1");await identity.getByLabel("Required quantity",{exact:true}).fill("0");await identity.getByLabel(/I verified this exact required/).check();await identity.getByRole("button",{name:"Set required part number",exact:true}).click();await identity.getByText(/Enter the reviewed required quantity/).waitFor({state:"visible"});await identity.getByLabel("Required quantity",{exact:true}).fill("4");await identity.getByLabel(/I verified this exact required/).check();await identity.getByRole("button",{name:"Set required part number",exact:true}).click();await identity.waitFor({state:"hidden"});
   assert.equal(await sourcing.getByLabel("Manufacturer part number",{exact:true}).inputValue(),"BKR5EYA");assert.equal(await sourcing.getByLabel("Listing MPN / item number").inputValue(),"2087");assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"5.25");assert.equal(await sourcing.getByLabel(/I verified exact manufacturer/).isChecked(),false);assert.equal(await sourcing.getByLabel(/Price and availability apply/).isChecked(),false);
   assert.equal(await app(page,a=>a.projects.find(p=>p.id==="saved-spark-fixture").partRequirements[0].partNumber),"BKR5EYA");assert.equal(await app(page,a=>a.projects.find(p=>p.id==="saved-spark-fixture").partRequirements[0].reviewOriginal.quantity),1);assert.equal(await app(page,a=>a.projects.find(p=>p.id==="saved-spark-fixture").partRequirements[0].quantity),4);assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders,logs:a.logs,maintenance:a.maintenancePlans})),before);
   await sourcing.getByLabel(/I independently verified this listing identifier/).check();if(await sourcing.locator("[data-individual-quote-review]").getAttribute("open")===null)await sourcing.locator("[data-individual-quote-review] summary").click();await sourcing.getByLabel(/I verified exact manufacturer/).check();await sourcing.getByLabel(/Price and availability apply/).check();await sourcing.locator("[data-save-sourcing-quote]").click();await sourcing.locator("[data-sourcing-offer]").filter({hasText:"Amazon"}).waitFor({state:"visible"});
   // Simulate a retained old one-unit observed quote: it must remain unranked until owner confirms actual package conversion.
   await app(page,a=>{const old=a.sourcingRank().offers.find(o=>o.vendor==="Amazon");const legacy=window.MotorNotePurchasing.sourcingQuote({...old,quantity:1,unitPrice:15.63,availability:"in-stock",availableQuantity:1,shipping:"",tax:"",eta:"",method:"unknown"},{...a.sourcingContext,needed:null},old.observedAt);localStorage.setItem("motornote.part-sourcing-quotes.v1",JSON.stringify([legacy]));a.sourcingRevision++;});
   const packOffer=sourcing.locator("[data-sourcing-offer]").filter({hasText:"Amazon"});await packOffer.getByText(/Different quantity — refresh/).waitFor({state:"visible"});assert.equal(await packOffer.locator("[data-draft-sourcing-order]").isEnabled(),false);
   await packOffer.getByRole("button",{name:"Refresh / edit quote",exact:true}).click();assert.equal(await sourcing.getByLabel("Quoted quantity (same units)").inputValue(),"1");assert.equal(await sourcing.getByLabel("Observed USD price per unit").inputValue(),"15.63");
   await sourcing.getByLabel("Retailer sell unit",{exact:true}).selectOption("pack");await sourcing.getByRole("button",{name:"Use copied package count for review",exact:true}).click();assert.equal(await sourcing.getByLabel("Required items per package",{exact:true}).inputValue(),"4");assert.equal(await sourcing.getByLabel("Quoted package quantity",{exact:true}).inputValue(),"1");assert.equal(await sourcing.getByLabel("Observed USD price per package",{exact:true}).inputValue(),"15.63");assert.equal(await sourcing.getByLabel("Available packages confirmed",{exact:true}).inputValue(),"1");assert.equal(await sourcing.getByLabel(/I verified this package contains/).isChecked(),false);
   await sourcing.getByLabel(/I independently verified this listing identifier/).check();if(await sourcing.locator("[data-individual-quote-review]").getAttribute("open")===null)await sourcing.locator("[data-individual-quote-review] summary").click();await sourcing.getByLabel(/I verified exact manufacturer/).check();await sourcing.getByLabel(/Price and availability apply/).check();await sourcing.locator("[data-save-sourcing-quote]").click();await sourcing.getByText(/Confirm the retailer package count/).waitFor({state:"visible"});
   await sourcing.getByLabel(/I verified this package contains/).check();await sourcing.locator("[data-save-sourcing-quote]").click();await packOffer.getByText(/1 package\(s\) × 4 = 4 each · Job needs 4/).waitFor({state:"visible"});assert.match(await packOffer.innerText(),/Item subtotal \$15\.63/);assert.match(await packOffer.innerText(),/Total: Unknown/);assert.equal(await packOffer.locator("[data-draft-sourcing-order]").isEnabled(),true);
   const beforePackDraft=await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders}));await packOffer.locator("[data-draft-sourcing-order]").click();const packReview=page.locator("[data-vendor-package-review]");await packReview.waitFor({state:"visible"});assert.equal(await app(page,a=>a.vendorDraft.lines[0].quantity),4);assert.equal(await app(page,a=>a.vendorDraft.lines[0].unitCost),15.63/4);assert.equal(await app(page,a=>a.vendorReview.itemSubtotal),15.63);assert.equal(await page.getByRole("button",{name:"Record order (no stock added)",exact:true}).isEnabled(),false);await packReview.getByLabel("Actual price per package ($)",{exact:true}).fill("16.28");assert.equal(await app(page,a=>a.vendorReview.itemSubtotal),16.28);await packReview.getByLabel("Actual price per package ($)",{exact:true}).fill("15.63");assert.equal(await app(page,a=>a.vendorReview.itemSubtotal),15.63);assert.equal(await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders})),beforePackDraft);
   // Existing package quote when actual uncovered shortage is one: one draft with one linked plug and three unallocated extras.
   await app(page,a=>{a.vendorDraft=null;const p=a.projects.find(p=>p.id==="saved-spark-fixture");const v=a.vehicles.find(v=>v.id===p.vehicleId);a.inventory=[...a.inventory,{id:"synthetic-surplus-fixture",description:"Spark Plugs",partNumber:"BKR5EYA",quantity:3,reservedQuantity:0,unit:"each",unitCost:1,vehicleCompatibility:v.name}];a.selectedProject=p;a.modals.projectDetail=true;a.projectDetailView="parts";});
   await page.locator("[data-saved-part-sourcing]:visible").first().click();await sourcing.waitFor({state:"visible"});assert.equal(await app(page,a=>a.sourcingContext.needed),1);assert.equal(await app(page,a=>a.sourcingContext.required),4);const surplusOffer=sourcing.locator("[data-sourcing-offer]").filter({hasText:"Amazon"});await surplusOffer.getByText(/Covers job \+ 3 extra/).waitFor({state:"visible"});assert.match(await surplusOffer.innerText(),/3 extra, unallocated stock after receipt/);assert.equal(await surplusOffer.locator("[data-draft-sourcing-order]").isEnabled(),true);
   // Refresh with the new one-action quote review (still explicit fit, cross-reference, count and terms).
   await surplusOffer.getByRole("button",{name:"Refresh / edit quote",exact:true}).click();await sourcing.getByRole("button",{name:"Confirm reviewed quote details",exact:true}).click();await sourcing.getByText("✓ Quote details reviewed",{exact:true}).waitFor({state:"visible"});await sourcing.locator("[data-save-sourcing-quote]").click();await surplusOffer.getByText(/Covers job \+ 3 extra/).waitFor({state:"visible"});await surplusOffer.locator("[data-sourcing-saved-confirmation]").waitFor({state:"visible"});assert.equal(await surplusOffer.evaluate(el=>document.activeElement===el),true);await surplusOffer.evaluate(async el=>{const visible=()=>{const main=el.closest("main").getBoundingClientRect(),notice=el.querySelector("[data-sourcing-saved-confirmation]").getBoundingClientRect(),cta=el.querySelector("[data-draft-sourcing-order]").getBoundingClientRect();return notice.top>=main.top-2&&notice.bottom<=main.bottom&&cta.top>=main.top&&cta.bottom<=main.bottom+2;};for(let i=0;i<40&&!visible();i++)await new Promise(r=>setTimeout(r,50));if(!visible())throw Error("Successful quote save did not bring confirmation and draft action into viewport");});
   const beforeSurplus=await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders}));await surplusOffer.locator("[data-draft-sourcing-order]").click();await page.locator("[data-vendor-package-review]").waitFor({state:"visible"});assert.deepEqual(await app(page,a=>a.vendorDraft.lines.map(x=>({quantity:x.quantity,role:x.sourcingPack.role,demand:!!x.demandKey,allocatedCents:x.sourcingPack.allocatedCents}))),[{quantity:1,role:"job",demand:true,allocatedCents:391},{quantity:3,role:"surplus",demand:false,allocatedCents:1172}]);assert.equal(await app(page,a=>a.vendorReview.itemSubtotal),15.63);assert.equal(await page.getByRole("button",{name:"Record order (no stock added)",exact:true}).isEnabled(),false);assert.equal(await app(page,a=>JSON.stringify({projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders})),beforeSurplus);

  }finally{await app(page,async a=>{const prev=window.__genericSourcingPrior;a.projects=prev.projects;a.inventory=prev.inventory;a.currentTab=prev.tab;a.inventoryView=prev.inventoryView;a.vendorDraft=prev.vendorDraft;a.modals.projectDetail=true;delete window.__genericSourcingPrior;a.selectedProject=JSON.parse(window.__sparkProjectPrior.old);a.projectDetailView="work";localStorage.removeItem("motornote.part-sourcing-quotes.v1");a.sourcingRevision++;await a.saveToStorage();});}
  await app(page,a=>{a.selectedProject.status="Completed";a.selectedProject.completedAt="2026-12-18";a.selectedProject.description="Historical fixture note";a.selectedProject.partRequirements=[{description:"Previously consumed synthetic part",consumedQuantity:1,unit:"each"}];window.__closedPrintState=JSON.stringify(a.selectedProject);});
  const historicalDownload=await Promise.all([page.waitForEvent("download"),stalePrint.getByRole("button",{name:/Download repair review/}).click()]);const historicalText=await readFile(await historicalDownload[0].path(),"utf8");assert.match(historicalText,/Recorded service history — read only/);assert.match(historicalText,/OUTDATED SAVED PLAN/);assert.match(historicalText,/Historical fixture note/);assert.match(historicalText,/Actual use: 1 each/);assert.doesNotMatch(historicalText,/data:image\/jpeg;base64/);
  assert.equal(await app(page,a=>JSON.stringify(a.selectedProject)),await app(page,a=>window.__closedPrintState),"Historical project export retains exact record");await app(page,a=>{a.selectedProject=JSON.parse(window.__sparkProjectPrior.old);delete window.__closedPrintState;});

  await stale.getByRole("button",{name:"Review updated spark plug plan",exact:true}).click();
  await stale.getByText("Current replacement evidence · review draft",{exact:true}).waitFor({state:"visible"});
  const received=await Promise.all([page.waitForEvent("download"),stale.getByRole("button",{name:"Download updated repair review",exact:true}).click()]);
  const exported=await readFile(await received[0].path(),"utf8");
  assert.match(exported,/Spark plugs .* · 4/);assert.match(exported,/90919-01176/);assert.match(exported,/16 mm/);assert.match(exported,/18 N·m/);assert.match(exported,/data:image\/gif;base64/);
  assert.doesNotMatch(exported,/OUTDATED SAVED PLAN|Diagnostic fixture|Factory manual #4851/);
  assert.equal(await app(page,a=>JSON.stringify(a.selectedProject)===window.__sparkProjectPrior.old),true,"Downloading refreshed draft must not change existing project");

 }finally{await app(page,a=>{localStorage.removeItem("motornote.reviewed-step-photos.v1");a.localPhotoRevision++;window.fetch=window.__sparkFixtureFetch;const savedProject=window.__sparkProjectPrior;if(savedProject){a.selectedProject=savedProject.selectedProject;a.modals.projectDetail=savedProject.detail;a.projectDetailView=savedProject.view;a.sparkRegenerationDraft=null;a.sparkRegenerationMessage="";delete window.__sparkProjectPrior;}const prior=window.__sparkPrior;a.activeVehicleId=prior.activeVehicleId;a.repairIntent=prior.repairIntent;a.repairPlan=prior.repairPlan;a.repairPlanError=prior.repairPlanError;a.projectCreationMode=prior.projectCreationMode;a.pendingRepairProjectDraft=prior.pendingRepairProjectDraft;a.modals.newProject=prior.modal;delete window.__sparkFixtureFetch;delete window.__sparkPrior;});}
 phase="reviewed inventory deletion recovery";
 const deletionContext=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:"block"});
 try{
  const deletionPage=await deletionContext.newPage();
  deletionPage.setDefaultTimeout(15000);
  deletionPage.on("dialog",dialog=>dialog.accept());
  await deletionContext.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
  await deletionPage.goto(origin+"/garage");await saved(deletionPage);
  await verifyInventoryDeletionRecovery(deletionPage,origin);
  console.log(name,"inventory deletion review, verified backup, journal retention, reload and two-device sync passed");
 }finally{await deletionContext.close();}
 phase="cancelled practice project deletion";
 const projectDeletionContext=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:"block"});
 try{
  const p=await projectDeletionContext.newPage();p.setDefaultTimeout(15000);const confirmations=[];p.on("dialog",async d=>{confirmations.push(d.message());await d.accept();});
  await projectDeletionContext.route("**/*",route=>route.request().url().startsWith(origin+"/")?route.continue():route.abort());
  await p.goto(origin+"/garage");await saved(p);
  const ids=await app(p,async(a,plan)=>{
   const at="2026-12-30T12:00:00.000Z",vehicle=a.activeVehicleId||a.vehicles[0].id,make=(id,title,status,execution=null)=>({id,vehicleId:vehicle,title,status,category:"Repair",completion:0,budget:0,actualCost:0,tasks:[],milestones:[],partRequirements:[],purchaseOrders:[],costEntries:[],attachments:[],procedures:[],repairPlan:plan?{...JSON.parse(JSON.stringify(plan)),vehicleId:vehicle}:null,guidedExecution:execution,createdAt:at,updatedAt:at});
   const practice=make("practice-delete-fixture","Practice only fixture","Planned",{completed:{scope:at},status:"in-progress",updatedAt:at}),plain=make("plain-delete-fixture","Untouched planned fixture","Planned"),real=make("real-work-retain-fixture","Recorded work fixture","Cancelled",{completed:{scope:at},status:"in-progress",factoryStepChecks:{"actual-step":{recordedAt:at,title:"Recorded physical work"}}});
   practice.completion=a.projectCompletion(practice);a.projects=[...a.projects,practice,plain,real];if(!await a.saveToStorage("Disposable deletion fixtures"))throw Error(a.lastSaveError);
   // Block even a zero-cost cancelled project if any actual or linked record exists.
   const base=JSON.parse(JSON.stringify(practice));base.status="Cancelled";
   const checks=[
    a.projectDeleteBlocker({...base,guidedExecution:{...base.guidedExecution,completed:{scope:at,readiness:at,"manual-work":at}}}),
    ...["factoryStepChecks","factorySubstepChecks","factoryLinkedChecks","factoryDeferredChecks","factoryReconciliationHistory","notes","findings","torqueChecks","operationRecords","oilCheckpoints","preflight","futureEvidence"].map(key=>a.projectDeleteBlocker({...base,guidedExecution:{...base.guidedExecution,[key]:{recordedAt:at}}})),
    a.projectDeleteBlocker({...base,guidedExecution:{...base.guidedExecution,timerStartedAt:at}}),
    a.projectDeleteBlocker({...base,guidedExecution:{...base.guidedExecution,elapsedMs:1000}}),
    a.projectDeleteBlocker({...base,status:"Completed"}),a.projectDeleteBlocker({...base,completedAt:at}),
    a.projectDeleteBlocker({...base,tasks:[{done:true}]}),a.projectDeleteBlocker({...base,actualCost:1}),
    a.projectDeleteBlocker({...base,partRequirements:[{id:"used",consumedQuantity:1}]}),a.projectDeleteBlocker({...base,partRequirements:[{id:"reserved",reserved:true}]}),
    a.projectDeleteBlocker({...base,partRequirements:[{id:"linked",inventoryId:"retained-stock"}]}),a.projectDeleteBlocker({...base,purchaseOrders:[{id:"order"}]}),
    a.projectDeleteBlocker({...base,attachments:[{id:"evidence"}]}),a.projectDeleteBlocker({...base,maintenancePlanId:"linked-plan"}),
    a.projectDeleteBlocker({...base,maintenanceLogId:"linked-log"}),a.projectDeleteBlocker({...base,reminderOrigin:{id:"reminder"}})
   ];
   const originalLedger=a.inventoryLedger,originalOrders=a.vendorOrders,originalLogs=a.logs,originalPlans=a.maintenancePlans,originalDocs=a.sourceDocuments,originalTools=a.toolInventory;
   try{a.inventoryLedger=[...originalLedger,{reference:{projectId:base.id}}];checks.push(a.projectDeleteBlocker(base));a.inventoryLedger=originalLedger;
    a.vendorOrders=[...originalOrders,{lines:[{demandKey:"project:"+base.id+":part"}]}];checks.push(a.projectDeleteBlocker(base));a.vendorOrders=originalOrders;
    a.logs=[...originalLogs,{projectId:base.id}];checks.push(a.projectDeleteBlocker(base));a.logs=originalLogs;
    a.maintenancePlans=[...originalPlans,{projectId:base.id,status:"Planned"}];checks.push(a.projectDeleteBlocker(base));a.maintenancePlans=originalPlans;
    a.sourceDocuments=[...originalDocs,{links:[{kind:"project",id:base.id}]}];checks.push(a.projectDeleteBlocker(base));a.sourceDocuments=originalDocs;
    a.toolInventory=[...originalTools,{activity:[{projectId:base.id}]}];checks.push(a.projectDeleteBlocker(base));a.toolInventory=originalTools;
   }finally{a.inventoryLedger=originalLedger;a.vendorOrders=originalOrders;a.logs=originalLogs;a.maintenancePlans=originalPlans;a.sourceDocuments=originalDocs;a.toolInventory=originalTools;}
   const prep={...base,guidedExecution:{completed:{scope:at,readiness:at},status:"in-progress",inventoryPreparationVerified:true,updatedAt:at},completion:0};
   return {practice:practice.id,plain:plain.id,real:real.id,allBlocked:checks.every(Boolean),prepAllowed:!a.projectDeleteBlocker(prep),practiceAllowed:!a.projectDeleteBlocker(base)};
  },plan);
  assert.equal(ids.allBlocked,true,"Every real-work, linked-record and unknown-evidence category is protected");assert.equal(ids.prepAllowed,true);assert.equal(ids.practiceAllowed,true);
  const open=async id=>{await app(p,(a,id)=>a.openProjectDetail(a.projects.find(row=>row.id===id)),id);await p.getByRole("dialog",{name:"Project detail"}).waitFor({state:"visible"});};
  const snapshot=()=>app(p,async a=>{const {savedAt,projects,...other}=await a.loadGarageState();return JSON.stringify(other);});
  await open(ids.practice);await p.getByRole("button",{name:"Cancel project",exact:true}).click();await p.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).projects.some(item=>item.id==="practice-delete-fixture"&&item.status==="Cancelled"),selector);await saved(p);
  const otherBefore=await snapshot();await open(ids.practice);const del=p.getByRole("button",{name:"Delete project",exact:true});assert.equal(await del.isEnabled(),true);await del.click();await p.waitForFunction(sel=>!window.Alpine.$data(document.querySelector(sel)).projects.some(item=>item.id==="practice-delete-fixture"),selector);await saved(p);
  assert.equal(await snapshot(),otherBefore,"Practice deletion changes no other saved collection");assert.ok(confirmations.some(message=>/only scope\/preparation acknowledgments/.test(message)&&/Confirm no physical work was performed/.test(message)));
  const journal=await app(p,async a=>{const summary=await window.MotorNoteBackup.readJournalSummary(a.garageDB);return window.MotorNoteBackup.readJournalBatch(a.garageDB,summary.latestSequence);});assert.equal(journal.reason,"Project deleted");assert.equal(journal.operations.filter(op=>op.kind==="delete"&&op.collection==="projects"&&op.recordId===ids.practice).length,1);assert.ok(journal.operations.every(op=>op.collection==="projects"&&(op.kind==="delete"||op.kind==="order")));
  const safety=await app(p,a=>new Promise((resolve,reject)=>{const tx=a.garageDB.transaction("backups","readonly"),req=tx.objectStore("backups").getAll();req.onsuccess=()=>resolve(req.result.some(r=>r.reason==="pre-project-deletion"&&r.state.projects.some(p=>p.id==="practice-delete-fixture")));req.onerror=()=>reject(req.error);}));assert.equal(safety,true,"Exact deleted project retained in local safety snapshot");
  await open(ids.real);assert.equal(await p.getByRole("button",{name:"Delete project",exact:true}).isEnabled(),false);assert.match(await p.locator("[data-project-delete-reason]:visible").innerText(),/Retain|retained/);const denied=await app(p,async(a,id)=>a.deleteProjectRecord(id),ids.real);assert.equal(denied,false);assert.equal(await snapshot(),otherBefore);
  await p.getByRole("button",{name:"Close project",exact:true}).click();await open(ids.plain);assert.equal(await del.isEnabled(),true);await del.click();await p.waitForFunction(sel=>!window.Alpine.$data(document.querySelector(sel)).projects.some(item=>item.id==="plain-delete-fixture"),selector);await saved(p);await p.reload();await saved(p);assert.equal(await app(p,a=>a.projects.some(row=>row.id==="practice-delete-fixture"||row.id==="plain-delete-fixture")),false);assert.equal(await app(p,a=>a.projects.some(row=>row.id==="real-work-retain-fixture")),true);
  const linked=await app(p,async(a,plan)=>{
   const at="2026-12-30T12:00:00.000Z",vehicle=a.vehicles.find(v=>v.id===a.activeVehicleId)||a.vehicles[0],make=(id,extra)=>({id,title:"Linked practice fixture",status:"Cancelled",category:"Scheduled Maintenance",vehicleId:vehicle.id,completion:0,partRequirements:[{id:"unstarted-part",description:"Fixture plug",quantity:4,status:"Needs review"}],tasks:[],milestones:[],guidedExecution:{completed:{scope:at},status:"in-progress",updatedAt:at},repairPlan:{...JSON.parse(JSON.stringify(plan)),vehicleId:vehicle.id},...extra});
   const scheduled=make("linked-practice-fixture",{maintenancePlanId:"linked-plan-fixture",maintenanceScheduleId:"fixture-schedule"});scheduled.completion=a.projectCompletion(scheduled);
   const m={id:"linked-plan-fixture",projectId:scheduled.id,vehicleId:vehicle.id,scheduleId:"fixture-schedule",status:"Cancelled",cancelledAt:at,notes:"Retain original maintenance notes",tasks:[],parts:[]};
   const engine=window.MotorNoteReminders,rows=engine.create(a.reminderRecords,{scope:"vehicle",vehicleId:vehicle.id,title:"Retained reminder fixture",note:"Original observation",priority:"normal",dueDate:"",dueTime:"",dueMileage:null},a.vehicles,"reminder-delete-fixture",at);
   a.vehicles=engine.writeVehicles(a.vehicles,rows);
   const reminder=engine.createProject(rows,a.projects,a.vehicles,"reminder-delete-fixture","reminder-project-delete-fixture",at);reminder.status="Cancelled";
   a.projects=[...a.projects,scheduled,reminder];a.maintenancePlans=[...a.maintenancePlans,m];
   if(!await a.saveToStorage("Linked practice fixtures"))throw Error(a.lastSaveError);
   return {scheduled:scheduled.id,reminder:reminder.id,plan:m,reminderRows:JSON.stringify(a.reminderRecords)};
  },plan);
  await open(linked.scheduled);await p.getByRole("button",{name:"Parts",exact:true}).click();await p.locator("[data-closed-project-parts]").waitFor({state:"visible"});assert.equal(await p.locator("[data-closed-project-parts]").isVisible(),true);await p.getByRole("button",{name:/Browse & add inventory parts/}).waitFor({state:"hidden"});assert.equal(await p.getByRole("button",{name:/Browse & add inventory parts/}).isVisible(),false);await p.getByRole("button",{name:"Review project overview"}).click();
  const checked=await app(p,async(a,id)=>{const project=a.projects.find(x=>x.id===id),m=a.maintenancePlans.find(x=>x.projectId===id);m.tasks=[{done:true}];const blocked=!!a.projectDeleteBlocker(project);m.tasks=[];const snapshot=a.createSafetySnapshot;a.createSafetySnapshot=async()=>{m.tasks=[{done:true}];return true;};try{return {blocked,changed:!await a.deleteProjectRecord(id),retained:a.projects.some(x=>x.id===id)};}finally{m.tasks=[];a.createSafetySnapshot=snapshot;}},linked.scheduled);
  assert.deepEqual(checked,{blocked:true,changed:true,retained:true});
  const nonLinksBefore=await app(p,async a=>{const {savedAt,projects,maintenancePlans,...other}=await a.loadGarageState();return JSON.stringify(other);});
  assert.equal(await del.isEnabled(),true);await del.click();await p.waitForFunction(sel=>!window.Alpine.$data(document.querySelector(sel)).projects.some(x=>x.id==="linked-practice-fixture"),selector);await saved(p);
  assert.deepEqual(await app(p,a=>JSON.parse(JSON.stringify(a.maintenancePlans.find(x=>x.id==="linked-plan-fixture")))),{...linked.plan,projectId:null});
  await open(linked.reminder);assert.equal(await del.isEnabled(),true);await del.click();await p.waitForFunction(sel=>!window.Alpine.$data(document.querySelector(sel)).projects.some(x=>x.id==="reminder-project-delete-fixture"),selector);await saved(p);
  assert.equal(await app(p,a=>JSON.stringify(a.reminderRecords)),linked.reminderRows);
  assert.equal(await app(p,async a=>{const {savedAt,projects,maintenancePlans,...other}=await a.loadGarageState();return JSON.stringify(other);}),nonLinksBefore);
  assert.ok(confirmations.some(x=>x.includes("original reminder stays unchanged")));
  await p.reload();await saved(p);assert.equal(await app(p,a=>a.maintenancePlans.find(x=>x.id==="linked-plan-fixture").projectId),null);
  console.log(name,"cancelled practice and untouched project deletion, retained work and linked records, safety snapshot, exact journal tombstone and reload passed");
 }finally{await projectDeletionContext.close();}
 phase="manual cart handoff";
 assert.deepEqual(await page.locator('nav[aria-label="MotorNote navigation"] span').allTextContents(),["Home","Garage","Service","Inventory"]);
 await page.locator('[x-model="newProjectForm.title"]').fill("Fixture cart import");
 await page.locator('button[\\@click="saveNewProject()"]').click();
 await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).projects.some(p=>p.title==="Fixture cart import"),selector);await saved(page);
 const detail=page.getByRole("dialog",{name:"Project detail",exact:true});
 await detail.getByRole("heading",{name:"Fixture cart import",exact:true}).waitFor({state:"visible"});
 assert.deepEqual(await app(page,a=>{const p=a.projects.find(p=>p.title==="Fixture cart import");return {part:p.partRequirements[0]?.partNumber,source:p.procedures[0]?.sourcePath,linked:Object.values(JSON.parse(localStorage.getItem("lifeos.repair.carts.v1")||"{}")).some(c=>c.projectId===p.id)};}),{part:"FIX-1",source:cart.source,linked:true});
 const projectExit=detail.getByRole("button",{name:"Close project",exact:true});assert.equal(await projectExit.innerText(),"Exit");assert.ok((await projectExit.boundingBox()).height>=44);await projectExit.click();await detail.waitFor({state:"hidden"});
 console.log(name,"manual-cart handoff passed");
 phase="factory manual authority";
 const authority=await app(page,async a=>{
  const vehicle=a.vehicles.find(v=>v.id==="scion-xb"),ref={id:"kb-legacy-example",title:"Oil filter",specs:["Historical snapshot"],sourcePath:"/v/1/0/999"};
  if(!vehicle)throw Error("Missing Scion fixture");
  const before=JSON.stringify(ref),link=new URL(a.projectProcedureUrl(ref,vehicle.id),location.origin),search=new URL(a.manualSearchLink("Rear brakes","subaru-crosstrek"),location.origin);
  const mock={activeVehicle:vehicle,activeVehicleId:vehicle.id,vehicles:[vehicle],maintenancePlans:[],projects:[],saveToStorage:async()=>true,openProjectDetail(){}};
  await a.createProjectFromMaintenanceItem.call(mock,{id:"authority-fixture",serviceName:"Oil filter",status:"Red"});
  return {legacyNav:a.groupedMoreTabs.flatMap(g=>g.ids||g.tabs||[]).some(t=>t==="kb"||t.id==="kb"),historicalRoute:a.guidedRepairRoute(ref),snapshot:a.procedureQuickSpecs(ref),unchanged:JSON.stringify(ref)===before,legacyVehicle:link.searchParams.get("vehicle"),legacyHash:link.hash,otherVehicle:search.searchParams.get("vehicle"),otherHash:search.hash,project:mock.projects[0]};
 });
 assert.equal(authority.legacyNav,false);assert.equal(authority.historicalRoute,"");
 assert.deepEqual(authority.snapshot,["Historical snapshot"]);assert.equal(authority.unchanged,true);
 assert.equal(authority.legacyVehicle,"1");assert.equal(authority.legacyHash,"#/search/Oil%20filter");assert.equal(authority.otherVehicle,"0");assert.equal(authority.otherHash,"#/search/Rear%20brakes");
 assert.deepEqual(authority.project.procedures,[]);assert.equal(authority.project.tasks[0].name,"Find and verify factory manual procedure");
 console.log(name,"manual authority routing and historical reference preservation passed");

 phase="order and receiving";
 // Synthetic plan avoids R2 calls; actual app methods, UI and IndexedDB remain in use.
 const ids=await app(page,async(a,plan)=>{a.newProjectForm={title:plan.title,category:"Repair",description:plan.scope,budget:100,priority:"Medium",dueDate:""};await a.saveNewProject(plan);const p=a.projects.find(p=>p.title===plan.title);p.partRequirements[0].partNumber="FIX-1";p.partRequirements[0].unit="each";if(!await a.saveToStorage())throw Error("Fixture plan save failed");return {p:p.id,r:p.partRequirements[0].id};},plan);
 await detail.getByRole("heading",{name:plan.title,exact:true}).waitFor({state:"visible"});
 assert.equal(await detail.getByRole("button",{name:"Overview",exact:true}).getAttribute("aria-pressed"),"true");
 for(const [label,key,heading] of [["Work","work","Project workspace"],["Parts","parts","Parts & procurement"],["Manual","manual","Browse vehicle manuals"],["Records","records","Receipts & project evidence"]]){
  await detail.getByRole("button",{name:label,exact:true}).click();
  await detail.locator('[data-project-view="'+key+'"]').waitFor({state:"visible"});
  assert.equal(await detail.locator('[data-project-view]:visible').count(),1);
  assert.equal(await detail.locator('[data-project-view="'+key+'"]').getByText(heading,{exact:false}).first().isVisible(),true);
  assert.equal(await detail.getByRole("button",{name:"Save Project Workspace"}).isVisible(),true);
 }
 // Exercise the real UI with an ephemeral project copy; no owner data mutation.
 phase="structured factory reference panel";
 await saved(page);
 // getPersistableState stamps each newly generated snapshot; compare all
 // owner fields except that generated timestamp, and compare the committed
 // IndexedDB record (including its original timestamp) without exclusions.
 const factoryOwnerState=()=>app(page,async a=>{
  const {savedAt,...owner}=a.getPersistableState();
  return {owner,committed:await a.loadGarageState(),lastSavedAt:a.lastSavedAt};
 });
 const ownerBefore=await factoryOwnerState();
 assert.ok(ownerBefore.committed,"Expected committed owner record before reference review");
 await app(page,a=>{const p=JSON.parse(JSON.stringify(a.selectedProject));p.id="factory-panel-fixture";p.partRequirements=[...(p.partRequirements||[]),{id:"fixture-material-requirement",description:"Fixture filter (if applicable)",quantity:1,unit:"each",status:"Needs review"}];p.procedures=[{id:"fixture-source",route:"#/v/1/0/1270",title:"Synthetic factory reference"}];p.repairPlan=null;a.openProjectDetail(p);a.projectDetailView="manual";});
 const panel=detail.locator("[data-factory-intelligence]");
 await panel.getByRole("button",{name:"Synthetic factory reference · #1270",exact:true}).click();
 await panel.getByText("Synthetic factory source",{exact:true}).waitFor({state:"visible"});
 await panel.getByText("Factory procedure outline",{exact:true}).click();
 await panel.getByText("Synthetic ordered operation",{exact:true}).waitFor({state:"visible"});
 await panel.getByText("Technical evidence · torque, tools, materials & parts",{exact:true}).click();
 await panel.getByText("Synthetic torque evidence — not a service specification",{exact:true}).waitFor({state:"visible"});
 const materialReview=panel.locator("[data-factory-material-review]");
 await materialReview.getByRole("button",{name:/Fixture filter \(if applicable\)/}).waitFor({state:"visible"});
 await materialReview.getByRole("button",{name:/Fixture filter \(if applicable\)/}).getByText("Exact material name candidate · Needs review",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.selectedProject.partRequirements.filter(r=>r.id==="fixture-material-requirement").length),1);
 await panel.getByText("Diagnostic evidence",{exact:true}).click();
 const diagReview=panel.locator("[data-factory-diagnostic-review]");
 await diagReview.getByText("Synthetic diagnostic question?",{exact:true}).waitFor({state:"visible"});
 await diagReview.getByRole("button",{name:"Review YES · YES: See referenced test",exact:true}).click();
 const diagLink=diagReview.getByRole("link",{name:"Open factory source #1272 ↗",exact:true});
 await diagLink.waitFor({state:"visible"});assert.match(await diagLink.getAttribute("href"),/1272\.html#fixture-test$/);
 await diagReview.getByRole("button",{name:"Review NO · NO: Consult source",exact:true}).click();
 await diagReview.getByText(/No resolved destination extracted/).waitFor({state:"visible"});
 await diagLink.waitFor({state:"hidden"});
 await panel.getByText("Cross-references",{exact:true}).click();
 await panel.getByRole("button",{name:"Find related factory sources"}).click();
 await panel.getByRole("link",{name:"Open related source #1272 ↗"}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.factoryReference.executionEnabled),false);
 const unified=panel.locator("[data-factory-unified-review]");
 await unified.locator("summary").click();
 await unified.getByRole("button",{name:"Review selected source",exact:true}).click();
 await unified.getByText("Review required · not executable",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.factoryReview.sourceCount),1);
 assert.equal(await app(page,a=>a.factoryReview.executionEnabled),false);
 const torqueGroup=unified.locator("[data-factory-review-groups] > details").filter({has:page.locator("summary").filter({hasText:/^torque · /})});
 const torqueFinding=torqueGroup.getByText("Fastener identity unresolved",{exact:true});
 await torqueGroup.locator("summary").waitFor({state:"visible"});
 assert.equal(await torqueGroup.evaluate(el=>el.open),false,"Non-conflict torque group starts collapsed");
 await torqueFinding.waitFor({state:"hidden"});
 await torqueGroup.locator("summary").click();
 await torqueFinding.waitFor({state:"visible"});
 await torqueGroup.locator("summary").click();
 await torqueFinding.waitFor({state:"hidden"});
 await torqueGroup.locator("summary").click();
 await torqueFinding.waitFor({state:"visible"});
 const sourceLink=torqueGroup.locator("[data-factory-finding-source]").first();
 await sourceLink.waitFor({state:"visible"});
 assert.equal(await sourceLink.getAttribute("href"),"/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/1270.html");
 assert.equal(await sourceLink.getAttribute("target"),"_blank");
 assert.match(await sourceLink.getAttribute("rel"),/noopener/);
 assert.deepEqual(await app(page,a=>[
  a.factoryRelatedSourceUrl("scion-xb:page:1270","subaru-crosstrek"),
  a.factoryRelatedSourceUrl("subaru-crosstrek:page:1270","scion-xb"),
  a.factoryRelatedSourceUrl("subaru-crosstrek:page:1270","subaru-crosstrek"),
  a.factoryRelatedSourceUrl("scion-xb:page:1270/../","scion-xb")
 ]),[null,null,"/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/pages/1270.html",null]);
 const coverageGroup=unified.locator("[data-factory-review-groups] > details").filter({has:page.locator("summary").filter({hasText:/^coverage · /})});
 if(await app(page,a=>a.factoryReview.findings.some(f=>f.code==="linked-source-not-reviewed"))){
  await coverageGroup.locator("summary").waitFor({state:"visible"});
  assert.equal(await coverageGroup.evaluate(el=>el.open),true,"Missing linked source automatically expands coverage");
  await coverageGroup.getByText("Linked factory source not included in this review",{exact:true}).first().waitFor({state:"visible"});
 }
 await app(page,a=>{a.selectedProject.procedures.push({id:"fixture-related",route:"#/v/1/0/1272",title:"Related synthetic factory reference"});});
 await unified.getByRole("button",{name:"Review attached project sources",exact:true}).click();
 await unified.getByText(/2 of 2 attached sources reviewed/).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.factoryReview.sourceCount),2);
 assert.equal(await app(page,a=>a.factoryReview.executionEnabled),false);
 // Exercise the presentation with a synthetic conflict report; engine conflict detection is covered separately by unit tests.
 const savedReview=await app(page,a=>JSON.parse(JSON.stringify(a.factoryReview)));
 await app(page,a=>{a.factoryReview=null;});
 await unified.locator("[data-factory-review-groups]").waitFor({state:"hidden"});
 await app(page,(a,report)=>{
  report.findings.push({category:"torque",code:"potential-value-conflict",reason:"Synthetic conflicting torque evidence — review only",locations:[{sourceId:"scion-xb:page:1270"},{sourceId:"scion-xb:page:1272"}],status:"review-required",executionEnabled:false});
  a.factoryReview=report;
 },savedReview);
 await torqueGroup.locator("summary").waitFor({state:"visible"});
 assert.equal(await torqueGroup.evaluate(el=>el.open),true,"Potential conflict automatically expands torque category");
 const conflict=torqueGroup.getByText("Synthetic conflicting torque evidence — review only",{exact:true});
 await conflict.waitFor({state:"visible"});
 const conflictLinks=conflict.locator("..").locator("[data-factory-finding-source]");
 assert.equal(await conflictLinks.count(),2);
 assert.equal(await app(page,a=>a.factoryReview.executionEnabled),false);
 await app(page,a=>{a.factoryReview=null;});
 await unified.locator("[data-factory-review-groups]").waitFor({state:"hidden"});
 await app(page,(a,report)=>{a.factoryReview=report;},savedReview);
 await app(page,a=>{a.selectedProject.procedures=a.selectedProject.procedures.filter(p=>p.id!=="fixture-related");});
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Unified review must not mutate owner state");
 factoryDenied=true;
 try{
  await panel.getByRole("button",{name:"Synthetic factory reference · #1270",exact:true}).click();
  await panel.getByRole("alert").filter({hasText:"Structured evidence unavailable"}).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReference),null);
 }finally{factoryDenied=false;}
 phase="explicit offline factory references";
 const offlinePanel=panel.locator("details").filter({has:page.getByText("Offline factory references",{exact:true})});
 await panel.getByText("Offline factory references",{exact:true}).click();
 await offlinePanel.getByRole("button",{name:"Save offline",exact:true}).click();
 await offlinePanel.getByText("Saved on this device.",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByText("✓ Saved offline",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByRole("button",{name:"Save offline",exact:true}).click();
 await offlinePanel.getByText("Already saved.",{exact:true}).waitFor({state:"visible"});
 await context.setOffline(true);
 try{
  await offlinePanel.getByRole("button",{name:"Open saved",exact:true}).click();
  await panel.getByText("Saved offline candidate · not freshly verified · review required",{exact:true}).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReference.offline),true);
  assert.equal(await app(page,a=>a.factoryReference.executionEnabled),false);
  await panel.getByText("Cross-references",{exact:true}).waitFor({state:"hidden"});
  await panel.locator("[data-factory-unified-review] summary").click();
  await panel.locator("[data-factory-unified-review]").getByRole("button",{name:"Review saved sources only",exact:true}).click();
  await panel.locator("[data-factory-unified-review]").getByText(/1 of 1 saved sources reviewed/).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReview.executionEnabled),false);
  // Reopen through a new store instance and verify vehicle-specific keys.
  assert.deepEqual(await page.evaluate(async()=>{const {createFactoryCandidateStore}=await import("/factory-candidate-store.mjs");const store=createFactoryCandidateStore();return [(await store.list("scion-xb")).length,(await store.list("subaru-crosstrek")).length];}),[1,0]);
  await offlinePanel.getByRole("button",{name:"Remove saved",exact:true}).click();
  await offlinePanel.getByText("Saved copy removed.",{exact:true}).waitFor({state:"visible"});
  await offlinePanel.getByText("Not saved",{exact:true}).waitFor({state:"visible"});
  await offlinePanel.getByText("0 / 1 saved",{exact:true}).waitFor({state:"visible"});
  await offlinePanel.getByRole("button",{name:"Open saved",exact:true}).click();
  await offlinePanel.getByText("No saved copy for this source.",{exact:true}).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReference),null);
 }finally{await context.setOffline(false);}
 await offlinePanel.getByRole("button",{name:"Save offline",exact:true}).click();
 await offlinePanel.getByText("Saved on this device.",{exact:true}).waitFor({state:"visible"});
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Offline reference actions must not change owner state");
 console.log(name,"explicit offline reference IndexedDB lifecycle passed");
 phase="offline reference corruption and recovery";
 // Damage only the synthetic candidate cache; never alter owner storage.
 const damageCandidate=mode=>page.evaluate(async mode=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open("motornote_factory_candidates_v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction("sources","readwrite"),store=tx.objectStore("sources"),req=store.getAll();
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error("Fixture transaction aborted"));tx.onerror=()=>reject(tx.error);
   req.onsuccess=()=>{const row=req.result.find(x=>x.vehicleId==="scion-xb"&&x.sourceId==="scion-xb:page:1270");if(!row){tx.abort();return;}row.json+=" ";if(mode==="conflict")row.localSha256="f".repeat(64);store.put(row);};
  });}finally{db.close();}
 },mode);
 const checkDamaged=async()=>{
  await app(page,a=>a.refreshOfflineFactorySaved(a.selectedProject));
  await offlinePanel.getByText("0 / 1 saved",{exact:true}).waitFor({state:"visible"});
  await offlinePanel.getByText("Not saved",{exact:true}).waitFor({state:"visible"});
  await offlinePanel.getByRole("button",{name:"Open saved",exact:true}).click();
  await offlinePanel.getByText("Failed: Offline evidence integrity mismatch",{exact:true}).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReference),null);
 };
 await damageCandidate("recoverable");
 await checkDamaged();
 await offlinePanel.getByRole("button",{name:"Save offline",exact:true}).click();
 await offlinePanel.getByText("Saved on this device.",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByRole("button",{name:"Open saved",exact:true}).click();
 await panel.getByText("Saved offline candidate · not freshly verified · review required",{exact:true}).waitFor({state:"visible"});
 await damageCandidate("conflict");
 await checkDamaged();
 await offlinePanel.getByRole("button",{name:"Save offline",exact:true}).click();
 await offlinePanel.getByText("Failed: Offline revision conflict",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByRole("button",{name:"Remove saved",exact:true}).click();
 await offlinePanel.getByText("Saved copy removed.",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByRole("button",{name:"Save offline",exact:true}).click();
 await offlinePanel.getByText("Saved on this device.",{exact:true}).waitFor({state:"visible"});
 await offlinePanel.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Corruption and explicit recovery must not alter owner state");
 console.log(name,"offline corruption rejection, saved indicator integrity, verified repair and conflict recovery passed");
 phase="obsolete corpus revision isolation and cleanup";
 // Seed old-revision synthetic copies of a current fixture, including another vehicle.
 const oldRevision="synthetic-old-revision",otherRevision="synthetic-other-revision";
 await page.evaluate(async ({oldRevision,otherRevision})=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open("motornote_factory_candidates_v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction("sources","readwrite"),store=tx.objectStore("sources"),req=store.getAll();
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error("Revision fixture aborted"));tx.onerror=()=>reject(tx.error);
   req.onsuccess=()=>{const row=req.result.find(x=>x.vehicleId==="scion-xb"&&x.sourceId==="scion-xb:page:1270");if(!row){tx.abort();return;}
    store.put({...row,corpusRevision:oldRevision});store.put({...row,corpusRevision:oldRevision,sourceId:"scion-xb:page:1272"});
    store.put({...row,corpusRevision:otherRevision});store.put({...row,corpusRevision:oldRevision,vehicleId:"subaru-crosstrek",sourceId:"subaru-crosstrek:page:1270"});
   };
  });}finally{db.close();}
 },{oldRevision,otherRevision});
 const revisionState=()=>page.evaluate(async()=>{
  const {createFactoryCandidateStore}=await import("/factory-candidate-store.mjs"),{CORPUS_REVISION}=await import("/factory-corpus-adapter.mjs"),store=createFactoryCandidateStore();
  let refused=false;try{await store.removeObsolete("scion-xb",CORPUS_REVISION);}catch(e){refused=/current corpus/.test(e.message);}
  return {refused,current:(await store.list("scion-xb")).map(x=>x.sourceId),old:(await store.listObsolete("scion-xb")).map(x=>[x.revision,x.count]),other:(await store.listObsolete("subaru-crosstrek")).map(x=>[x.revision,x.count]),oldOnly:await store.read("scion-xb","scion-xb:page:1272")};
 });
 assert.deepEqual(await revisionState(),{refused:true,current:["scion-xb:page:1270"],old:[[oldRevision,2],[otherRevision,1]],other:[[oldRevision,1]],oldOnly:null});
 await app(page,a=>a.refreshOfflineFactorySaved(a.selectedProject));
 const revisionPanel=offlinePanel.locator("[data-factory-obsolete-revisions]");
 await revisionPanel.getByText("Outdated saved references",{exact:true}).waitFor({state:"visible"});
 const oldGroup=revisionPanel.locator("div.border-t").filter({has:page.getByText("Revision "+oldRevision,{exact:true})});
 await oldGroup.getByText(/2 outdated copies/).waitFor({state:"visible"});
 await offlinePanel.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
 const dialogCount=dialogs.length;
 await oldGroup.getByRole("button",{name:"Remove this outdated revision",exact:true}).click();
 await offlinePanel.getByText("2 outdated saved references removed.",{exact:true}).waitFor({state:"visible"});
 await oldGroup.waitFor({state:"hidden"});
 assert.equal(dialogs.length,dialogCount+1);assert.match(dialogs.at(-1),/Remove 2 outdated saved references/);
 assert.deepEqual(await revisionState(),{refused:true,current:["scion-xb:page:1270"],old:[[otherRevision,1]],other:[[oldRevision,1]],oldOnly:null});
 await page.evaluate(async({oldRevision,otherRevision})=>{const {createFactoryCandidateStore}=await import("/factory-candidate-store.mjs"),store=createFactoryCandidateStore();await store.removeObsolete("scion-xb",otherRevision);await store.removeObsolete("subaru-crosstrek",oldRevision);},{oldRevision,otherRevision});
 await app(page,a=>a.refreshOfflineFactorySaved(a.selectedProject));
 await revisionPanel.waitFor({state:"hidden"});
 await offlinePanel.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
 assert.deepEqual(await revisionState(),{refused:true,current:["scion-xb:page:1270"],old:[],other:[],oldOnly:null});
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Revision cleanup must not alter owner state");
 console.log(name,"obsolete revision isolation, confirmation, scoped cleanup and current revision protection passed");


 // Exercise the existing guided screen on an ephemeral copy, never persisted.
 await app(page,a=>{const p=JSON.parse(JSON.stringify(a.selectedProject));p.repairPlan={vehicleId:"scion-xb",scope:"Synthetic",sections:["Fixture"],documents:[{id:"fixture-doc",title:"Synthetic factory reference",role:"component",route:"#/v/1/0/1270",sourcePath:"/v/1/0/1270",steps:[{number:1,title:"Synthetic completed operation"},{number:2,title:"Synthetic pending operation"},{number:3,title:"Synthetic next operation"},{number:4,title:"Synthetic later operation"}]}],parts:[],tools:[],warnings:[],unavailable:[]};const step=a.guidedDocumentSteps(p.repairPlan.documents[0])[0];p.guidedExecution={completed:{scope:"fixture"},factoryStepChecks:{[step.key]:{title:step.title}}};a.openProjectGuided(p);});
 const guidedFactory=page.locator('[x-show="modals.projectGuided"]');
 await guidedFactory.getByRole("heading",{name:"Prepare parts and equipment",exact:true}).waitFor({state:"visible"});
 const guidedEvidence=guidedFactory.locator("[data-guided-factory-evidence]");
 const checkGuidedTargets=async()=>{const failures=await guidedFactory.evaluate(root=>Array.from(root.querySelectorAll('button,a[href],summary,input:not([type=checkbox]),select,textarea,label:has(>input[type=checkbox])')).filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=="hidden").map(e=>({text:(e.innerText||e.getAttribute("aria-label")||e.tagName).slice(0,80),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})).filter(r=>r.w<43.5||r.h<43.5));assert.deepEqual(failures,[],"Visible guided controls meet 44px minimum target size");};
 await checkGuidedTargets();
 await guidedEvidence.getByText("Advanced factory evidence review",{exact:true}).click();
 await guidedEvidence.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
 await guidedEvidence.locator("[data-guided-offline-source]").getByText("✓ Saved offline",{exact:true}).waitFor({state:"visible"});
 await guidedEvidence.getByRole("button",{name:"Synthetic factory reference · #1270",exact:true}).click();
 await guidedEvidence.getByText("Synthetic tool evidence",{exact:true}).waitFor({state:"visible"});
 phase="guided offline reference lifecycle";
 await context.setOffline(true);
 try{
  await guidedEvidence.getByRole("button",{name:"Open saved Synthetic factory reference · #1270",exact:true}).click();
  await guidedEvidence.getByText(/Saved offline candidate · not freshly verified/).waitFor({state:"visible"});
  await guidedEvidence.getByText("Synthetic tool evidence",{exact:true}).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReference.offline),true);
  assert.equal(await app(page,a=>a.factoryReference.executionEnabled),false);
  const guidedReview=guidedEvidence.locator("[data-guided-unified-review]");
  await guidedReview.locator("summary").click();
  await guidedReview.getByRole("button",{name:"Review saved sources only",exact:true}).click();
  await guidedReview.getByText(/1 of 1 saved sources reviewed/).waitFor({state:"visible"});
  const guidedTorque=guidedReview.locator("[data-factory-review-groups] > details").filter({has:page.locator("summary").filter({hasText:/^torque · /})});
  await guidedTorque.locator("summary").waitFor({state:"visible"});
  if(!await guidedTorque.evaluate(el=>el.open))await guidedTorque.locator("summary").click();
  const guidedSource=guidedTorque.locator("[data-factory-finding-source]").first();
  await guidedSource.waitFor({state:"visible"});
  assert.equal(await guidedSource.getAttribute("href"),"/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/1270.html");
  assert.match(await guidedSource.innerText(),/connection may be required/);

  assert.equal(await app(page,a=>a.factoryReview.executionEnabled),false);
  await app(page,a=>{a.selectedProject.guidedExecution.completed.readiness="fixture";a.goGuidedPhase(2);});
  assert.equal(await app(page,a=>a.factoryReview),null);
  await guidedFactory.getByRole("heading",{name:"Perform verified factory procedure",exact:true}).waitFor({state:"visible"});
  const stepSummary=guidedFactory.locator("[data-guided-step-progress]:visible");
  assert.match(await stepSummary.textContent(),/Step 2 \/ 4/);
  const compactRef=guidedFactory.locator("[data-guided-reference-details]").first(),compactNav=guidedFactory.locator("[data-guided-nav-details]");
  assert.equal(await compactRef.isVisible(),false);
  assert.equal(await compactNav.isVisible(),false);
  assert.equal(await guidedFactory.getByRole("button",{name:"Confirm work complete →",exact:true}).isVisible(),false);
  const current=guidedFactory.locator('[data-guided-step][data-step-position="current"]:visible'),next=guidedFactory.locator('[data-guided-step][data-step-position="next"]:visible');
  assert.equal(await guidedFactory.locator("[data-guided-step]:visible").count(),2);
  assert.equal(await guidedFactory.locator("[data-guided-secondary-tools]").isVisible(),false);
  assert.equal(await guidedEvidence.isVisible(),false);
  assert.equal(await guidedFactory.locator("[data-guided-timer]").isVisible(),true);
  assert.match(await current.innerText(),/Synthetic pending operation/);
  const exactSource=current.locator("[data-guided-exact-step-source]");assert.ok((await exactSource.boundingBox()).height>=44);const sourcePath="/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/1270.html";await exactSource.click();assert.equal(await app(page,a=>new URL(a.factoryInstruction.src).pathname),sourcePath);await page.getByRole("dialog",{name:"Factory instructions"}).getByRole("button",{name:"Close ✕",exact:true}).click();assert.match(await current.innerText(),/Synthetic pending operation/);
  assert.match(await next.innerText(),/Synthetic next operation/);
  assert.equal(await guidedFactory.locator("[data-guided-step]").filter({hasText:"Synthetic completed operation"}).isVisible(),false);
  assert.equal(await guidedFactory.locator("[data-guided-step]").filter({hasText:"Synthetic later operation"}).isVisible(),false);
  const actions=guidedFactory.locator("[data-guided-focus-actions]:visible"),done=actions.getByRole("button",{name:"Done & next →",exact:true}),manual=actions.getByRole("button",{name:"Manual",exact:true});
  const db=await done.boundingBox(),mb=await manual.boundingBox(),previous=actions.locator("[data-workshop-previous]"),pb=await previous.boundingBox();
  assert.ok(db.height>=64&&pb.height>=64&&mb.height>=44&&db.width>=pb.width&&db.x>pb.x,"Glove-sized Previous/Done & next controls fixed at bottom");
  assert.match(await guidedFactory.locator("[data-workshop-progress]").innerText(),/Step \d+ of \d+/);assert.ok(await guidedFactory.locator("[data-workshop-header] [role=progressbar]").getAttribute("aria-valuenow")!==null);assert.ok(await guidedFactory.locator("[data-workshop-header]").getByText("Workshop Mode",{exact:true}).isVisible());
  assert.equal(await next.getByRole("button",{name:"Done & next →",exact:true}).count(),0);
  // Simulate the durable completion record without persisting the ephemeral fixture.
  await app(page,a=>{const p=a.selectedProject,d=p.repairPlan.documents[0],step=a.guidedFocusStep(p,d);p.guidedExecution.factoryStepChecks[step.key]={title:step.title};});
  await current.getByText("3. Synthetic next operation",{exact:true}).waitFor({state:"visible"});
  await next.getByText("4. Synthetic later operation",{exact:true}).waitFor({state:"visible"});
  assert.equal(await guidedFactory.locator("[data-guided-step]:visible").count(),2);
  assert.equal(await guidedFactory.locator("[data-guided-step]").filter({hasText:"Synthetic pending operation"}).count(),0);
  assert.equal(await actions.getByRole("button",{name:"Done & next →",exact:true}).count(),1);
  assert.equal(await next.getByRole("button",{name:"Done & next →",exact:true}).count(),0);
  await checkGuidedTargets();

  assert.equal(await app(page,a=>a.factoryReference),null);
  if(!await guidedEvidence.isVisible())await guidedFactory.locator("[data-guided-stage-toggle]").click();
  await guidedEvidence.waitFor({state:"visible"});
  const advancedOfflineDetails=guidedEvidence.locator(":scope > details");
  if(!await advancedOfflineDetails.evaluate(el=>el.open))await advancedOfflineDetails.locator(":scope > summary").click();
  await guidedEvidence.getByRole("button",{name:"Open saved Synthetic factory reference · #1270",exact:true}).waitFor({state:"visible"});
  await guidedEvidence.getByRole("button",{name:"Open saved Synthetic factory reference · #1270",exact:true}).click();
  await guidedEvidence.getByText(/Saved offline candidate · not freshly verified/).waitFor({state:"visible"});
  await guidedEvidence.getByText("Synthetic ordered operation",{exact:true}).waitFor({state:"visible"});
  await guidedEvidence.getByText("Synthetic torque evidence — not a service specification",{exact:true}).waitFor({state:"visible"});
  await guidedEvidence.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
  await guidedEvidence.locator("[data-guided-offline-source]").getByText("✓ Saved offline",{exact:true}).waitFor({state:"visible"});
  const offlineMaterial=guidedEvidence.locator("[data-factory-material-review]");
  await offlineMaterial.getByRole("button",{name:/Fixture filter \(if applicable\)/}).waitFor({state:"visible"});
  await offlineMaterial.getByRole("button",{name:/Fixture filter \(if applicable\)/}).getByText("Exact material name candidate · Needs review",{exact:true}).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.selectedProject.partRequirements.filter(r=>r.id==="fixture-material-requirement").length),1);
  assert.equal(await app(page,a=>a.factoryReference.executionEnabled),false);
  await guidedFactory.getByRole("button",{name:"Exit",exact:true}).click();
  assert.equal(await app(page,a=>a.factoryReference),null);
 }finally{await context.setOffline(false);}
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Guided offline review must not mutate owner state");
 console.log(name,"guided offline readiness and work evidence, phase reset and exit passed");
 // Same shared Workshop renderer with another vehicle and no source-established tools, torque or figures.
 await app(page,a=>{window.__workshopSecondPrior={selected:a.selectedProject,vehicles:a.vehicles};if(!a.vehicles.some(v=>v.id==="subaru-crosstrek"))a.vehicles=[...a.vehicles,{id:"subaru-crosstrek",name:"2019 Subaru Crosstrek",engine:"FB20D"}];const p={id:"workshop-subaru-fixture",vehicleId:"subaru-crosstrek",title:"Synthetic Subaru work",status:"Planned",tasks:[],partRequirements:[],procedures:[],attachments:[],repairPlan:{vehicleId:"subaru-crosstrek",scope:"Synthetic under cover removal",sections:["Front Under Cover"],documents:[{id:"factory-0-14687",title:"Front Under Cover: Removal",role:"component",sourcePath:"/v/0/0/14687",route:"#/v/0/0/14687",steps:[{number:1,title:"Synthetic Subaru operation"}]}],parts:[],tools:[],warnings:[],unavailable:[]},guidedExecution:{completed:{scope:"fixture",readiness:"fixture"}}};a.openProjectGuided(p);a.goGuidedPhase(2);});
 try{
  const second=guidedFactory.locator('[data-guided-step][data-step-position="current"]:visible');await second.getByText("Synthetic Subaru operation",{exact:true}).waitFor({state:"visible"});
  assert.match(await guidedFactory.locator("[data-workshop-header]").innerText(),/Subaru/);assert.match(await guidedFactory.locator("[data-workshop-progress]").innerText(),/Step 1 of 1/);
  for(const attr of ["image","tool","torque"])assert.equal(await second.locator("[data-workshop-"+attr+"-missing]:visible").count(),1);
  const secondState=await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution));await second.locator("[data-guided-exact-step-source]").click();assert.match(await app(page,a=>new URL(a.factoryInstruction.src).pathname),/subaru-service-manual\/.*\/14687\.html$/);
  await page.getByRole("dialog",{name:"Factory instructions"}).getByRole("button",{name:"Close ✕",exact:true}).click();assert.equal(await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution)),secondState);
  await guidedFactory.getByRole("button",{name:"Exit",exact:true}).click();
 }finally{await app(page,a=>{const prior=window.__workshopSecondPrior;a.selectedProject=prior.selected;a.vehicles=prior.vehicles;delete window.__workshopSecondPrior;a.modals.projectGuided=false;});}
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Second vehicle Workshop inspection never changes owner state");

 await app(page,a=>{const p=JSON.parse(JSON.stringify(a.selectedProject));p.guidedExecution={completed:{scope:"fixture",readiness:"fixture"}};a.openProjectGuided(p);a.goGuidedPhase(2);});

 await guidedFactory.getByRole("heading",{name:"Perform verified factory procedure",exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.factoryReference),null);
  await context.route("**/m/scion-service-manual/**/pages/1270.html",route=>route.fulfill({contentType:"text/html",body:"<h1>Synthetic factory manual</h1><p>Fixture instructions</p><div style='width:960px;height:1200px'>Wide and tall fixture</div>"}));
  if(!await guidedFactory.locator("[data-guided-reference-details]:visible").count())await guidedFactory.locator("[data-guided-stage-toggle]").click();
  const referenceDetails=guidedFactory.locator("[data-guided-reference-details]:visible");
  if(!await referenceDetails.evaluate(el=>el.open))await referenceDetails.locator("summary").click();
  const source=referenceDetails.locator("a").first();
  await source.click();
  const instruction=page.getByRole("dialog",{name:"Factory instructions",exact:true});await instruction.waitFor({state:"visible"});
  await instruction.frameLocator("iframe").getByRole("heading",{name:"Synthetic factory manual"}).waitFor({state:"visible"});
  assert.match(await instruction.getByRole("link",{name:"Open in new tab"}).getAttribute("href"),/\/pages\/1270\.html$/);
  const modalZoom=instruction.locator("[data-manual-modal-zoom] output"),fitPage=instruction.getByRole("button",{name:"Fit to page",exact:true});
  const widthZoom=parseInt(await modalZoom.textContent(),10);assert.ok(widthZoom>0&&widthZoom<=100);
  await fitPage.click();const pageZoom=parseInt(await modalZoom.textContent(),10);assert.ok(pageZoom>0&&pageZoom<=widthZoom);
  await instruction.getByRole("button",{name:"Zoom in",exact:true}).click();assert.ok(parseInt(await modalZoom.textContent(),10)>pageZoom);
  await fitPage.click();assert.equal(parseInt(await modalZoom.textContent(),10),pageZoom);
  for(const button of await instruction.locator("[data-manual-modal-zoom] button").all()){const size=await button.boundingBox();assert.ok(size.width>=44&&size.height>=48);}

  await instruction.getByRole("button",{name:"Close ✕",exact:true}).click();await instruction.waitFor({state:"hidden"});
  assert.equal(await guidedFactory.locator("[data-guided-docs]").isVisible(),true);await context.unroute("**/m/scion-service-manual/**/pages/1270.html");
  // Use a synthetic original page to exercise exact step focus and ambiguous fallback.
  await app(page,a=>{const p=a.selectedProject,d=p.repairPlan.documents[0],step=a.guidedFocusStep(p,d);d.structuredSteps=[{number:step.number,title:step.title,detail:"Synthetic detail",source:{documentId:d.id,route:d.route,quote:step.title,matchMode:"unique-heading"}}];});
  const focusTitle=await app(page,a=>a.guidedFocusStep(a.selectedProject,a.selectedProject.repairPlan.documents[0]).title);
  let duplicateFocus=false;
  await context.route("**/m/scion-service-manual/**/pages/1270.html",route=>route.fulfill({contentType:"text/html",body:'<h1>Synthetic factory reference</h1><div style="height:1800px">Before operation</div><ol class="ARABICNUM"><li><span class="clsEmphBOLD">'+focusTitle+'</span><p>Original instruction</p></li>'+(duplicateFocus?'<li><span class="clsEmphBOLD">'+focusTitle+'</span><p>Different instruction</p></li>':'')+'</ol><div style="height:1000px">After operation</div>'}));
  const manualButton=guidedFactory.locator('[data-guided-focus-manual]:visible');
  await manualButton.click();
  await instruction.locator("[data-manual-focus-status]").getByText("Matched factory instruction · highlighted below.",{exact:true}).waitFor({state:"visible"});
  const focused=instruction.frameLocator("iframe").locator("[data-mn-step-highlight]");
  assert.equal(await focused.count(),1);assert.equal(await focused.textContent(),focusTitle);
  assert.ok(await focused.evaluate(el=>el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().top<el.ownerDocument.defaultView.innerHeight),"Exact heading scrolled into iframe viewport");
  await instruction.getByRole("button",{name:"Zoom in",exact:true}).click();assert.equal(await focused.count(),1);
  await instruction.getByRole("button",{name:"Close ✕",exact:true}).click();
  duplicateFocus=true;await manualButton.click();
  await instruction.locator("[data-manual-focus-status]").getByText("Full factory page · exact step highlight unavailable.",{exact:true}).waitFor({state:"visible"});
  assert.equal(await instruction.frameLocator("iframe").locator("[data-mn-step-highlight]").count(),0);
  await instruction.getByRole("button",{name:"Close ✕",exact:true}).click();
  await context.unroute("**/m/scion-service-manual/**/pages/1270.html");
  console.log(name,"guided manual exact step focus, zoom and ambiguous fallback passed");
 // Reproduce the Subaru link reported from iPhone Safari: a normal click
 // follows an exact relative factory reference inside the sandboxed modal.
 const subaruRoot="/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/pages/";
 const parentRef=subaruRoot+"14687.html",childRef=subaruRoot+"14688.html",badRef=subaruRoot+"14689.html";
 await context.route("**/m/subaru-service-manual/**/pages/14687.html",route=>route.fulfill({contentType:"text/html",body:'<h1>Fixture parent reference</h1><a href="14688.html">Front Under Cover: Installation</a><a href="14689.html">Missing factory reference</a><a href="/m/scion-service-manual/2006%20Scion%20xB%20Standard/pages/1270.html">Wrong vehicle</a><a href="https://example.invalid/">External reference</a>'}));
 await context.route("**/m/subaru-service-manual/**/pages/14688.html",route=>route.fulfill({contentType:"text/html",body:'<h1>Front Under Cover: Installation</h1><p>Synthetic source content for navigation only</p>'}));
 await context.route("**/m/subaru-service-manual/**/pages/14689.html",route=>route.fulfill({status:404,contentType:"text/plain",body:"Not found"}));
 await app(page,(a,url)=>a.openFactoryInstruction(url,"Fixture parent reference","subaru-crosstrek"),parentRef);
 const referenceFrame=instruction.frameLocator("iframe");
 await referenceFrame.getByRole("heading",{name:"Fixture parent reference",exact:true}).waitFor({state:"visible"});
 for(const label of ["Wrong vehicle","External reference"]){
  const denied=referenceFrame.getByRole("link",{name:label,exact:true});
  assert.equal(await denied.getAttribute("href"),null,"Denied link cannot navigate natively");
  assert.equal(await denied.getAttribute("aria-disabled"),"true");
  await denied.click({force:true});
 }
 assert.equal(await instruction.locator("iframe").getAttribute("sandbox"),"allow-same-origin","Factory frame must remain script-free");
 assert.equal(await app(page,a=>new URL(a.factoryInstruction.src).pathname),parentRef);
 await referenceFrame.getByRole("link",{name:"Front Under Cover: Installation",exact:true}).click();
 await instruction.getByRole("heading",{name:"Front Under Cover: Installation",exact:true}).waitFor({state:"visible"});
 await referenceFrame.getByRole("heading",{name:"Front Under Cover: Installation",exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>new URL(a.factoryInstruction.src).pathname),childRef);
 assert.match(await instruction.getByRole("link",{name:"Open in new tab"}).getAttribute("href"),/\/14688\.html$/);
 const backReference=instruction.locator("[data-manual-reference-back]");
 await backReference.click();
 await referenceFrame.getByRole("heading",{name:"Fixture parent reference",exact:true}).waitFor({state:"visible"});
 await backReference.waitFor({state:"hidden"});
 await referenceFrame.getByRole("link",{name:"Missing factory reference",exact:true}).click();
 await instruction.getByText("Factory source unavailable or could not be verified. No unrelated page will be displayed.",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.factoryInstruction.ready),false);
 await backReference.click();
 await referenceFrame.getByRole("heading",{name:"Fixture parent reference",exact:true}).waitFor({state:"visible"});
 await instruction.getByRole("button",{name:"Close ✕",exact:true}).click();
 for(const n of [14687,14688,14689])await context.unroute("**/m/subaru-service-manual/**/pages/"+n+".html");
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Cross-reference navigation must not mutate repair or inventory records");
 console.log(name,"same-vehicle factory cross-reference tap, Back, denied external links and missing-source recovery passed");

 if(!await guidedEvidence.getByRole("button",{name:"Synthetic factory reference · #1270",exact:true}).isVisible())await guidedEvidence.getByText("Advanced factory evidence review",{exact:true}).click();
 await guidedEvidence.getByRole("button",{name:"Synthetic factory reference · #1270",exact:true}).click();
 await guidedEvidence.getByText("Synthetic ordered operation",{exact:true}).waitFor({state:"visible"});
 await guidedEvidence.getByText("Synthetic torque evidence — not a service specification",{exact:true}).waitFor({state:"visible"});
 const inlineSource=guidedFactory.locator("[data-guided-inline-source]").first();
 await inlineSource.locator("summary").click();
 assert.equal(await inlineSource.getByRole("button",{name:"View original step illustrations & torque evidence",exact:true}).isVisible(),false,"An already loaded source does not require another fetch");
 assert.equal(await guidedFactory.evaluate(root=>Boolean(root.querySelector("[data-guided-docs]").compareDocumentPosition(root.querySelector("[data-guided-factory-evidence]")) & Node.DOCUMENT_POSITION_FOLLOWING)),true,"Advanced review follows the primary repair instructions");
 await inlineSource.locator("[data-inline-source-loaded]").getByText("Synthetic ordered operation",{exact:true}).waitFor({state:"visible"});
 await inlineSource.locator("[data-inline-source-step]").getByText("Synthetic torque evidence — not a service specification",{exact:true}).waitFor({state:"visible"});
 await checkGuidedTargets();
 // A source with ordered corpus evidence but no saved numbered operations must
 // render in the primary card, not behind Advanced review.
 await app(page,a=>{const p=a.selectedProject,doc=p.repairPlan.documents[0];doc.steps=[];doc.structuredSteps=[];a.guidedMoreOpen=false;a.guidedStageControls=false;a.resetFactoryReference();});
 const primaryReference=guidedFactory.locator("[data-guided-primary-reference]:visible");
 await primaryReference.getByText("Synthetic ordered operation",{exact:true}).waitFor({state:"visible"});
 await primaryReference.getByText("Synthetic torque evidence — not a service specification",{exact:true}).waitFor({state:"visible"});
 assert.equal(await guidedEvidence.isVisible(),false);
 assert.equal(await guidedFactory.locator("[data-guided-inline-source]").first().isVisible(),false);
 assert.equal(await guidedFactory.locator("[data-guided-nav-details]").isVisible(),false);
 assert.equal(await app(page,a=>a.factoryReference.executionEnabled),false);
 await app(page,a=>{a.factoryReference={...a.factoryReference,diagrams:[]};});
 await primaryReference.getByText("No illustration in original factory procedure.",{exact:true}).waitFor({state:"visible"});
 await app(page,a=>{a.factoryReference={...a.factoryReference,diagrams:[{id:"missing-asset",assetExists:false,url:null}]};});
 await primaryReference.locator("[data-guided-image-unavailable]").waitFor({state:"visible"});
 assert.equal(await primaryReference.locator("[data-guided-image-status]").isVisible(),false);
 await app(page,a=>{a.factoryReference={...a.factoryReference,diagrams:[{id:a.factoryReference.id+":fixture-image",assetExists:true,url:"/m/scion-service-manual/2006%20Scion%20xB%20Standard/images/synthetic-substep.gif",label:"Synthetic original page illustration"}]};});
 const image=primaryReference.locator("[data-guided-primary-image]");
 await image.waitFor({state:"visible"});
 await page.waitForFunction(()=>{const i=document.querySelector("[data-guided-primary-image]");return !!i&&i.complete&&i.naturalWidth>0;});
 assert.equal(await primaryReference.evaluate(el=>Boolean(el.querySelector("[data-guided-primary-image]").compareDocumentPosition(el.querySelector("[data-guided-primary-source-step]"))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
 await primaryReference.getByRole("button",{name:"Enlarge illustration ↗",exact:true}).click();
 await instruction.waitFor({state:"visible"});await instruction.getByRole("button",{name:"Close ✕",exact:true}).click();
 await guidedFactory.locator("[data-guided-stage-toggle]").click();
 await guidedEvidence.waitFor({state:"visible"});
 await guidedFactory.locator("[data-guided-stage-toggle]").click();
 await guidedEvidence.waitFor({state:"hidden"});
 await checkGuidedTargets();
 console.log(name,"unnumbered factory reference primary illustration, instructions, torque and collapsed extras passed");
 // Actual Subaru page identities and association shapes, through the hashed adapter.
 const subaruFigures=await app(page,async a=>{
  const {createFactoryCorpusAdapter}=await import("/factory-corpus-adapter.mjs");
  const ref=await createFactoryCorpusAdapter().loadSource("subaru-crosstrek","subaru-crosstrek:page:14687");
  const doc={id:"factory-0-14687",route:"#/v/0/0/14687",sourcePath:"/v/0/0/14687",steps:[],title:"Front Under Cover: Removal"};
  const project={vehicleId:"subaru-crosstrek"};
  const original=a.guidedPrimaryReferenceDiagrams(project,doc,ref).map(d=>d.url);
  const outlineMissing=a.guidedPrimaryReferenceDiagrams(project,doc,{...ref,procedure:null}).map(d=>d.url);
  const foreign=a.guidedPrimaryReferenceDiagrams({vehicleId:"scion-xb"},doc,ref);
  const wrongPage=a.guidedPrimaryReferenceDiagrams(project,{...doc,route:"#/v/0/0/14688"},ref);
  return {original,outlineMissing,foreign,wrongPage};
 });
 const expectedSubaru=["G11246458","G12399174"].map(n=>"/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/images/"+n+".png");
 assert.deepEqual(subaruFigures.original,expectedSubaru);
 assert.deepEqual(subaruFigures.outlineMissing,expectedSubaru);
 assert.deepEqual(subaruFigures.foreign,[]);
 assert.deepEqual(subaruFigures.wrongPage,[]);
 const relatedRemoval=await app(page,a=>{
  const removal={id:"factory-0-7655",route:"#/v/0/0/7655",sourcePath:"/v/0/0/7655",title:"Front Oxygen (A/F) Sensor: Removal"};
  const install={id:"factory-0-7656",route:"#/v/0/0/7656",sourcePath:"/v/0/0/7656",title:"Front Oxygen (A/F) Sensor: Installation"};
  const other={id:"factory-0-7658",route:"#/v/0/0/7658",sourcePath:"/v/0/0/7658",title:"Rear Oxygen Sensor: Removal"};
  const p={vehicleId:"subaru-crosstrek",repairPlan:{documents:[other,removal,install]}};
  return {match:a.guidedRelatedRemoval(p,install)?.id,wrongVehicle:a.guidedRelatedRemoval({...p,vehicleId:"scion-xb"},install),ambiguous:a.guidedRelatedRemoval({...p,repairPlan:{documents:[removal,{...removal,id:"duplicate"},install]}},install)};
 });
 assert.equal(relatedRemoval.match,"factory-0-7655");
 assert.equal(relatedRemoval.wrongVehicle,null);
 assert.equal(relatedRemoval.ambiguous,null);
 console.log(name,"Original image absence distinguished from unavailable evidence; related removal stays vehicle scoped");

 console.log(name,"Subaru 14687 exact corpus image associations survive missing outline and reject foreign pages");

 await guidedFactory.getByRole("button",{name:"Exit",exact:true}).click();
 await app(page,(a,id)=>a.openProjectDetail(a.projects.find(p=>p.id===id)),ids.p);
 assert.equal(await app(page,a=>a.factoryReference),null);
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Factory reference review must not alter or resave owner data");
 console.log(name,"structured factory evidence, cross-references, denial and owner isolation passed");
 phase="device-wide factory storage cleanup";
 await detail.getByRole("button",{name:"Close project",exact:true}).click();
 await app(page,a=>{a.currentTab="database";});
 await tab(page,"database");
 const syncCard=page.locator("[data-database-sync]");
 await syncCard.getByRole("button",{name:"Open synchronization",exact:true}).waitFor({state:"visible"});
 assert.ok((await syncCard.getByRole("button",{name:"Open synchronization",exact:true}).boundingBox()).height>=44);
 await syncCard.getByRole("button",{name:"Open synchronization",exact:true}).click();
 const syncDialog=page.getByRole("dialog",{name:"Synchronization journal",exact:true});
 await syncDialog.getByRole("button",{name:"Prepare synchronization",exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.modals.importExport),false);
 await syncDialog.getByRole("button",{name:"Exit",exact:true}).click();
 await syncDialog.waitFor({state:"hidden"});
 const updateCard=page.locator("[data-app-updates]");
 await updateCard.getByText("App version & updates",{exact:true}).click();
 await updateCard.getByRole("button",{name:"Check for app update",exact:true}).waitFor({state:"visible"});
 assert.ok((await updateCard.getByRole("button",{name:"Reload saved app",exact:true}).boundingBox()).height>=44);
 assert.equal(await app(page,a=>a.appShellBuild()),currentShell,"Loaded document identifies the actual built shell");
 const beforeUpdateCheck=await app(page,async a=>JSON.stringify(await a.loadGarageState()));
 const updateGuard=await app(page,async a=>{const old=a.saveState;a.saveState="saving";try{return await a.reloadAppSafely();}finally{a.saveState=old;}});
 assert.equal(updateGuard,false,"An active save blocks explicit reload");
 assert.equal(await app(page,async a=>JSON.stringify(await a.loadGarageState())),beforeUpdateCheck);
 await updateCard.getByText("App version & updates",{exact:true}).click();
 const docStorage=page.locator("[data-document-storage]");
 await docStorage.getByText("Document storage optimization",{exact:true}).click();
 const reviewStorage=docStorage.getByRole("button",{name:"Review document storage",exact:true});
 await reviewStorage.waitFor({state:"visible"});
 assert.ok((await reviewStorage.boundingBox()).height>=44);
 const readLiveRow=()=>app(page,async a=>{
  const {createLiveDocumentAdapter}=await import("/garage-live-document-adapter.mjs");
  return createLiveDocumentAdapter(a.garageDB).readRaw();
 });
 const liveBeforeReview=await readLiveRow();
 await reviewStorage.click();
 await docStorage.locator("[data-document-storage-report]").waitFor({state:"visible"});
 assert.deepEqual(await readLiveRow(),liveBeforeReview,"Storage review must not rewrite the current database row");
 assert.ok(await app(page,a=>a.liveDocumentStorageReport.verified&&a.liveDocumentStorageReport.liveStateChanged===false));
 await docStorage.getByText("Document storage optimization",{exact:true}).click();
 const storage=page.locator("[data-factory-storage]");
 await storage.getByText("Offline factory storage",{exact:true}).click();
 await storage.getByText(/1 \/ 128 references/).waitFor({state:"visible"});
 const inspectStorage=()=>page.evaluate(async()=>{const {createFactoryCandidateStore}=await import("/factory-candidate-store.mjs");return createFactoryCandidateStore().inventory();});
 const originalStorage=await inspectStorage();
 assert.equal(originalStorage.count,1);assert.equal(originalStorage.entries[0].status,"healthy");
 // Seed two distinct obsolete keys without modifying the pinned source.
 await page.evaluate(async()=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open("motornote_factory_candidates_v1",1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  try{await new Promise((resolve,reject)=>{
   const tx=db.transaction("sources","readwrite"),store=tx.objectStore("sources"),req=store.getAll();
   tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error("Cleanup fixture aborted"));tx.onerror=()=>reject(tx.error);
   req.onsuccess=()=>{const row=req.result[0];if(!row){tx.abort();return;}store.put({...row,corpusRevision:"cleanup-fixture-old"});store.put({...row,corpusRevision:"cleanup-fixture-old",vehicleId:"subaru-crosstrek",sourceId:"subaru-crosstrek:page:1270"});};
  });}finally{db.close();}
 });
 await storage.getByRole("button",{name:"Refresh storage inventory",exact:true}).click();
 await storage.getByText(/3 \/ 128 references/).waitFor({state:"visible"});
 const seeded=await inspectStorage();assert.equal(seeded.entries.filter(e=>e.status==="obsolete").length,2);
 cancelFactoryCleanup=true;
 try{
  await storage.getByRole("button",{name:"Remove all saved copies",exact:true}).click();
  assert.deepEqual(await inspectStorage(),seeded);
 }finally{cancelFactoryCleanup=false;}
 const subaruRow=storage.locator("div.border-t").filter({has:page.getByText(/Subaru Crosstrek ·/)}); 
 await subaruRow.getByRole("button",{name:"Remove saved copy",exact:true}).click();
 await storage.getByText(/2 \/ 128 references/).waitFor({state:"visible"});
 assert.equal((await inspectStorage()).entries.some(e=>e.vehicleId==="subaru-crosstrek"),false);
 await storage.getByRole("button",{name:"Remove outdated copies",exact:true}).click();
 await storage.getByText(/1 \/ 128 references/).waitFor({state:"visible"});
 assert.deepEqual(await inspectStorage(),originalStorage);
 await storage.getByRole("button",{name:"Remove all saved copies",exact:true}).click();
 await storage.getByText("No saved factory references on this device.",{exact:true}).waitFor({state:"visible"});
 const emptyStorage=await inspectStorage();assert.equal(emptyStorage.count,0);assert.equal(emptyStorage.bytes,0);assert.equal(emptyStorage.remainingCount,128);assert.equal(emptyStorage.remainingBytes,16*1024*1024);
 // Restore only the verified fixture needed by the later cold-start test.
 await page.evaluate(async()=>{const {createFactoryCandidateStore}=await import("/factory-candidate-store.mjs"),{createFactoryCorpusAdapter}=await import("/factory-corpus-adapter.mjs");await createFactoryCandidateStore().download(createFactoryCorpusAdapter(),"scion-xb","scion-xb:page:1270");});
 assert.deepEqual(await inspectStorage(),originalStorage);
 assert.deepEqual(await factoryOwnerState(),ownerBefore,"Device-wide cleanup must not mutate owner state");
 await app(page,(a,id)=>{a.currentTab="projects";a.openProjectDetail(a.projects.find(p=>p.id===id));},ids.p);
 console.log(name,"device-wide cleanup cancellation, exact-key removal, bulk scopes and capacity passed");
 phase="order and receiving";
 await detail.getByRole("button",{name:"Overview",exact:true}).click();
 await detail.locator('[data-project-view="overview"]').waitFor({state:"visible"});
 assert.equal(await detail.getByRole("button",{name:"Open Work →"}).isVisible(),true);
 assert.equal(await detail.locator("[data-project-next-action]").getByRole("button",{name:"Open Work →"}).count(),1);
 assert.equal(await detail.locator('[data-project-view="manual"]').evaluate(el=>Boolean(el.querySelector("[data-project-manual-navigation]").compareDocumentPosition(el.querySelector("[data-factory-intelligence]")) & Node.DOCUMENT_POSITION_FOLLOWING)),true,"Manual navigation precedes technical evidence");
 assert.equal(await detail.getByRole("button",{name:/Open guided preparation/}).isVisible(),false);
 await detail.getByRole("button",{name:"Open Work →"}).click();
 const workView=detail.locator('[data-project-view="work"]');
 await workView.waitFor({state:"visible",timeout:10000});
 await detail.locator('[data-project-view="overview"]').waitFor({state:"hidden",timeout:10000});
 const guidedLaunch=workView.getByRole("button",{name:/Open guided preparation/});
 await guidedLaunch.waitFor({state:"visible",timeout:10000});
 assert.equal(await detail.getByRole("button",{name:"Work",exact:true}).getAttribute("aria-pressed"),"true");
 assert.equal(await detail.locator('[data-project-view]:visible').count(),1);
 await guidedLaunch.click();
 const guidedScreen=page.locator('[x-show="modals.projectGuided"]');
 await guidedScreen.waitFor({state:"visible",timeout:10000});
 await guidedScreen.getByRole("heading",{name:"Confirm repair scope",exact:true}).waitFor({state:"visible",timeout:10000});
 await guidedScreen.getByRole("button",{name:"Exit",exact:true}).click();
 await guidedScreen.waitFor({state:"hidden",timeout:10000});
 await workView.waitFor({state:"visible",timeout:10000});
 console.log(name,"project workspace views preserve guided repair and save controls");
 await detail.getByRole("button",{name:"Close project",exact:true}).click();await detail.waitFor({state:"hidden"});
 await page.locator("nav").getByRole("button",{name:/Inventory/}).click();await tab(page,"inventory");assert.equal(await page.locator("[data-garage-tab]").count(),1);
 const documentText=["Vendor: Fixture supplier","Order Number: TEST-001","Order Date: 2026-11-28","Product: Fixture filter","Part Number: FIX-1","Quantity: 2","Unit Price: $8.00","Subtotal: $16.00","Tax: $0.00","Total: $16.00","Supplier note: capture-unique-ZQ781"].join("\n");
 await app(page,async(a,text)=>{a.modals.captureMenu=true;await a.readIntakeDocument({target:{files:[new File([text],"fixture-order.txt",{type:"text/plain"})],value:""}});if(a.intakeKind!=="purchase")throw Error("Expected purchase classification: "+a.intakeKind);a.reviewCapturedText("purchase");if(a.vendorDraft?.lines[0]?.partNumber!=="FIX-1")throw Error(a.vendorError||"Document extraction failed");},documentText);
 await page.getByRole("region",{name:"Final purchase review"}).waitFor({state:"visible"});
 const compactTitle=page.locator('[x-text="receiptLineSummary(line).title"]').filter({hasText:"Fixture filter"});
 await compactTitle.waitFor({state:"visible"});
 assert.equal(await compactTitle.count(),1,"Exactly one compact imported-item title");
 const compactRow=compactTitle.locator("../..");
 assert.equal(await compactRow.locator('[x-text="receiptLineSummary(line).subtitle"]').innerText(),"Unassigned · Qty 2");
 assert.equal(await compactRow.getByText("$16.00",{exact:true}).isVisible(),true,"Compact row displays extended price");
 const itemEditor=page.locator('details:has(> summary:text-is("Edit item details"))');
 assert.equal(await itemEditor.count(),1);
 assert.equal(await itemEditor.evaluate(el=>el.open),false,"Imported item details must start collapsed");
 const itemSummary=itemEditor.locator(":scope > summary");
 assert.equal(await itemSummary.count(),1,"Exactly one direct item editor summary");
 await itemSummary.click();
 assert.equal(await itemEditor.evaluate(el=>el.open),true,"Item editor opens on tap");
 await itemEditor.locator('select[x-model="line.vehicleCompatibility"] + .mn-picker-trigger').waitFor({state:"visible"});
 await chooseModal(page.locator('select[x-model="line.vehicleCompatibility"]'),"2006 Scion xB");
 await chooseModal(page.locator('select[x-model="line.demandKey"]'),"project:"+ids.p+":"+ids.r);
 const actualReceiptReview=await app(page,a=>({errors:a.vendorReview.errors,sourceQuote:!!a.vendorDraft?.sourcingQuote,confirmed:a.vendorDraft?.actualOrderConfirmed??null,vendorBusy:a.vendorBusy,captureBusy:a.captureBusy}));assert.deepEqual(actualReceiptReview,{errors:[],sourceQuote:false,confirmed:null,vendorBusy:false,captureBusy:false},"Existing real receipt entry remains independently valid");
 await page.getByRole("button",{name:"Record order (no stock added)"}).click();
 await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).vendorOrders.length===1,selector);await saved(page);await balance(page,0,0);
 const verifyDocument=()=>app(page,a=>{const order=a.vendorOrders.find(o=>o.orderNumber==="TEST-001"),hits=a.searchGarageRecords("capture-unique-ZQ781");return {total:order?.receiptTotals?.total,text:order?.receiptSearchText,source:order?.receiptSource?.name,hit:hits.find(h=>h.type==="Vendor Receipt")?.target.orderId,orderId:order?.id};});
 const evidence=await verifyDocument();assert.equal(evidence.total,16);assert.equal(evidence.source,"fixture-order.txt");assert.equal(evidence.text,documentText);assert.equal(evidence.hit,evidence.orderId);
 await page.reload();await saved(page);assert.deepEqual(await verifyDocument(),evidence,"Document evidence and search survive reload");
 await app(page,a=>{a.currentTab="attachments";a.attachmentSearch="capture-unique-ZQ781";a.attachmentCategoryFilter="all";});
 await tab(page,"attachments");const purchaseReceipts=page.getByRole("region",{name:"Purchase receipts"});
 await purchaseReceipts.getByText("fixture-order.txt",{exact:true}).waitFor({state:"visible"});
 await purchaseReceipts.getByRole("button",{name:"View purchase order",exact:true}).click();await tab(page,"inventory");
 await app(page,async(a,text)=>{a.openVendorDraft();await a.attachVendorReceipt({target:{files:[new File([text],"fixture-order.txt",{type:"text/plain"})],value:""}});},documentText);
 await page.getByRole("button",{name:"Open existing order · TEST-001",exact:true}).waitFor({state:"visible"});
 await app(page,a=>{a.vendorDraft=null;a.vendorError="";a.vendorDuplicateId=null;});
 // A disposable unreceived purchase must be removable without touching inventory.
 const removal=await app(page,async a=>{const stock=JSON.stringify(a.inventory);a.openVendorDraft();Object.assign(a.vendorDraft,{vendor:"Fixture vendor",orderNumber:"REMOVAL-TEST",receiptText:"Disposable receipt evidence"});Object.assign(a.vendorDraft.lines[0],{description:"Fixture spare",partNumber:"SPARE-1",quantity:1,unitCost:2,vehicleCompatibility:"Universal"});await a.saveVendorDraft();const order=a.vendorOrders.find(o=>o.orderNumber==="REMOVAL-TEST");if(!order)throw Error(a.vendorError||"Removal fixture save failed");const id=order.id;await a.removeVendorOrder(id);return {removed:!a.vendorOrders.some(o=>o.id===id),stockUnchanged:stock===JSON.stringify(a.inventory),duplicate:!!window.MotorNotePurchasing.findDuplicateOrder(order,a.vendorOrders),error:a.vendorError};});
 assert.deepEqual(removal,{removed:true,stockUnchanged:true,duplicate:false,error:""});
 await saved(page);await page.reload();await saved(page);assert.equal(await app(page,a=>a.vendorOrders.some(o=>o.orderNumber==="REMOVAL-TEST")),false);

 await app(page,a=>{a.currentTab="inventory";a.inventoryView="orders";});await tab(page,"inventory");
 console.log(name,"document intake, extraction, review, search and persistence passed");
 await page.locator("summary").filter({hasText:"Fixture supplier · TEST-001"}).click();
 for(const status of ["Partially received","Received"]){
 await page.getByRole("button",{name:"Receive items",exact:true}).click();await page.locator('[x-model="vendorReceiveAmounts[line.id]"]').fill("1");await page.getByRole("button",{name:"Confirm received & update stock"}).click();
 await page.waitForFunction(({sel,status})=>window.Alpine.$data(document.querySelector(sel)).vendorOrders[0].status===status,{sel:selector,status});await saved(page);await balance(page,status==="Received"?2:1,0);
 }
 console.log(name,"order and partial receiving passed");

 const beforeReview=await app(page,a=>JSON.stringify({orders:a.vendorOrders,inventory:a.inventory,ledger:a.inventoryLedger}));
 await page.getByRole("button",{name:"Reprocess receipt (review only)",exact:true}).click();
 const receiptPreview=page.getByRole("region",{name:"Existing receipt preview"});
 await receiptPreview.locator("[data-reprocessed-title]").filter({hasText:"Fixture filter"}).waitFor({state:"visible"});
 assert.equal(await receiptPreview.getByText("$16.00",{exact:true}).isVisible(),true);
 assert.equal(await app(page,a=>JSON.stringify({orders:a.vendorOrders,inventory:a.inventory,ledger:a.inventoryLedger})),beforeReview,"Reprocessing a received order must preserve all purchase and stock records");
 await receiptPreview.getByRole("button",{name:"Apply improved descriptions",exact:true}).click();
 await receiptPreview.getByRole("button",{name:"Descriptions applied",exact:true}).waitFor({state:"visible"});
 const applied=await app(page,a=>({title:a.vendorOrders[0].lines[0].displayDescription,stock:a.inventory.find(p=>p.partNumber==="FIX-1")?.displayDescription,quantity:a.inventory.find(p=>p.partNumber==="FIX-1")?.quantity,received:a.vendorOrders[0].lines[0].receivedQuantity,ledger:JSON.stringify(a.inventoryLedger)}));
 assert.equal(applied.title,"Fixture filter");assert.equal(applied.stock,"Fixture filter");assert.equal(applied.quantity,2);assert.equal(applied.received,2);assert.equal(applied.ledger,JSON.stringify(JSON.parse(beforeReview).ledger));
 await receiptPreview.getByRole("button",{name:"Close",exact:true}).click();
 await receiptPreview.waitFor({state:"hidden"});
 await page.getByRole("button",{name:"Reprocess receipt (review only)",exact:true}).click();
 await receiptPreview.locator("[data-reprocessed-title]").filter({hasText:"Fixture filter"}).waitFor({state:"visible"});
 await receiptPreview.getByRole("button",{name:"Close",exact:true}).click();
 await receiptPreview.waitFor({state:"hidden"});
 console.log(name,"received order receipt reprocessing preserves purchase and inventory history");
 phase="project requirement stock picker";
 // Browse existing stock and return to the same project without changing its records.
 await app(page,(a,id)=>{a.openProjectDetail(a.projects.find(p=>p.id===id));a.projectDetailView="parts";},ids.p);
 await detail.getByRole("button",{name:/Browse & add inventory parts/}).click();
 const picker=page.getByRole("dialog",{name:"Add project parts",exact:true});
 await picker.waitFor({state:"visible"});await picker.getByRole("searchbox").fill("FIX-1");
 await picker.getByText("Fixture filter",{exact:true}).waitFor({state:"visible"});
 await picker.getByRole("button",{name:"Cancel",exact:true}).click();await picker.waitFor({state:"hidden"});
 await detail.waitFor({state:"visible"});assert.equal(await detail.locator('[data-project-view="parts"]').isVisible(),true);
 await detail.getByRole("button",{name:"Close project",exact:true}).click();
 console.log(name,"project stock picker remains attached to Parts workspace");
 phase="inventory-origin assignment and visible eligibility";
 await app(page,async a=>{
  const project={id:"assign-project-fixture",vehicleId:"scion-xb",title:"Assignment fixture",status:"Planned",partRequirements:[],tasks:[],purchaseOrders:[],costEntries:[],attachments:[]};
  a.projects.push(project);
  a.inventory.push({id:"assign-stock-fixture",description:"Assignment fixture stock",partNumber:"ASSIGN-FIX",quantity:2,reservedQuantity:0,unit:"each",unitCost:2,vehicleCompatibility:"Not verified"});
  if(!await a.saveToStorage("Assignment fixture"))throw Error(a.lastSaveError);
  a.openInventoryProjectAssignment("assign-stock-fixture");
 });
 const assignment=page.getByRole("dialog",{name:"Assign inventory to project"});await assignment.waitFor({state:"visible"});
 await assignment.getByRole("button",{name:/Assignment fixture.*Confirm fitment/}).click();
 await assignment.getByRole("checkbox").check();
 const beforeAssignment=await app(page,a=>JSON.stringify(a.inventory));
 await assignment.getByRole("button",{name:"Assign to selected project"}).click();await assignment.waitFor({state:"hidden"});await saved(page);
 assert.equal(await app(page,a=>JSON.stringify(a.inventory)),beforeAssignment);
 assert.equal(await app(page,a=>a.projects.find(p=>p.id==="assign-project-fixture").partRequirements[0].inventoryId),"assign-stock-fixture");
 await detail.getByRole("button",{name:"Close project",exact:true}).click();
 phase="maintenance-linked project requirement review";
 const stockReviewBefore=await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger}));
 await app(page,async a=>{
  const p={id:"maintenance-review-fixture",vehicleId:"scion-xb",title:"Maintenance-linked brake fixture",status:"Planned",tasks:[],procedures:[],partRequirements:[{id:"review-fixture",description:"Fixture filter",quantity:1,status:"Needs review",unitCost:0}],maintenancePlanId:"maintenance-review-plan",purchaseOrders:[],costEntries:[],attachments:[]};
  a.projects.push(p);a.maintenancePlans.push({id:p.maintenancePlanId,projectId:p.id,vehicleId:p.vehicleId,title:p.title,status:"Planned",parts:[],tasks:[]});
  if(!await a.saveToStorage("Synthetic linked project fixture"))throw Error("Fixture save failed");
  a.openProjectDetail(a.projects.find(x=>x.id===p.id));a.projectDetailView="parts";
 });
 const reviewButton=detail.getByRole("button",{name:"Review / link stock →",exact:true});
 await reviewButton.click();
 await detail.getByRole("textbox",{name:"Requirement description",exact:true}).waitFor({state:"visible"});
 await detail.getByRole("button",{name:"Close",exact:true}).click();
 await detail.getByRole("textbox",{name:"Requirement description",exact:true}).waitFor({state:"hidden"});
 // Start from guided preparation and open the existing requirement directly.
 await app(page,a=>{const p=a.selectedProject;p.repairPlan={vehicleId:"scion-xb",scope:"Fixture",sections:["Fixture"],documents:[{id:"d",title:"Fixture",role:"component",route:"#/v/1/0/1270",sourcePath:"/v/1/0/1270"}],parts:[],tools:[{name:"SST 09703-30011"}],warnings:[],unavailable:[]};p.guidedExecution={completed:{scope:"fixture"}};a.openProjectGuided(p);});
 const preparation=page.locator('[x-show="modals.projectGuided"]');
 await preparation.getByRole("heading",{name:"Prepare parts and equipment",exact:true}).waitFor({state:"visible"});
 await preparation.getByText(/0970330011 · No exact SST number recorded/).waitFor({state:"visible"});
 await preparation.getByRole("button",{name:"Review tool inventory →",exact:true}).click();await tab(page,"inventory");
 assert.equal(await app(page,a=>a.inventoryView),"tools");
 await app(page,a=>a.openProjectGuided(a.selectedProject));
 await preparation.getByRole("heading",{name:"Prepare parts and equipment",exact:true}).waitFor({state:"visible"});
 const prepEvidence=preparation.locator("[data-guided-factory-evidence]");
 await prepEvidence.getByText("Advanced factory evidence review",{exact:true}).click();
 await prepEvidence.getByRole("button",{name:"Fixture · #1270",exact:true}).click();
 await prepEvidence.getByText("Synthetic material evidence",{exact:true}).waitFor({state:"visible"});
 await prepEvidence.getByRole("button",{name:/Fixture filter.*Review existing requirement/}).click();
 await detail.getByRole("textbox",{name:"Requirement description",exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.projectReviewDraft.id),"review-fixture");
 await detail.getByRole("checkbox",{name:"Browse all compatible stock"}).check();
 await detail.getByRole("button",{name:/Fixture filter.*Confirm & link/}).click();
 await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).selectedProject.partRequirements[0].status==="In inventory",selector);await saved(page);
 const linkedReview=await app(page,a=>{const p=a.selectedProject,plan=a.maintenancePlans.find(x=>x.id===p.maintenancePlanId);return {count:p.partRequirements.length,inventoryId:p.partRequirements[0].inventoryId,expectedId:a.inventory.find(x=>x.partNumber==="FIX-1").id,planParts:plan.parts,planProject:plan.projectId};});
 assert.equal(linkedReview.count,1);assert.equal(linkedReview.inventoryId,linkedReview.expectedId);assert.deepEqual(linkedReview.planParts,[]);assert.equal(linkedReview.planProject,"maintenance-review-fixture");
 await detail.getByRole("textbox",{name:"Requirement description",exact:true}).waitFor({state:"hidden"});
 assert.equal(await app(page,a=>a.projectReviewDraft.id),null);
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger})),stockReviewBefore);
 await detail.getByRole("button",{name:"Close project",exact:true}).click();
 await app(page,async a=>{a.projects=a.projects.filter(p=>p.id!=="maintenance-review-fixture");a.maintenancePlans=a.maintenancePlans.filter(p=>p.id!=="maintenance-review-plan");if(!await a.saveToStorage("Remove synthetic fixture"))throw Error("Fixture cleanup failed");});await saved(page);
 console.log(name,"maintenance-linked project requirement can review and link stock without changing reservations");



 phase="historical printable repair";
 const historicalBefore=await app(page,a=>JSON.stringify({logs:a.logs,inventory:a.inventory,ledger:a.inventoryLedger,projects:a.projects,plans:a.maintenancePlans}));
 await app(page,(a,plan)=>{const v=a.vehicles.find(x=>x.id==="scion-xb");a.projects=[...a.projects,{id:"historical-print-fixture",vehicleId:v.id,title:"Completed synthetic repair",status:"Completed",completion:100,completedAt:"2026-12-18",repairPlan:plan,partRequirements:[{description:"Synthetic used part",consumedQuantity:1,unit:"each"}],tasks:[],attachments:[]}];a.openRepairDetail({id:"historical-print-log",projectId:"historical-print-fixture",vehicleId:v.id,vehicle:v.name,serviceType:"Synthetic recorded repair",date:"2026-12-18",mileage:141265,notes:"Synthetic historical note",attachments:[],history:[],cost:0});},plan);
 {
 const historyPopup=page.context().waitForEvent("page");await page.locator("[data-historical-repair-print]:visible").click();const historyPage=await historyPopup;
 try{await historyPage.getByText(/Recorded service history/).waitFor({state:"visible"});const content=await historyPage.locator("body").innerText();assert.match(content,/2026-12-18/);assert.match(content,/141265 mi/);assert.match(content,/Synthetic historical note/);assert.match(content,/Actual use: 1 each/);}finally{await historyPage.close();}
 }
 await app(page,a=>{a.closeRepairWorkspace();a.projects=a.projects.filter(p=>p.id!=="historical-print-fixture");});
 assert.equal(await app(page,a=>JSON.stringify({logs:a.logs,inventory:a.inventory,ledger:a.inventoryLedger,projects:a.projects,plans:a.maintenancePlans})),historicalBefore);
 console.log(name,"historical repair print preserves service, project, mileage and inventory records");
 phase="guided execution";
 await app(page,async(a,ids)=>{const p=a.projects.find(x=>x.id===ids.p),stock=a.inventory.find(x=>x.partNumber==="FIX-1");p.repairPlan.documents[0].route="#/v/1/0/1270";p.repairPlan.documents[0].sourcePath="/v/1/0/1270";p.repairPlan.documents[0].steps=[{number:1,title:"Synthetic durable step one"},{number:2,title:"Synthetic durable step two"},{number:3,title:"Synthetic durable step three"}];p.repairPlan.documents.push({...p.repairPlan.documents[0],id:"durable-next-doc",title:"Synthetic next work reference: Installation",sourceLabel:"Factory manual #1271",route:"#/v/1/0/1271",sourcePath:"/v/1/0/1271",pageIllustrations:["images/synthetic-substep.gif","images/synthetic-page-context.gif"],steps:[{number:1,title:"Synthetic cross-reference operation"}],structuredSteps:[{number:1,title:"Synthetic cross-reference operation",source:{documentId:"durable-next-doc",route:"#/v/1/0/1271"},references:[{page:999003,label:"Adjustment fixture",route:"#/v/1/0/999003"}],substeps:[{label:"1a",detail:"Install fixture.\nFig 1: Synthetic substep diagram\nSynthetic credit",images:["images/synthetic-substep.gif"],resources:{tools:[{id:"fixture-tool",name:"Synthetic torque wrench",source:{documentId:"durable-next-doc",route:"#/v/1/0/1271"},evidence:"Synthetic torque wrench in this instruction."}]},torqueAssociations:[{association:{component:"Synthetic fixture",fastener:"Synthetic fastener"},values:[{value:17,unit:"N·m"}],review:"candidate"}]},{label:"1b",detail:"If equipped, attach optional fixture."}]}]});if(!await a.linkProjectReceipt(p,ids.r,stock.id))throw Error("link failed");a.openProjectDetail(p);a.openProjectGuided(p);},ids);await balance(page,2,0);
 const guided=page.locator('[x-show="modals.projectGuided"]');
 const complete=label=>guided.getByRole("button",{name:label,exact:true}).click();
 const assertPrep=async()=>{assert.equal(await guided.getByText("Record applied torque (if applicable)",{exact:true}).count(),0);assert.equal(await guided.locator('[x-model="guidedDraft.installId"]').count(),0);assert.equal(await guided.getByText("Work timer & recorded costs",{exact:true}).count(),0);};
 await guided.getByRole("heading",{name:"Confirm repair scope",exact:true}).waitFor();
 await assertPrep();const timer=guided.locator("[data-guided-timer]");await timer.getByRole("button",{name:"Start timer",exact:true}).click();await saved(page);await timer.getByRole("button",{name:"Pause timer",exact:true}).waitFor();
 await complete("Confirm scope →");await page.getByText("Unified preparation checklist",{exact:true}).waitFor();assert.equal(await timer.getByRole("button",{name:"Pause timer",exact:true}).isVisible(),true);
 await assertPrep();assert.equal(await guided.getByRole("button",{name:"Ready to begin work →"}).isEnabled(),false);
 {
 const before=await app(page,a=>JSON.stringify({execution:a.selectedProject.guidedExecution,inventory:a.inventory,ledger:a.inventoryLedger,requirements:a.selectedProject.partRequirements}));
 const hybrid=guided.locator("[data-hybrid-guide]");
 await hybrid.locator("summary").click();await hybrid.locator("[data-guide-edit]").click();
 await hybrid.locator("[data-guide-title]").fill("Synthetic reviewed guide");
 await hybrid.locator("[data-guide-url]").fill("https://example.org/synthetic-guide");
 await hybrid.locator("[data-guide-outline]").fill("A summarized synthetic tip");
 await hybrid.locator("[data-guide-prepare]").click();
 await hybrid.getByText("A summarized synthetic tip",{exact:false}).last().waitFor({state:"visible"});
 await hybrid.locator("select").first().selectOption({index:1},{force:true});
 await hybrid.locator("select").nth(1).selectOption("match",{force:true});
 await hybrid.locator("textarea").nth(1).fill("Synthetic factory source context reviewed.");
 await hybrid.locator('input[type="checkbox"]').check();
 await hybrid.locator("[data-guide-save]").click();await saved(page);
 await hybrid.getByText("Review-only guide saved.",{exact:false}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.selectedProject.repairPlan.reviewedGuide.rows[0].status),"match");
 assert.equal(await app(page,a=>window.MotorNoteRepairPlanner.guideMatchesPlan(a.selectedProject.repairPlan.reviewedGuide,a.selectedProject.repairPlan)),true);
 assert.equal(await app(page,a=>JSON.stringify({execution:a.selectedProject.guidedExecution,inventory:a.inventory,ledger:a.inventoryLedger,requirements:a.selectedProject.partRequirements})),before);
 await hybrid.locator("summary").click();
 console.log(name,"reviewed supplemental guide stays local and does not change execution or stock");
 }

 {
 const beforePacketPrint=await app(page,a=>JSON.stringify({execution:a.selectedProject.guidedExecution,requirements:a.selectedProject.partRequirements,readiness:a.selectedProject.readinessChecks}));
 const printPagePromise=page.context().waitForEvent("page");
 await guided.getByRole("button",{name:"Open print review",exact:true}).click();
 const printPage=await printPagePromise;
 try{
  await printPage.getByText(/REVIEW DRAFT — not an approved executable repair guide/).waitFor({state:"visible"});
  await printPage.locator('img[src^="data:image/gif;base64,"]').first().waitFor({state:"visible"});
  assert.equal(await printPage.locator('img[src^="http"]').count(),0);
  assert.match(await printPage.locator("body").innerText(),/Synthetic cross-reference operation/);
  assert.match(await printPage.locator("body").innerText(),/Synthetic reviewed guide/);
  assert.match(await printPage.locator("body").innerText(),/Inventory and access review/);
  if(name==="chromium"){
   // Take the ordered headings from the actual packet rendered by the Print review action.
   const expectedSteps=await printPage.locator("article h4").allTextContents();
   assert.ok(expectedSteps.length>=4,"PDF fixture must cover multiple work steps");
   await verifyRepairDraftPdf(printPage,expectedSteps.map(s=>s.replace(/^☐\s*/,"")));
  }
 }finally{await printPage.close();}
 const downloadPromise=page.waitForEvent("download");
 await guided.getByRole("button",{name:"Download offline review (HTML)",exact:true}).click();
 const reviewDownload=await downloadPromise;
 assert.equal(reviewDownload.suggestedFilename(),"MotorNote-repair-review.html");
 await verifyOfflineRepairReview({browser,html:await readFile(await reviewDownload.path(),"utf8"),operation:/Synthetic cross-reference operation/});
 assert.equal(await app(page,a=>JSON.stringify({execution:a.selectedProject.guidedExecution,requirements:a.selectedProject.partRequirements,readiness:a.selectedProject.readinessChecks})),beforePacketPrint);
 console.log(name,"print review opens with embedded original fixture and preserves project state");
 }
 const prepReserve=guided.locator("[data-guided-prep-reserve]:visible");
 const linkedPrepCard=guided.locator("[data-guided-prep-part]").filter({hasText:"FIX-1"});
 await linkedPrepCard.locator("[data-guided-prep-blocker]").waitFor({state:"visible"});
 assert.match(await linkedPrepCard.locator("[data-guided-prep-blocker]").innerText(),/reserve stock/);
 await prepReserve.waitFor({state:"visible"});await prepReserve.click();await saved(page);await balance(page,2,2);
 await guided.getByText("✓ Inventory reserved for this repair",{exact:true}).waitFor({state:"visible"});
 await linkedPrepCard.locator("[data-guided-prep-blocker]").waitFor({state:"hidden"});
 const missingFixture="prep-missing-fixture";
 await app(page,(a,id)=>a.selectedProject.partRequirements.push({id,description:"Synthetic missing preparation part",partNumber:"PREP-MISSING-TEST",quantity:1,unit:"each",status:"Required",relationship:"required"}),missingFixture);
 const missingCard=guided.locator("[data-guided-prep-part]").filter({hasText:"PREP-MISSING-TEST"});
 await missingCard.locator("[data-guided-prep-blocker]").waitFor({state:"visible"});
 assert.match(await missingCard.locator("[data-guided-prep-blocker]").innerText(),/Add or match inventory/);
 assert.equal(await app(page,a=>a.projectReadiness(a.selectedProject).items.find(i=>i.requirementId==="prep-missing-fixture").blocked),true);
 await missingCard.locator("[data-guided-prep-add]").click();
 const addModal=page.locator('[x-show="modals.newPart"]');await addModal.waitFor({state:"visible"});
 assert.equal(await addModal.locator('[x-model="newPartForm.partNumber"]').inputValue(),"PREP-MISSING-TEST");
 assert.equal(await addModal.locator('[x-model="newPartForm.description"]').inputValue(),"Synthetic missing preparation part");
 assert.equal(await addModal.locator('[x-model\\.number="newPartForm.quantity"]').inputValue(),"");
 await addModal.getByRole("button",{name:"Close",exact:true}).click();
 await addModal.waitFor({state:"hidden"});
 await missingCard.getByRole("button",{name:"Match existing inventory / review requirement →",exact:true}).click();
 const prepParts=page.getByRole("dialog",{name:"Project detail",exact:true});
 await prepParts.locator("[data-guided-parts-return]").click();
 await guided.getByText("Unified preparation checklist",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.inventory.some(p=>p.partNumber==="PREP-MISSING-TEST")),false);
 await missingCard.locator("[data-guided-prep-add]").click();
 await addModal.locator('[x-model\\.number="newPartForm.quantity"]').fill("2");
 await addModal.locator('[x-model\\.number="newPartForm.unitCost"]').fill("5");
 await chooseModal(addModal.locator('select[x-model="newPartForm.vehicleCompatibility"]'),"2006 Scion xB");
 const beforeCapture=await app(page,a=>JSON.stringify({inventory:a.inventory,requirements:a.selectedProject.partRequirements,orders:a.vendorOrders,ledger:a.inventoryLedger}));
 await app(page,a=>{const save=a.saveToStorage;a.saveToStorage=async function(){a.saveToStorage=save;return false;};});
 await addModal.getByRole("button",{name:"Save & link to requirement",exact:true}).click();
 await addModal.getByText("Could not save inventory and requirement.",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,requirements:a.selectedProject.partRequirements,orders:a.vendorOrders,ledger:a.inventoryLedger})),beforeCapture);
 await addModal.getByRole("button",{name:"Save & link to requirement",exact:true}).click();await saved(page);
 await addModal.waitFor({state:"hidden"});
 const added=await app(page,async(a,id)=>{const state=await a.loadGarageState(),req=state.projects.find(p=>p.id===a.selectedProject.id).partRequirements.find(r=>r.id===id),stock=state.inventory.filter(p=>p.partNumber==="PREP-MISSING-TEST");return {req,stock,orders:JSON.stringify(state.vendorOrders),audit:window.MotorNoteInventoryEngine.audit(state.inventoryLedger,state.inventory)};},missingFixture);
 assert.equal(added.stock.length,1);assert.equal(added.req.inventoryId,added.stock[0].id);assert.equal(added.req.quantity,1);assert.equal(added.stock[0].quantity,2);assert.equal(added.stock[0].reservedQuantity,0);assert.equal(added.orders,JSON.stringify(JSON.parse(beforeCapture).orders));assert.deepEqual(added.audit,[]);
 await missingCard.locator("[data-guided-prep-reserve]").waitFor({state:"visible"});
 assert.match(await missingCard.locator("[data-guided-prep-blocker]").innerText(),/reserve stock/);
 assert.equal(await app(page,a=>a.projectReadiness(a.selectedProject).items.find(i=>i.requirementId==="prep-missing-fixture").blocked),true);
 await app(page,async(a,id)=>{a.selectedProject.partRequirements=a.selectedProject.partRequirements.filter(r=>r.id!==id);a.inventory=a.inventory.filter(p=>p.partNumber!=="PREP-MISSING-TEST");if(!await a.saveToStorage("Remove synthetic preparation fixture"))throw Error("Fixture cleanup failed");},missingFixture);
 await saved(page);
 console.log(name,"missing inventory capture links atomically, retries safely, preserves required quantity and creates no purchase");
 console.log(name,"preparation reserves stock without deduction, opens missing stock form and returns to preparation");
 const readiness=page.locator('[x-show="modals.projectGuided"]').locator('input[type="checkbox"][\\@change*="setProjectReadiness"]');
 for(let i=0;i<await readiness.count();i++){await readiness.nth(i).check();await saved(page);}
 await complete("Ready to begin work →");await page.getByRole("heading",{name:"Perform verified factory procedure",exact:true}).waitFor();
 const durableCurrent=guided.locator('[data-guided-step][data-step-position="current"]:visible');
 const durableNext=guided.locator('[data-guided-step][data-step-position="next"]:visible'),durableActions=guided.locator('[data-guided-focus-actions]:visible');
 await durableCurrent.getByText("1. Synthetic durable step one",{exact:true}).waitFor({state:"visible"});
 const beforeStep=await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution)),stepDialogCount=dialogs.length;
 await app(page,a=>{const save=a.saveToStorage;window.mnTestReleaseStep=null;a.saveToStorage=async function(){return await new Promise(resolve=>{window.mnTestReleaseStep=()=>{a.saveToStorage=save;resolve(false);};});};});
 await durableActions.getByRole("button",{name:"Done & next →",exact:true}).click();
 await durableActions.getByRole("button",{name:"Saving…",exact:true}).waitFor({state:"visible"});
 assert.equal(await durableActions.getByRole("button",{name:"Saving…",exact:true}).isDisabled(),true);
 assert.match(await durableCurrent.innerText(),/Synthetic durable step one/);
 assert.match(await durableNext.innerText(),/Synthetic durable step two/);
 await page.evaluate(()=>window.mnTestReleaseStep());
 await durableActions.getByRole("button",{name:"Done & next →",exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution)),beforeStep);
 assert.equal(await app(page,a=>a.guidedStepPending),null);
 await durableActions.getByRole("button",{name:"Done & next →",exact:true}).click();await saved(page);
 await durableCurrent.getByText("2. Synthetic durable step two",{exact:true}).waitFor({state:"visible"});
 await durableNext.getByText("3. Synthetic durable step three",{exact:true}).waitFor({state:"visible"});
 const storedStep=await app(page,async(a,id)=>Object.values((await a.loadGarageState()).projects.find(p=>p.id===id).guidedExecution.factoryStepChecks||{}),ids.p);
 assert.equal(storedStep.length,1);assert.equal(storedStep[0].title,"Synthetic durable step one");assert.ok(storedStep[0].recordedAt);
 assert.equal(dialogs.length,stepDialogCount,"One-tap Done must not open another confirmation dialog");
 const recordedBeforeReview=await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution));
 await guided.getByRole("button",{name:"Review previous recorded step",exact:true}).click();
 const overview=page.getByRole("dialog",{name:"Repair step overview",exact:true});
 await overview.getByRole("heading",{name:"Synthetic durable step one",exact:true}).waitFor();
 await overview.getByRole("button",{name:"← All steps",exact:true}).click();
 await overview.getByRole("button",{name:/Synthetic durable step two/}).waitFor();
 assert.equal(await overview.getByRole("button",{name:/Synthetic cross-reference operation/}).count(),1);
 await overview.getByRole("button",{name:/Synthetic durable step three/}).click();
 await overview.getByRole("heading",{name:"Synthetic durable step three",exact:true}).waitFor();
 await assertStepHelpIcon(overview.locator("[data-overview-step-help]"));await overview.locator("[data-overview-step-help]").click();
 const overviewHelp=page.getByRole("dialog",{name:"Contextual step help"});await overviewHelp.waitFor({state:"visible"});
 assert.match(await overviewHelp.getByLabel("Public search terms").inputValue(),/Synthetic durable step three/);
 for(const label of ["Search web","Search images","Search YouTube"]){const link=overviewHelp.getByRole("link",{name:new RegExp(label)});assert.equal(await link.count(),1);assert.equal(await link.getAttribute("referrerpolicy"),"no-referrer");}
 await overviewHelp.getByRole("button",{name:"Close",exact:true}).click();
 await overview.getByRole("heading",{name:"Synthetic durable step three",exact:true}).waitFor();
 await overview.getByRole("button",{name:"Audit full repair guide",exact:true}).click();
 const overviewAudit=page.getByRole("dialog",{name:"Review full repair guide"});await overviewAudit.waitFor({state:"visible"});
 await overviewAudit.getByRole("button",{name:"Exit review",exact:true}).click();
 await overview.getByRole("heading",{name:"Synthetic durable step three",exact:true}).waitFor();

 await overview.getByRole("button",{name:"Close ✕",exact:true}).click();
 await durableCurrent.getByText("2. Synthetic durable step two",{exact:true}).waitFor();
 assert.equal(await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution)),recordedBeforeReview);
 console.log(name,"previous step review and full sequence overview preserve live progress");
 console.log(name,"guided Done waits for save, rolls back failure and persists before promotion");
 await durableActions.getByRole("button",{name:"Done & next →",exact:true}).click();await saved(page);
 await durableCurrent.getByText("3. Synthetic durable step three",{exact:true}).waitFor();
 assert.deepEqual(await app(page,a=>{const p=a.selectedProject;return a.guidedDocumentSequence(p,a.guidedActivePhase(p)).map(r=>r.doc.id);}),["doc-1","durable-next-doc"],"Both fixtures must be primary work references, not supporting evidence");
 await durableNext.getByText("Synthetic cross-reference operation",{exact:true}).waitFor();
 assert.equal(await durableNext.getAttribute("data-cross-reference-preview"),"");
 await durableActions.getByRole("button",{name:"Done & next →",exact:true}).click();await saved(page);
 await durableCurrent.getByText("1. Synthetic cross-reference operation",{exact:true}).waitFor();
 assert.equal(await guided.locator("[data-guided-step]:visible").count(),2);assert.match(await durableNext.innerText(),/Next stage/i);
 assert.equal(await guided.locator("main").evaluate(el=>el.scrollTop),0);
 const pageGallery=durableCurrent.locator("[data-guided-page-gallery]");
 await pageGallery.waitFor({state:"visible"});
 assert.equal(await pageGallery.evaluate(el=>el.open),true,"Factory page illustrations should be expanded by default");
 assert.equal((await pageGallery.locator("summary").innerText()).trim(),"Original page illustrations · reference only");assert.equal(await pageGallery.locator("img").count(),1,"Unassigned page context retained but exact substep image is not duplicated");assert.match(await pageGallery.locator("img").getAttribute("src"),/synthetic-page-context\.gif$/);
 await page.waitForFunction(()=>{const img=document.querySelector('[data-guided-page-gallery] img');return !!img&&img.complete&&img.naturalWidth>0;});
 // Exact substep illustration uses the protected source modal without advancing work.
 const beforeFigure=await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution));
 const figureButton=durableCurrent.locator("[data-guided-substep-illustration]");
 await figureButton.waitFor({state:"visible"});assert.equal((await figureButton.innerText()).trim(),"Fig 1: Synthetic substep diagram · Tap to enlarge ↗");
 const inlineFigure=durableCurrent.locator('[data-guided-substep-position="current"] [data-guided-inline-image]');
 await inlineFigure.waitFor({state:"visible"});
 await page.waitForFunction(()=>{const img=document.querySelector('[data-guided-current-document]:not([style*="display: none"]) [data-guided-substep-position="current"] [data-guided-inline-image]');return !!img&&img.complete&&img.naturalWidth>0;});
 assert.match(await inlineFigure.getAttribute("src"),/\/images\/synthetic-substep\.gif$/);
 const substepCard=durableCurrent.locator('[data-guided-substep-position="current"]');
 const substepTorque=substepCard.locator("[data-guided-substep-torque]");
 await substepTorque.getByText("17 N·m",{exact:true}).waitFor({state:"visible"});
 await substepCard.locator("[data-guided-operation-tools]").getByText("Synthetic torque wrench",{exact:true}).waitFor({state:"visible"});
 const fixedBefore=await durableActions.boundingBox();await guided.locator("main").evaluate(el=>el.scrollTop=el.scrollHeight);const fixedAfter=await durableActions.boundingBox();assert.ok(fixedBefore&&fixedAfter&&Math.abs(fixedBefore.y-fixedAfter.y)<=1,"Fixed actions remain reachable while scrolling");await guided.locator("main").evaluate(el=>el.scrollTop=0);
 await substepTorque.getByText("Synthetic fixture · Synthetic fastener",{exact:true}).waitFor({state:"visible"});
 assert.equal(await substepCard.evaluate(el=>{const img=el.querySelector("[data-guided-inline-image]"),instruction=[...el.querySelectorAll("span")].find(n=>n.textContent==="Install fixture."),torque=el.querySelector("[data-guided-substep-torque]"),done=document.querySelector("[data-guided-focus-done]");return !!(img&&instruction&&torque&&done&&(img.compareDocumentPosition(torque)&Node.DOCUMENT_POSITION_FOLLOWING)&&(torque.compareDocumentPosition(instruction)&Node.DOCUMENT_POSITION_FOLLOWING)&&(instruction.compareDocumentPosition(done)&Node.DOCUMENT_POSITION_FOLLOWING));}),true,"Illustration precedes scoped torque card, instructions and confirmation");
 const originalViewport=page.viewportSize();
 try{
  for(const width of [320,375,390,402,430]){
   await page.setViewportSize({width,height:844});
   const bounds=await durableCurrent.evaluate(card=>{
    const measure=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,client:el.clientWidth,scroll:el.scrollWidth};};
    return {viewport:document.documentElement.clientWidth,card:measure(card),headers:[...card.querySelectorAll(".guided-operation-header")].map(h=>({box:measure(h),title:measure(h.querySelector(".guided-operation-title")),help:h.querySelector("[data-workshop-step-help]")?measure(h.querySelector("[data-workshop-step-help]")):null,})),notes:[...card.querySelectorAll("[data-guided-step-note],[data-guided-substep-note]")].filter(el=>el.getClientRects().length).map(measure),substeps:[...card.querySelectorAll("[data-guided-substep-position]")].map(measure)};
   });
   assert.ok(bounds.card.left>=-1&&bounds.card.right<=bounds.viewport+1,"Current card fits at "+width);
   for(const box of [bounds.card,...bounds.substeps,...bounds.headers.map(h=>h.box)])assert.ok(box.scroll<=box.client+1,"No operation overflow at "+width+" "+JSON.stringify(box));
   for(const h of bounds.headers){
    if(h.help){assert.ok(h.help.width>=44&&h.help.width<=48&&h.title.right<=h.help.left+1&&h.help.right<=h.box.right+1&&h.title.width+h.help.width>=h.box.width-10,"Heading and question mark share row without overlap at "+width);}else assert.ok(h.title.width>=h.box.width-2,"Heading uses full row at "+width);
    assert.ok(h.title.right<=h.box.right+1,"Heading stays inside card at "+width);
   }
   for(const note of bounds.notes)assert.ok(note.width>=44&&note.right<=bounds.card.right+1,"Note target stays within card at "+width);
  }
 }finally{await page.setViewportSize(originalViewport);}
 console.log(name,"guided operation mobile geometry and embedded image passed");
 assert.equal(await figureButton.locator("img[data-guided-inline-image]").count(),1,"Tap the actual source-bound illustration");await figureButton.click();
 const figureDialog=page.getByRole("dialog",{name:"Factory instructions",exact:true});
 await figureDialog.getByRole("heading",{name:"Fig 1: Synthetic substep diagram",exact:true}).waitFor({state:"visible"});
 await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).factoryInstruction?.ready===true,selector);
 assert.match(await figureDialog.locator("iframe").getAttribute("src"),/\/images\/synthetic-substep\.gif$/);
 await figureDialog.getByRole("button",{name:"Close ✕",exact:true}).click();
 await durableCurrent.getByText("1. Synthetic cross-reference operation",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>JSON.stringify(a.selectedProject.guidedExecution)),beforeFigure);
 console.log(name,"exact substep illustration modal preserves progress");
 await durableCurrent.getByRole("button",{name:"Record parts, fluids & torque",exact:true}).click();
 const operationRecords=page.getByRole("dialog",{name:"Operation records",exact:true});
 await operationRecords.getByText("Synthetic cross-reference operation · instruction 1a",{exact:true}).waitFor({state:"visible"});
 const materialChoice=operationRecords.locator('input[name="operation-material"]').first();
 await materialChoice.check();
 await operationRecords.getByRole("spinbutton",{name:"Actual operation quantity"}).fill("1");
 await operationRecords.getByRole("checkbox",{name:"I actually used this quantity during this operation."}).check();
 await operationRecords.getByRole("button",{name:"Record use & deduct stock",exact:true}).click();await saved(page);await balance(page,1,1);
 await operationRecords.getByText("Saved actual use. Inventory updated.",{exact:true}).waitFor({state:"visible"});
 assert.equal(await operationRecords.locator('input[name="operation-material"]:checked').count(),0);
 await operationRecords.getByRole("textbox",{name:"Operation fastener"}).fill("Synthetic fastener");
 await operationRecords.getByRole("textbox",{name:"Applied operation torque"}).fill("17 N·m");
 await operationRecords.getByRole("checkbox",{name:"I verified the original source and applied this specification to the stated fastener."}).check();
 await operationRecords.getByRole("button",{name:"Record applied torque",exact:true}).click();await saved(page);
 await operationRecords.getByText("✓ Synthetic fastener · 17 N·m",{exact:true}).waitFor({state:"visible"});
 await operationRecords.getByRole("button",{name:"Return to operation",exact:true}).click();
 await operationRecords.waitFor({state:"hidden"});
 await durableCurrent.getByText("1 material use record(s) · 1 applied torque record(s)",{exact:true}).waitFor({state:"visible"});
 const operationEvidence=await app(page,async(a,id)=>{const p=(await a.loadGarageState()).projects.find(p=>p.id===id);return {material:p.partRequirements.flatMap(r=>r.consumptionHistory||[]).find(e=>e.operationContext),torque:p.guidedExecution.torqueChecks.find(e=>e.operationContext)};},ids.p);
 assert.equal(operationEvidence.material.quantity,1);assert.equal(operationEvidence.material.operationContext.substepLabel,"1a");assert.equal(operationEvidence.torque.specification,"17 N·m");assert.deepEqual(operationEvidence.torque.operationContext,operationEvidence.material.operationContext);
 console.log(name,"operation-specific stock and torque evidence saved with exact substep");
 // Real browser controls: one active instruction, a compact next preview, notes, nested references and conditional disposition.
 assert.equal(await durableCurrent.getByRole("button",{name:"Done & next →",exact:true}).count(),0,"Only the fixed action bar can confirm the current operation");
 const currentSub=durableCurrent.locator('[data-guided-substep-position="current"]'),nextSub=durableCurrent.locator('[data-guided-substep-position="next"]');
 assert.match(await currentSub.innerText(),/Current substep 1a/);assert.match(await nextSub.innerText(),/Next instruction 1b/);
 assert.equal(await durableActions.getByRole("button",{name:"Done & next →",exact:true}).isEnabled(),true);
 assert.equal(await durableActions.getByRole("button",{name:"Manual",exact:true}).isVisible(),true);
 assert.equal(await nextSub.getByRole("button").count(),0,"Next instruction preview must not expose actionable controls");
 assert.equal(await nextSub.locator("[data-guided-inline-image],[data-guided-substep-torque]").count(),0,"Next instruction preview must not expand technical detail");
 await currentSub.locator("[data-guided-substep-note]").click();
 const noteDialog=page.getByRole("dialog",{name:"Repair note",exact:true});
 await noteDialog.getByRole("textbox",{name:"Note",exact:true}).fill("Synthetic substep observation");
 await noteDialog.locator("[data-guided-note-files]").setInputFiles([{name:"substep-evidence.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4 note fixture")},{name:"discard.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4 discarded")}]);
 await noteDialog.getByText("substep-evidence.pdf",{exact:true}).waitFor({state:"visible"});
 await noteDialog.getByRole("button",{name:"Remove",exact:true}).last().click();
 await noteDialog.getByText("discard.pdf",{exact:true}).waitFor({state:"hidden"});
 await noteDialog.getByRole("button",{name:"Save note",exact:true}).click();await saved(page);await noteDialog.waitFor({state:"hidden"});
 const noteRecord=await app(page,async(a,id)=>{const e=(await a.loadGarageState()).projects.find(p=>p.id===id).guidedExecution;return e.notes.find(n=>n.text==="Synthetic substep observation");},ids.p);
 assert.equal(noteRecord.context.substepLabel,"1a");assert.equal(noteRecord.context.stepTitle,"Synthetic cross-reference operation");assert.ok(noteRecord.timestamp);assert.ok(noteRecord.workElapsedMs>=0);assert.equal(noteRecord.timerRunning,true);
 const noteFile=await app(page,async(a,id)=>{const p=(await a.loadGarageState()).projects.find(p=>p.id===id),note=p.guidedExecution.notes.find(n=>n.text==="Synthetic substep observation"),att=p.attachments.find(x=>x.id===note.attachmentIds[0]),blob=await a.readGarageAttachment(att.storageKey);return {noteId:note.id,owner:att.noteId,count:note.attachmentIds.length,name:att.name,content:await blob.text()};},ids.p);
 assert.equal(noteFile.owner,noteFile.noteId);assert.equal(noteFile.count,1);assert.equal(noteFile.name,"substep-evidence.pdf");assert.equal(noteFile.content,"%PDF-1.4 note fixture");
 console.log(name,"step note attachment committed with source context and verified bytes");

 await durableActions.locator("[data-guided-focus-done]").click();await saved(page);
 await currentSub.getByText("Current substep 1b",{exact:true}).waitFor({state:"visible"});
 assert.equal(await durableCurrent.locator('[data-guided-substep-position="next"]').count(),0);
 await currentSub.locator("[data-guided-substep-not-applicable]").click();await saved(page);
 assert.equal(await durableCurrent.locator('[data-guided-substep-position="current"]').count(),0);
 assert.equal(await durableActions.getByRole("button",{name:"Done & next →",exact:true}).isDisabled(),true);
 assert.equal(await durableCurrent.locator("[data-guided-linked-confirm]").isDisabled(),true);
 await durableCurrent.locator("[data-guided-dependency-review]").click();
 await durableCurrent.getByRole("button",{name:/Nested inspection fixture.*999004/}).waitFor({state:"visible"});
 assert.equal(await durableCurrent.locator("[data-guided-linked-confirm]").isEnabled(),true);
 await durableCurrent.locator("[data-guided-linked-confirm]").click();await saved(page);
 assert.equal(await durableActions.getByRole("button",{name:"Done & next →",exact:true}).isEnabled(),true);
 await durableActions.getByRole("button",{name:"Done & next →",exact:true}).click();await saved(page);
 const dependencyRecord=await app(page,async(a,id)=>{const p=(await a.loadGarageState()).projects.find(p=>p.id===id),e=p.guidedExecution;return {substeps:Object.values(e.factorySubstepChecks||{}).map(s=>s.disposition),links:Object.values(e.factoryLinkedChecks||{}).map(s=>s.dependencyEvidence.length),pending:Object.values(e.factoryDeferredChecks||{}).map(s=>s.status)};},ids.p);
 assert.deepEqual(dependencyRecord,{substeps:["addressed","not-applicable"],links:[2],pending:["pending"]});
 console.log(name,"nested factory review and conditional substeps persisted");
 assert.equal(await timer.getByRole("button",{name:"Pause timer",exact:true}).isVisible(),true);await timer.getByRole("button",{name:"Pause timer",exact:true}).click();await saved(page);
 assert.ok(await app(page,a=>a.selectedProject.guidedExecution.elapsedMs>=0));assert.equal(await app(page,a=>a.selectedProject.guidedExecution.timerStartedAt),null);
 await timer.getByRole("button",{name:"Resume timer",exact:true}).waitFor();
 // Completing the final operation reveals stage controls without the More toggle.
 assert.equal(await app(page,a=>a.guidedHasCurrentWorkStep(a.selectedProject)),false);
 assert.equal(await guided.locator("[data-guided-stage-toggle]").isVisible(),false);
 await guided.locator("[data-guided-secondary-tools]").getByText("Work tools & records",{exact:true}).waitFor({state:"visible"});
 await guided.locator("[data-guided-secondary-tools]").getByText("Work tools & records",{exact:true}).click();await guided.getByText("Record applied torque (if applicable)",{exact:true}).waitFor();await guided.locator("[data-guided-docs]").waitFor({state:"visible"});await page.getByText("Phase resources & installation",{exact:true}).click();
 await chooseModal(page.locator('select[x-model="guidedDraft.installId"]'),ids.r);await page.locator('[x-model="guidedDraft.installQty"]').fill("1");await page.getByRole("button",{name:"Record installed & consume reservation"}).click();
 await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).inventory.find(x=>x.partNumber==="FIX-1")?.quantity===0,selector);await saved(page);await balance(page,0,0);
 if(await guided.locator("[data-guided-stage-toggle]").isVisible()&&await guided.locator("[data-guided-stage-toggle]").getAttribute("aria-expanded")!=="true")await guided.locator("[data-guided-stage-toggle]").click();
 await complete("Confirm work complete →");await page.getByRole("heading",{name:"Verify repair and record outcome",exact:true}).waitFor();await assertPrep();assert.equal(await guided.getByRole("button",{name:"Confirm final inspection →",exact:true}).isDisabled(),true);await guided.locator("[data-guided-deferred]").getByRole("button",{name:"Record verification result",exact:true}).click();await saved(page);assert.equal(await guided.getByRole("button",{name:"Confirm final inspection →",exact:true}).isEnabled(),true);await complete("Confirm final inspection →");await page.getByText("Final inspection recorded",{exact:true}).waitFor();
 // A real outstanding user task must stay visible and actionable after final inspection.
 await app(page,async a=>{a.selectedProject.tasks.push({id:"completion-review-fixture",name:"Fixture outstanding completion task",done:false,dependencies:[]});a.selectedProject.partRequirements.push({id:"completion-material-fixture",description:"Fixture unused required material",quantity:1,unit:"each",status:"Required",relationship:"required"});if(!await a.saveToStorage("Synthetic outstanding completion requirement"))throw Error("Fixture save failed");});
 const completionReview=guided.locator("[data-guided-completion-review]");
 for(const category of ["parts","torques","steps","notes"])await completionReview.locator('[data-guided-completion-category="'+category+'"]').waitFor({state:"visible"});
 assert.match(await completionReview.locator('[data-guided-completion-category="notes"]').innerText(),/1 notes/);
 await guided.getByRole("button",{name:"Review remaining requirements →",exact:true}).click();
 await completionReview.getByText("Outstanding task: Fixture outstanding completion task",{exact:true}).waitFor({state:"visible"});
 assert.equal(await guided.getByRole("button",{name:"Record completed service →",exact:true}).count(),0);
 await completionReview.getByRole("checkbox",{name:"Fixture outstanding completion task",exact:true}).click();await saved(page);
 await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).selectedProject.tasks.some(t=>t.id==="completion-review-fixture"&&t.done===true),selector);
 assert.equal(await app(page,async(a,id)=>(await a.loadGarageState()).projects.find(p=>p.id===id)?.tasks.find(t=>t.id==="completion-review-fixture")?.done,ids.p),true);
 await completionReview.getByRole("checkbox",{name:"Fixture outstanding completion task",exact:true}).waitFor({state:"hidden"});
 assert.equal(await app(page,a=>a.selectedProject.guidedExecution.inventoryPreparationVerified),true);
 await completionReview.getByText("Unreconciled required part: Fixture unused required material — record actual use or explain why the remainder was not used.",{exact:true}).waitFor({state:"visible"});
 assert.equal(await guided.getByRole("button",{name:"Record completed service →",exact:true}).count(),0);
 const unusedBefore=await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders}));
 await completionReview.getByRole("button",{name:"Record unused remainder — explain why",exact:true}).click();await saved(page);
 await completionReview.getByText("Unused remainder: Fixture retained after inspection",{exact:true}).waitFor({state:"hidden"});
 await completionReview.locator('[data-guided-completion-category="parts"]').click();
 await completionReview.getByRole("button",{name:"Show reconciled materials",exact:true}).click();
 await completionReview.getByText("Unused remainder: Fixture retained after inspection",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,ledger:a.inventoryLedger,orders:a.vendorOrders})),unusedBefore);
 assert.equal(await app(page,async a=>(await a.loadGarageState()).projects.find(p=>p.id===a.selectedProject.id).partRequirements.find(r=>r.id==="completion-material-fixture").unusedDisposition.reason),"Fixture retained after inspection");
 console.log(name,"required material reconciliation blocks service until explicit unused disposition without stock deduction");
 const recordService=guided.getByRole("button",{name:"Record completed service →",exact:true});assert.equal(await recordService.count(),1);assert.equal(await recordService.getAttribute("data-guided-tone"),"done");assert.equal(await guided.getByRole("button",{name:"Return to project",exact:true}).count(),0);
 await recordService.click();await page.locator('[x-model="projectCompletionForm.verified"]').check();await page.getByRole("button",{name:"Confirm completion & create service record"}).click();
 await page.waitForFunction(({sel,id})=>window.Alpine.$data(document.querySelector(sel)).logs.some(l=>l.projectId===id),{sel:selector,id:ids.p});await saved(page);
 const log=await app(page,(a,id)=>JSON.parse(JSON.stringify(a.logs.find(l=>l.projectId===id))),ids.p);assert.equal(log.materialConsumedValue,16);assert.equal(log.installedParts.reduce((n,p)=>n+p.quantity,0),2);assert.equal(log.installedParts.find(p=>p.operationContext).operationContext.substepLabel,"1a");assert.equal(log.guidedExecution.torqueChecks.find(e=>e.operationContext).operationContext.substepLabel,"1a");assert.equal(log.guidedExecution.status,"completed");assert.equal(Object.values(log.guidedExecution.factoryDeferredChecks||{})[0]?.result,"Synthetic verification passed");
 console.log(name,"guided execution and history passed");
 phase="attachment upload";
 const uploaded=await app(page,async(a,id)=>{
 const p=a.projects.find(x=>x.id===id);
 const ok=await a.addProjectAttachments(p,{target:{files:[new File(["fixture pdf bytes"],"fixture.pdf",{type:"application/pdf"})],value:""}});
 const att=p.attachments?.[0],blob=att?.storageKey?await a.readGarageAttachment(att.storageKey):null;
 return {ok,count:p.attachments?.length||0,storedBytes:blob?.size||0,storageKey:att?.storageKey||null};
 },ids.p);
 assert.equal(uploaded.ok,true,"Attachment metadata save");assert.equal(uploaded.count,2,"Project and note attachment references retained");assert.equal(uploaded.storedBytes,17,"Committed attachment bytes readable");await saved(page);
 console.log(name,"attachment committed and read back",uploaded.storedBytes);
 await page.reload();await saved(page);await balance(page,0,0);
 phase="attachment reload";
 const hydrated=await app(page,async(a,id)=>{const att=a.projects.find(p=>p.id===id)?.attachments?.[0];const blob=att?.storageKey?await a.readGarageAttachment(att.storageKey):null;return {present:!!att,hydrated:!!att?.data,bytes:blob?.size||0};},ids.p);
 assert.deepEqual(hydrated,{present:true,hydrated:true,bytes:17},"Attachment reload and hydration");
 phase="print service expense report";
 await app(page,a=>{a.currentTab="reports";});
 const report=page.locator("[data-service-report]");
 await report.waitFor({state:"visible"});
 const printAction=report.getByRole("button",{name:"Print / PDF Export",exact:true});
 assert.ok((await printAction.boundingBox()).height>=44);
 const beforePrint=await app(page,async a=>JSON.stringify(await a.loadGarageState()));
 const expectedRows=await app(page,a=>a.vehicleLogs.length);
 assert.ok(expectedRows>0,"Print acceptance requires committed service history");
 try{
  await page.emulateMedia({media:"print"});
  const geometry=await report.evaluate(el=>({
   table:getComputedStyle(el.querySelector("[data-report-print-ledger]")).display,
   mobile:getComputedStyle(el.querySelector("[data-report-mobile-ledger]")).display,
   rows:el.querySelectorAll("[data-report-print-ledger] tbody tr").length,
   ink:getComputedStyle(el.querySelector("h1")).color,
   navigation:getComputedStyle(document.querySelector("nav.mn-nav")).display,
   button:getComputedStyle(el.querySelector("button")).display
  }));
  assert.deepEqual(geometry,{table:"block",mobile:"none",rows:expectedRows,ink:"rgb(17, 17, 17)",navigation:"none",button:"none"});
  if(name==="chromium"){
   await verifyMultipageServicePdf({page,app,report});
  }
 }finally{await page.emulateMedia({media:"screen"});}
 assert.equal(await app(page,async a=>JSON.stringify(await a.loadGarageState())),beforePrint,"Print must not mutate records");
 console.log(name,"service expense report grayscale print layout, single ledger and read-only output passed");
 phase="backup restore";
 const backup=await app(page,a=>a.portableGarageState());const payload="data:application/pdf;base64,Zml4dHVyZSBwZGYgYnl0ZXM=";
 assert.equal(backup.projects.find(p=>p.id===ids.p).attachments[0].dataUrl,payload);
 const backupProject=backup.projects.find(p=>p.id===ids.p),backupNote=backupProject.guidedExecution.notes.find(n=>n.text==="Synthetic substep observation");
 assert.equal(backupProject.attachments.find(x=>x.id===backupNote.attachmentIds[0]).dataUrl,"data:application/pdf;base64,"+Buffer.from("%PDF-1.4 note fixture").toString("base64"));
 phase="read-only backup inspection";
 const committedBeforeInspection=await app(page,async a=>JSON.stringify(await a.loadGarageState()));
 const committedBackupProof=await app(page,async a=>{
  const before=await a.readCommittedGarageState(),original=a.lastSavedAt;
  a.lastSavedAt="2000-01-01T00:00:00.000Z";
  let staleBlocked=false;
  try{await a.readCommittedGarageState();}catch(e){staleBlocked=/Reload before continuing/.test(e.message);}
  finally{a.lastSavedAt=original;}
  const after=await a.readCommittedGarageState();
  return {staleBlocked,unchanged:JSON.stringify(before)===JSON.stringify(after)};
 });
 assert.deepEqual(committedBackupProof,{staleBlocked:true,unchanged:true});

 await app(page,a=>{a.modals.importExport=true;});
 const backupDialog=page.getByRole("dialog",{name:"Backup and export",exact:true});
 await backupDialog.waitFor({state:"visible"});
 const verifyInput=backupDialog.getByLabel("Select backup to verify");
 const inspectFile=async data=>verifyInput.setInputFiles({name:"synthetic-backup.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
 await inspectFile(backup);
 const inspection=backupDialog.locator("[data-backup-inspection-report]");
 await inspection.waitFor({state:"visible"});
 await inspection.getByText("Portable backup structure passed inspection.",{exact:true}).waitFor({state:"visible"});
 assert.deepEqual(await app(page,a=>JSON.parse(JSON.stringify(a.backupInspectReport.counts))),Object.fromEntries(["vehicles","logs","projects","inventory","inventoryLedger","vendorOrders","toolInventory","maintenancePlans","archivedMaintenance"].map(k=>[k,backup[k].length])));
 assert.ok(await app(page,a=>a.backupInspectReport.attachments>=1&&a.backupInspectReport.attachmentBytes>=17));
 assert.equal(await app(page,async a=>JSON.stringify(await a.loadGarageState())),committedBeforeInspection);
 const incompleteBackup={...backup};delete incompleteBackup.inventory;
 await inspectFile(incompleteBackup);
 await backupDialog.getByText("Inspection rejected: Missing or invalid backup collection: inventory",{exact:true}).waitFor({state:"visible"});
 await inspection.waitFor({state:"hidden"});
 assert.equal(await app(page,async a=>JSON.stringify(await a.loadGarageState())),committedBeforeInspection);
 assert.equal(await app(page,a=>a.resetToDefaultData()),false);
 assert.equal(await app(page,async a=>JSON.stringify(await a.loadGarageState())),committedBeforeInspection);
 assert.equal(await app(page,async(a,id)=>{const att=a.projects.find(p=>p.id===id).attachments[0];return (await a.readGarageAttachment(att.storageKey)).size;},ids.p),17);
 await inspectFile(backup);await inspection.waitFor({state:"visible"});
 assert.equal(await backupDialog.getByRole("alert").isVisible(),false);
 phase="cloud restore modal";
 const cloudRestoreReviewBytes=Buffer.from(JSON.stringify(backup)),cloudRestoreReviewId=await app(page,async(a,raw)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),v=>v.toString(16).padStart(2,"0")).join(""),cloudRestoreReviewBytes.toString());
 cloudRestoreFixtures.set(cloudRestoreReviewId,cloudRestoreReviewBytes);
 await app(page,(a,row)=>{a.r2BackupRows=[row];},{id:cloudRestoreReviewId,bytes:cloudRestoreReviewBytes.length,uploadedAt:"2026-12-10T18:30:33Z"});
 const cloudRestoreReviewButton=backupDialog.getByRole("button",{name:"Review restore",exact:true});
 await cloudRestoreReviewButton.click();
 const cloudRestoreRestoreDialog=page.getByRole("dialog",{name:"Cloud restore review",exact:true});
 await cloudRestoreRestoreDialog.waitFor({state:"visible"});
 await cloudRestoreRestoreDialog.getByText("Cloud checksum and portable backup inspection passed.",{exact:true}).waitFor();
 assert.equal(await cloudRestoreRestoreDialog.evaluate(el=>el.matches(":modal")),true);
 const cloudRestoreRestoreAction=cloudRestoreRestoreDialog.getByRole("button",{name:"Restore to this device",exact:true});
 assert.equal(await cloudRestoreRestoreAction.isDisabled(),true);
 const cloudRestoreBounds=await cloudRestoreRestoreAction.boundingBox();assert.ok(cloudRestoreBounds&&cloudRestoreBounds.y>=0&&cloudRestoreBounds.y+cloudRestoreBounds.height<=844);
 assert.ok(await cloudRestoreRestoreDialog.evaluate(el=>el.querySelector("header").getBoundingClientRect().bottom<=el.querySelector("footer").getBoundingClientRect().top));
 await cloudRestoreRestoreDialog.getByRole("checkbox").check();
 assert.equal(await cloudRestoreRestoreAction.isEnabled(),true);
 await cloudRestoreRestoreDialog.getByRole("button",{name:"Cancel",exact:true}).click();
 await cloudRestoreRestoreDialog.waitFor({state:"hidden"});
 assert.equal(await backupDialog.isVisible(),true);
 assert.equal(await app(page,a=>a.cloudRestoreRaw), "");
 assert.equal(await app(page,async a=>JSON.stringify(await a.loadGarageState())),committedBeforeInspection);
 cloudRestoreFixtures.delete(cloudRestoreReviewId);
 console.log(name,"cloud restore native modal, pinned action, explicit consent and cancellation passed");
 await backupDialog.getByRole("button",{name:"Close",exact:true}).click();
 await backupDialog.waitFor({state:"hidden"});
 console.log(name,"valid and incomplete backup inspection, unchanged persisted records and attachment bytes, and blocked reset passed");
 phase="backup restore";
 assert.equal(await app(page,(a,b)=>a.recoverGarageState(b),backup),true);await saved(page);
 await page.reload();await saved(page);await balance(page,0,0);
 assert.equal(await app(page,(a,id)=>a.logs.filter(l=>l.projectId===id).length,ids.p),1);
 assert.equal(await app(page,a=>window.MotorNoteInventoryEngine.audit(a.inventoryLedger,a.inventory).length),0);
 assert.equal(await app(page,(a,id)=>a.projects.find(p=>p.id===id).attachments[0].dataUrl,ids.p),payload);
  const restoredNoteFile=await app(page,(a,id)=>{const p=a.projects.find(x=>x.id===id),n=p.guidedExecution.notes.find(x=>x.text==="Synthetic substep observation"),att=a.guidedNoteAttachments(p,n)[0];return {name:att.name,available:!!(att.data||att.dataUrl),linked:att.noteId===n.id};},ids.p);
 assert.deepEqual(restoredNoteFile,{name:"substep-evidence.pdf",available:true,linked:true});
 console.log(name,"reload, attachment backup and restore passed");
 phase="service history import";
 // Use synthetic records only; never commit personal service histories.
 await app(page,async a=>{a.vehicles.push({id:"subaru-crosstrek",name:"2019 Subaru Crosstrek",odometer:80000});if(!await a.saveToStorage())throw Error("Second vehicle fixture failed");});
 const historyFixture={records:[
 {vehicle:"xB",date:"2024-01-15",mileage:71000,services:["Oil and filter changed"],cost:25},
 {vehicle:"xB",date:"2024-01-15",mileage:71000,services:["Oil and filter changed"],cost:25},
 {vehicle:"Crosstrek",date:"2024-02-15",mileage:72000,services:["Tires rotated"]},
 {vehicle:"Crosstrek",date:"2024-03-15",mileage:73000,services:["Oil leak checked"],reviewRequired:true},
 {vehicle:"xB",date:"2024-04-15",kind:"administrative",services:["Registration issued"]}
 ]};
 const untouched=async()=>await app(page,a=>{const s=a.getPersistableState();delete s.logs;delete s.savedAt;return s;});
 const beforeHistory=await untouched();
 const initialLogCount=await app(page,a=>a.logs.length);
 await app(page,a=>{a.modals.serviceImport=true;});
 const importer=page.getByRole("dialog",{name:"Import Service History"});
 await importer.waitFor({state:"visible"});
 const uploadHistory=async()=>{await importer.locator('input[type="file"]').setInputFiles({name:"fixture-history.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(historyFixture))});await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).serviceImportRows.length===4,selector);};
 await uploadHistory();
 assert.deepEqual(await app(page,a=>a.serviceImportRows.map(r=>[r.selected,r.duplicate,r.review])),[[true,false,false],[false,true,false],[true,false,false],[false,false,true]]);
 await importer.getByRole("button",{name:"Merge selected service records"}).click();
 await page.waitForFunction(sel=>window.Alpine.$data(document.querySelector(sel)).serviceImportSummary.startsWith("2 service records imported"),selector);
 await saved(page);
 assert.equal(await app(page,a=>a.logs.length),initialLogCount+2);
 assert.deepEqual(await untouched(),beforeHistory,"Import must preserve all non-log collections");
 assert.equal(await app(page,a=>a.logs.find(l=>l.importedHistory&&l.vehicleId==="subaru-crosstrek").cost),null);
 assert.equal(await app(page,async a=>{const tx=a.garageDB.transaction("backups","readonly");return await new Promise((resolve,reject)=>{const q=tx.objectStore("backups").getAll();q.onsuccess=()=>resolve(q.result.some(b=>b.reason==="pre-service-history-import"&&b.state.logs.length===a.logs.length-2));q.onerror=()=>reject(q.error);});}),true,"Pre-import safety snapshot");
 await uploadHistory();
 assert.equal(await app(page,a=>a.serviceImportRows.filter(r=>r.selected).length),0,"Repeat import must not select duplicates");
 await importer.getByRole("button",{name:"Close",exact:true}).click();
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>a.logs.filter(l=>l.importedHistory).length),2);
 assert.deepEqual(await untouched(),beforeHistory,"Reload preserves non-log collections");
 assert.equal(await app(page,(a,id)=>a.projects.find(p=>p.id===id).attachments[0].dataUrl,ids.p),payload);
 console.log(name,"service history import, duplicate prevention, safety snapshot and persistence passed");

 phase="consumable capture and refill";
 await tab(page,"dashboard");
 await page.getByRole("button",{name:"Open quick actions",exact:true}).click();await page.getByRole("dialog",{name:"Quick actions"}).getByRole("button",{name:"Capture",exact:true}).click();
 await page.getByRole("button",{name:/Report low \/ empty consumable/}).click();
 const consumable=page.getByRole("dialog",{name:"Consumable replenishment"});
 await consumable.getByRole("textbox",{name:"Consumable name"}).fill("Fixture washer fluid");
 await chooseModal(consumable.locator('select[x-model="consumableDraft.level"]'),"empty");
 await consumable.getByRole("button",{name:"Save report",exact:true}).click();
 await consumable.waitFor({state:"hidden"});await saved(page);
 assert.equal(await app(page,a=>window.MotorNoteConsumables.readVehicles(a.vehicles).length),1);
 const reportId=await app(page,a=>window.MotorNoteConsumables.readVehicles(a.vehicles)[0].id);
 // Alpine may render the attention region on the next tick after the durable save.
 await page.getByRole("region",{name:"Consumables needing attention"}).waitFor({state:"visible"});
 await app(page,(a,id)=>a.openConsumable(id),reportId);
 await consumable.getByRole("button",{name:"Review / record purchase"}).click();await consumable.waitFor({state:"hidden"});
 assert.equal(await app(page,a=>a.vendorDraft.lines[0].consumableReportId),reportId);
 await app(page,async a=>{Object.assign(a.vendorDraft,{vendor:"Fixture consumables",orderNumber:"FLUID-ORDER"});Object.assign(a.vendorDraft.lines[0],{partNumber:"FLUID-FIXTURE",quantity:3,unitCost:3,vehicleCompatibility:"Universal",unit:"each"});await a.saveVendorDraft();if(a.vendorDraft)throw Error(a.vendorError||"Linked order save failed");});
 await saved(page);
 const linkedState=async()=>app(page,(a,id)=>window.MotorNoteConsumables.project({reports:window.MotorNoteConsumables.readVehicles(a.vehicles),inventory:a.inventory,orders:a.vendorOrders,vehicles:a.vehicles}).find(r=>r.id===id),reportId);
 assert.equal((await linkedState()).state,"waiting");
 await app(page,(a,id)=>a.openConsumable(id),reportId);
 await consumable.getByRole("button",{name:"Review / record purchase"}).click();await consumable.waitFor({state:"hidden"});
 assert.equal(await app(page,a=>a.vendorDraft),null,"Existing incoming purchase must not create a second draft");
 await app(page,async a=>{const o=a.vendorOrders.find(o=>o.orderNumber==="FLUID-ORDER");a.openVendorReceive(o);a.vendorReceiveAmounts[o.lines[0].id]=2;await a.confirmVendorReceive(o);if(a.vendorError)throw Error(a.vendorError);});
 await saved(page);
 assert.equal((await linkedState()).state,"refill");
 assert.equal(await app(page,a=>a.vendorOrders.find(o=>o.orderNumber==="FLUID-ORDER").status),"Partially received");
 assert.equal(await app(page,a=>window.MotorNoteConsumables.readVehicles(a.vehicles)[0].inventoryId),await app(page,a=>String(a.inventory.find(p=>p.partNumber==="FLUID-FIXTURE").id)));
 console.log(name,"linked consumable order, duplicate purchase prevention and partial receipt handoff passed");
 assert.equal(await app(page,a=>window.MotorNoteConsumables.readVehicles(a.vehicles).length),1);
 await app(page,(a,id)=>a.openConsumable(id),reportId);
 await consumable.locator('[x-model="consumableQuantity"]').fill("1");
 await consumable.getByRole("button",{name:"Confirm actual refill"}).click();await consumable.waitFor({state:"hidden"});await saved(page);
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="FLUID-FIXTURE").quantity),1);
 assert.equal(await app(page,a=>window.MotorNoteConsumables.readVehicles(a.vehicles)[0].status),"resolved");
 assert.equal(await app(page,a=>window.MotorNoteInventoryEngine.audit(a.inventoryLedger,a.inventory).length),0);
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>window.MotorNoteConsumables.readVehicles(a.vehicles)[0].consumedQuantity),1);
 await context.setOffline(true);
 await app(page,async a=>{a.openConsumable();Object.assign(a.consumableDraft,{scope:"garage",name:"Fixture shop rags",level:"low"});if(!await a.saveConsumableReport())throw Error("Offline consumable save failed");});
 await context.setOffline(false);await page.reload();await saved(page);
 assert.equal(await app(page,a=>window.MotorNoteConsumables.readVehicles(a.vehicles).filter(r=>r.scope==="garage"&&r.status==="open").length),1);
 console.log(name,"consumable capture, stock deduction, ledger integrity and offline persistence passed");
 
 phase="unified shopping";
 await app(page,async a=>{
 a.openNewPartModal();Object.assign(a.newPartForm,{description:"Fixture shop rags",partNumber:"RAGS-FIXTURE",quantity:1,unitCost:3,vehicleCompatibility:"Universal",unit:"pack"});if(!await a.saveNewPart())throw Error(a.inventoryError||"Rags fixture failed");
 const p=a.inventory.find(p=>p.partNumber==="RAGS-FIXTURE");a.startStorageEdit(p.id);Object.assign(a.storageDraft,{minimum:2,target:5,reason:"Fixture reorder settings"});if(!await a.saveStorageEdit())throw Error(a.storageError);
 const r=window.MotorNoteConsumables.readVehicles(a.vehicles).find(r=>r.scope==="garage");a.openConsumable(r.id);Object.assign(a.consumableDraft,{inventoryId:String(p.id),targetQuantity:"6"});if(!await a.saveConsumableReport())throw Error(a.consumableError);
 a.currentTab="inventory";a.inventoryView="shopping";
 });
 await saved(page);
 const ragsItem=async()=>app(page,a=>a.inventoryShoppingList.items.find(i=>i.partNumber==="RAGS-FIXTURE"));
 const initial=await ragsItem();assert.equal(initial.required,6);assert.equal(initial.quantity,5);assert.equal(initial.sources.length,1);
 await page.locator("div[x-show=\"inventoryView==='shopping'\"]").getByText("Fixture shop rags",{exact:true}).waitFor({state:"visible"});
 await app(page,a=>a.openVendorDraft(a.inventoryShoppingList.items.find(i=>i.partNumber==="RAGS-FIXTURE")));
 assert.equal(await app(page,a=>a.vendorDraft.lines[0].inventoryId),initial.stockId);
 await app(page,async a=>{Object.assign(a.vendorDraft,{vendor:"Fixture supplies",orderNumber:"RAGS-ORDER"});Object.assign(a.vendorDraft.lines[0],{quantity:6,unitCost:3});await a.saveVendorDraft();});
 assert.match(await app(page,a=>a.vendorError),/exceeds remaining stock target/);
 await app(page,async a=>{a.vendorDraft.lines[0].quantity=3;await a.saveVendorDraft();if(a.vendorDraft)throw Error(a.vendorError);});await saved(page);
 assert.equal((await ragsItem()).quantity,2);
 await page.reload();await saved(page);assert.equal((await ragsItem()).incoming,3);
 console.log(name,"unified shopping target deduplication, stale quantity rejection and incoming coverage passed");
 phase="universal garage search";
 await page.getByRole("button",{name:"Open quick actions",exact:true}).click();await page.getByRole("dialog",{name:"Quick actions"}).getByRole("button",{name:"Capture",exact:true}).click();
 const captureMenu=page.getByRole("dialog",{name:"Capture menu",exact:true});
 await captureMenu.waitFor({state:"visible"});
 assert.equal(await captureMenu.getByRole("button",{name:"Search Garage",exact:true}).count(),0);
 await captureMenu.getByRole("button",{name:"Close capture",exact:true}).click();
 await captureMenu.waitFor({state:"hidden"});
 await page.getByRole("button",{name:"Search Garage",exact:true}).click();
 const universal=page.getByRole("dialog",{name:"Garage search"});
 await universal.getByRole("searchbox",{name:"Search Garage"}).fill("Fixture");
 const categories=universal.getByRole("group",{name:"Result categories"});
 await categories.getByRole("button",{name:/^Inventory \(/}).waitFor({state:"visible"});
 await categories.getByRole("button",{name:/^Purchasing \(/}).waitFor({state:"visible"});
 await categories.getByRole("button",{name:/^Projects \(/}).waitFor({state:"visible"});
 await categories.getByRole("button",{name:/^Consumables \(/}).waitFor({state:"visible"});
 await categories.getByRole("button",{name:/^Inventory \(/}).click();
 await universal.getByRole("region",{name:"Inventory",exact:true}).getByRole("button",{name:/Fixture shop rags/}).click();
 await universal.waitFor({state:"hidden"});
 assert.equal(await app(page,a=>String(a.editingInventoryId)),String(initial.stockId));
 await app(page,a=>{a.modals.newPart=false;});
 await page.getByRole("button",{name:"Search Garage",exact:true}).click();
 await universal.getByRole("searchbox",{name:"Search Garage"}).fill("Fixture supplies");
 await universal.getByRole("region",{name:"Purchasing",exact:true}).getByRole("button",{name:/Fixture supplies RAGS-ORDER/}).waitFor({state:"visible"});
 // The previous "Fixture" query already matches this order. Wait for the
 // debounced input to actually update the manual link before reading it.
 const manualSearchLink=universal.getByRole("link",{name:/Search factory manuals/});
 await universal.locator('a[href$="#/search/Fixture%20supplies"]').waitFor({state:"visible"});
 const manualLink=await manualSearchLink.getAttribute("href");
 assert.match(manualLink,/vehicle=-1/);assert.ok(manualLink.endsWith("#/search/Fixture%20supplies"));
 await universal.getByRole("region",{name:"Purchasing",exact:true}).getByRole("button",{name:/Fixture supplies RAGS-ORDER/}).click();
 await universal.waitFor({state:"hidden"});
 const orderId=await app(page,a=>a.vendorOrders.find(o=>o.orderNumber==="RAGS-ORDER").id);
 assert.equal(await app(page,a=>a.garageSearchFocus),"order:"+orderId);
 await page.waitForFunction(id=>Array.from(document.querySelectorAll("details[data-garage-search-target]")).some(e=>e.getAttribute("data-garage-search-target")==="order:"+id&&e.open),orderId);
 console.log(name,"universal search categories, exact inventory and purchase routing passed");

 
 phase="contextual stock selection";
 await app(page,a=>a.openEditPartModal(a.inventory.find(p=>p.partNumber==="RAGS-FIXTURE")));
 await page.getByRole("button",{name:"Use Inventory",exact:true}).click();
 const contextualUsage=page.getByRole("dialog",{name:"Record stock used"});
 await contextualUsage.waitFor({state:"visible"});
 assert.equal(await app(page,a=>String(a.usageDraft.id)),String(initial.stockId));
 assert.equal(await contextualUsage.locator('select[x-model="usageDraft.id"] + .mn-picker-trigger').isVisible(),false,"Contextual stock selection must remain locked");
 assert.match(await contextualUsage.textContent(),/Fixture shop rags/);
 await contextualUsage.getByRole("button",{name:"Close stock usage"}).click();
 await contextualUsage.waitFor({state:"hidden"});
 phase="confirmed consumption";
 await context.setOffline(true);
 await page.getByRole("button",{name:"Open quick actions",exact:true}).click();await page.getByRole("dialog",{name:"Quick actions"}).getByRole("button",{name:"Capture",exact:true}).click();
 await page.getByRole("button",{name:"Record stock used",exact:true}).click();
 const usage=page.getByRole("dialog",{name:"Record stock used"});
 const usageId=await app(page,a=>String(a.inventory.find(p=>p.partNumber==="RAGS-FIXTURE").id));
 await chooseModal(usage.locator('select[x-model="usageDraft.id"]'),usageId);
 await usage.locator('[x-model="usageDraft.reason"]').fill("Fixture cleanup");
 await usage.locator('[x-model="usageDraft.quantity"]').fill("2");
 await usage.getByRole("button",{name:"Confirm stock used"}).click();
 await usage.getByRole("alert").waitFor({state:"visible"});
 assert.match(await usage.getByRole("alert").textContent(),/exceeds unreserved stock/);
 await usage.locator('[x-model="usageDraft.quantity"]').fill("1");
 await usage.getByRole("button",{name:"Confirm stock used"}).click();await usage.waitFor({state:"hidden"});await saved(page);
 await context.setOffline(false);await page.reload();await saved(page);
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="RAGS-FIXTURE").quantity),0);
 assert.equal(await app(page,(a,id)=>a.consumptionForecast.items.find(i=>i.id===id)?.status,usageId),"insufficient-history");
 assert.equal(await app(page,(a,id)=>a.inventoryLedger.filter(e=>String(e.itemId)===id&&e.reference?.action==="consumable-use").length,usageId),1);
 assert.equal(await app(page,a=>window.MotorNoteInventoryEngine.audit(a.inventoryLedger,a.inventory).length),0);
 console.log(name,"offline stock use, reservation protection, ledger evidence and insufficient history passed");

 
 // Already-open Garage must be able to save a local transaction without network.
 phase="offline transaction";
 await context.setOffline(true);
 const offlineSaved=await app(page,async a=>{a.openNewPartModal();Object.assign(a.newPartForm,{description:"Offline fixture",partNumber:"OFFLINE-1",quantity:1,unitCost:3,vehicleCompatibility:"Universal"});return await a.saveNewPart();});
 assert.equal(offlineSaved,true);await saved(page);
 // Exercise the real reminder save path while offline, not an in-memory fixture.
 const reminderDraft={scope:"vehicle",vehicleId:"scion-xb",title:"Synthetic reminder: inspect noise",note:"Observation only",priority:"high",dueDate:"",dueTime:"",dueMileage:null};
 const reminderResult=await app(page,async(a,d)=>{
  const before=JSON.stringify({logs:a.logs,projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger});
  if(!await a.commitReminderChange("create",{draft:d}))throw Error(a.reminderError||"Offline reminder save failed");
  const row=a.reminderRecords.find(r=>r.title===d.title);
  const stored=window.MotorNoteReminders.readVehicles((await a.loadGarageState()).vehicles).find(r=>r.id===row.id);
  return {id:row.id,stored,unchanged:before===JSON.stringify({logs:a.logs,projects:a.projects,inventory:a.inventory,ledger:a.inventoryLedger})};
 },reminderDraft);
 assert.equal(reminderResult.unchanged,true);assert.equal(reminderResult.stored.status,"open");assert.equal(reminderResult.stored.note,reminderDraft.note);
 const reminderId=reminderResult.id;
 await saved(page);
 phase="reconnection and reload";
 await context.setOffline(false);await page.reload();await saved(page);
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="OFFLINE-1")?.quantity),1);
 assert.deepEqual(await app(page,(a,id)=>a.reminderRecords.find(r=>r.id===id),reminderId),reminderResult.stored);
 console.log(name,"offline local save and subsequent reload passed");
 phase="offline cold startup";
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
 // Prove that the next document is not an already-open in-memory app.
 await page.goto("about:blank");
 // Playwright WebKit's offline emulation can reject even literal service-worker
 // responses (microsoft/playwright#42775). Test actual origin transport failure
 // in both engines; the already-open offline transaction test above still uses
 // setOffline(true). No app requests can succeed against this server here.
 const blockedBefore=blockedRequests;
 networkBlocked=true;
 try {
  await assert.rejects(fetch(origin+"/garage",{cache:"no-store"}),"Origin must be unreachable");
  const coldPath="/garage?offline-cold=1";
  const response=await page.goto(origin+coldPath);
  assert.equal(response?.status(),200,"Cold navigation must return a successful cached document");
  assert.equal(await page.evaluate(()=>!!navigator.serviceWorker.controller),true,"Cold navigation must be service-worker controlled");
  if(name==="chromium")assert.equal(response.fromServiceWorker(),true,"Chromium cold response must come from the service worker");
  await saved(page);
  const pinned=await page.evaluate(()=>[...document.querySelectorAll('script[src],link[rel="stylesheet"][href]')].map(el=>new URL(el.src||el.href,location.href).searchParams.get("garage-offline")));
  assert.equal(pinned.length,16,"All essential Garage resources including reminders and product specifications must be version pinned");
  assert.equal(await page.locator('script[src^="/amazon-product-specs.js?garage-offline="]').count(),1);
  assert.equal(await page.evaluate(()=>window.MotorNoteAmazonSpecs.parse("Manufacturer: Fixture Brake\nManufacturer Part Number: OFFLINE-SPEC\nASIN: B000TEST01").partNumber),"OFFLINE-SPEC","Product specification parsing must work during offline cold startup");
  assert.equal(await page.locator('script[src^="/garage-reminders.js?garage-offline="]').count(),1);
  assert.equal(await page.evaluate(()=>typeof window.MotorNoteReminders?.readVehicles),"function");
  assert.ok(pinned.every(version=>/^[a-f0-9]{64}$/.test(version||"")&&version===pinned[0]),"Offline document must load a single coherent version");
  assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="OFFLINE-1")?.quantity),1);
  assert.equal(await app(page,(a,id)=>a.projects.find(p=>p.id===id).attachments[0].dataUrl,ids.p),payload);
  assert.equal(await app(page,async a=>{a.openNewPartModal();Object.assign(a.newPartForm,{description:"Cold offline fixture",partNumber:"COLD-OFFLINE-1",quantity:1,unitCost:4,vehicleCompatibility:"Universal"});return await a.saveNewPart();}),true);
  await saved(page);
  assert.deepEqual(await app(page,(a,id)=>a.reminderRecords.find(r=>r.id===id),reminderId),reminderResult.stored);
  assert.equal(await app(page,(a,id)=>a.commitReminderChange("snooze",{id,until:new Date(Date.now()+3600000).toISOString()}),reminderId),true);
  await saved(page);
  assert.equal(await app(page,(a,id)=>a.reminderRecords.find(r=>r.id===id).status,reminderId),"snoozed");
  // Reopen the explicitly saved reference in a fresh, offline document.
  const coldOwnerBefore=await factoryOwnerState();
  await app(page,a=>{const p=JSON.parse(JSON.stringify(a.projects.find(p=>p.vehicleId==="scion-xb")));p.id="factory-cold-fixture";p.procedures=[{id:"fixture-source",route:"#/v/1/0/1270",title:"Synthetic factory reference"}];p.repairPlan=null;a.openProjectDetail(p);a.projectDetailView="manual";});
  const coldPanel=page.locator("[data-factory-intelligence]:visible");
  await coldPanel.getByText("Offline factory references",{exact:true}).click();
  const coldOffline=coldPanel.locator("details").filter({has:page.getByText("Offline factory references",{exact:true})});
  await coldOffline.getByText("✓ Saved offline",{exact:true}).waitFor({state:"visible"});
  await coldOffline.getByText("1 / 1 saved",{exact:true}).waitFor({state:"visible"});
  await coldOffline.getByRole("button",{name:"Open saved",exact:true}).click();
  await coldPanel.getByText("Saved offline candidate · not freshly verified · review required",{exact:true}).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReference.executionEnabled),false);
  const coldReview=coldPanel.locator("[data-factory-unified-review]");
  await coldReview.locator("summary").click();
  await coldReview.getByRole("button",{name:"Review saved sources only",exact:true}).click();
  await coldReview.getByText(/1 of 1 saved sources reviewed/).waitFor({state:"visible"});
  assert.equal(await app(page,a=>a.factoryReview.executionEnabled),false);
  await coldOffline.getByRole("button",{name:"Remove saved",exact:true}).click();
  await coldOffline.getByText("Saved copy removed.",{exact:true}).waitFor({state:"visible"});
  await coldOffline.getByRole("button",{name:"Open saved",exact:true}).click();
  await coldOffline.getByText("No saved copy for this source.",{exact:true}).waitFor({state:"visible"});
  assert.deepEqual(await factoryOwnerState(),coldOwnerBefore,"Cold reference actions must not mutate owner state");
  console.log(name,"cold offline factory reference lifecycle passed");
  const beforeReload=await page.evaluate(()=>performance.timeOrigin);
  const reloadBlockedStart=blockedPaths.length;
  const reloadResponse=await navigate("offline durable save reload",()=>page.reload());
  assert.equal(reloadResponse?.status(),200,"Offline reload must return cached HTML");
  assert.equal(await page.evaluate(()=>!!navigator.serviceWorker.controller),true,"Offline reload must remain controlled");
  assert.ok(blockedPaths.slice(reloadBlockedStart).includes(coldPath),"Offline reload must attempt the unavailable origin");
  if(name==="chromium")assert.equal(reloadResponse.fromServiceWorker(),true,"Offline reload must come from the service worker");
  assert.notEqual(await page.evaluate(()=>performance.timeOrigin),beforeReload,"Offline reload must replace the document");
  await saved(page);
  assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('script[src],link[rel="stylesheet"][href]')].map(el=>new URL(el.src||el.href,location.href).searchParams.get("garage-offline"))),pinned,"Reload must preserve the coherent cached shell");
  assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="COLD-OFFLINE-1")?.quantity),1);
  assert.equal(await app(page,(a,id)=>a.reminderRecords.find(r=>r.id===id).status,reminderId),"snoozed");
  assert.equal(await app(page,(a,id)=>a.commitReminderChange("resolve",{id}),reminderId),true);await saved(page);
  assert.ok(blockedRequests>blockedBefore,"Actual origin transport failure verified");
 } finally {networkBlocked=false;}
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="COLD-OFFLINE-1")?.quantity),1);
 console.log(name,"offline cold startup, attachment access and durable save passed");
 phase="reminder backup and recovery";
 const reminderBackup=await app(page,a=>a.portableGarageState());
 assert.equal(await app(page,(a,id)=>a.reminderRecords.find(r=>r.id===id).status,reminderId),"resolved");
 assert.equal(await app(page,async(a,b)=>(await window.MotorNoteBackup.inspect(b,a.appSchemaVersion,window.MotorNoteInventoryEngine.audit)).reminderCount,reminderBackup),1);
 assert.equal(await app(page,(a,id)=>a.commitReminderChange("reopen",{id}),reminderId),true);await saved(page);
 const failedChange=await app(page,async(a,id)=>{
  const before=JSON.stringify(a.reminderRecords),save=a.saveToStorage;
  a.saveToStorage=async()=>false;
  try{return {ok:await a.commitReminderChange("resolve",{id}),unchanged:before===JSON.stringify(a.reminderRecords)};}
  finally{a.saveToStorage=save;}
 },reminderId);
 assert.deepEqual(failedChange,{ok:false,unchanged:true});
 assert.equal(await app(page,(a,b)=>a.recoverGarageState(b),reminderBackup),true);await saved(page);
 await page.reload();await saved(page);
 assert.equal(await app(page,(a,id)=>a.reminderRecords.find(r=>r.id===id).status,reminderId),"resolved");
 console.log(name,"offline reminder creation, reload, snooze, resolution, failed-save rollback and portable restore passed");
 phase="specification preview";
 await app(page,a=>{a.activeVehicleId="scion-xb";a.currentTab="profile";});await tab(page,"profile");
 const beforeTabs=context.pages().length;
 const common=page.locator("[data-common-specs]");
 assert.equal(await common.getAttribute("open"),null);
 assert.equal(await page.locator("[data-vehicle-spec-summary]").getAttribute("open"),null);
 await page.getByRole("button",{name:"Service manuals",exact:true}).click();
 const library=page.getByRole("dialog",{name:"Vehicle service manuals"});
 await library.waitFor({state:"visible"});
 assert.match(await library.getByRole("link",{name:"Open Library"}).getAttribute("href"),/#\/veh\/1$/);
 assert.match(await library.getByRole("link",{name:"Repair and Diagnosis"}).getAttribute("href"),/#\/t\/1\/0\/$/);
 await library.getByRole("button",{name:"Close service manuals"}).click();await library.waitFor({state:"hidden"});
 assert.equal(context.pages().length,beforeTabs);
 await common.locator(":scope > summary").click();
 const engine=common.locator("[data-spec-category]").first();
 assert.equal(await engine.getAttribute("open"),null);
 await engine.locator(":scope > summary").click();
 await engine.getByText("Engine oil type",{exact:true}).waitFor({state:"visible"});
 await engine.locator(":scope > summary").click();
 assert.equal(await engine.getAttribute("open"),null);
 await page.locator("[data-spec-reference-chips]").getByRole("button",{name:"Fluids & capacities",exact:true}).click();
 const specDialog=page.getByRole("dialog",{name:"Factory manual specification"});
 await specDialog.waitFor({state:"visible"});
 await page.waitForFunction(()=>document.querySelector(".spec-preview-frame")?.style.visibility==="visible");
 assert.equal(await page.evaluate(()=>document.querySelector(".spec-preview-frame").contentDocument.querySelector("h1").textContent),"Quick Lookups: Fluids");
 assert.equal(context.pages().length,beforeTabs);
 await specDialog.getByRole("button",{name:"Fit to page",exact:true}).click();assert.equal(await specDialog.getByRole("button",{name:"Fit to page",exact:true}).getAttribute("aria-pressed"),"true");
 await specDialog.getByRole("button",{name:"Zoom in",exact:true}).click();assert.ok(parseInt(await specDialog.locator("[data-manual-modal-zoom] output").textContent(),10)>0);
 await specDialog.getByRole("button",{name:"Fit page to width",exact:true}).click();assert.equal(await specDialog.getByRole("button",{name:"Fit page to width",exact:true}).getAttribute("aria-pressed"),"true");
 const box=await specDialog.boundingBox();assert.ok(box.height>=844*.85&&box.width>=390*.9);
 await specDialog.getByRole("button",{name:"Close factory manual"}).click();await specDialog.waitFor({state:"hidden"});await tab(page,"profile");
 await page.locator("[data-spec-reference-chips]").getByRole("button",{name:"Spark plug",exact:true}).click();
 await specDialog.getByRole("alert").waitFor({state:"visible"});
 assert.equal(await page.evaluate(()=>document.querySelector(".spec-preview-frame").style.visibility),"hidden");
 await specDialog.getByRole("button",{name:"Close factory manual"}).click();await specDialog.waitFor({state:"hidden"});await tab(page,"profile");
 assert.equal(await page.locator("[data-spec-reference-chips] button").count(),6);
 assert.equal(await app(page,a=>a.specVal({k:"brakeFluid"})),"DOT 3");
 assert.equal(await app(page,a=>a.specVal({k:"oilType",legacy:"oilType"})),"5W-30");
 await page.getByRole("button",{name:"Quick specs for selected vehicle"}).click();
 const quick=page.getByRole("dialog",{name:"Vehicle quick reference"});
 await quick.waitFor({state:"visible"});await quick.getByText("DOT 3",{exact:true}).waitFor();
 await quick.getByRole("button",{name:"Close ✕"}).click();await quick.waitFor({state:"hidden"});await tab(page,"profile");
 console.log(name,"verified Specs modal opens in place and rejects mismatched documents; quick reference shares safe defaults");

 phase="schema-compatible rollback";
 // Switch the complete independently built static shell on the same origin,
 // including the service worker, CSS and runtime modules, without touching production.
 // This simulates a deployment switch; it is not a Cloudflare traffic rollback.
 const newAttachment=await app(page,async(a,id)=>{
  const p=a.projects.find(x=>x.id===id);
  if(!await a.addProjectAttachments(p,{target:{files:[new File(["rollback bytes"],"rollback.pdf",{type:"application/pdf"})],value:""}}))throw Error("Rollback fixture attachment failed");
  a.toolInventory.push({id:"rollback-tool",name:"Fixture torque wrench",notes:"Recovery test"});
  if(!await a.saveToStorage("Rollback fixture"))throw Error("Rollback fixture save failed");
  const attachment=p.attachments.find(att=>att.name==="rollback.pdf");
  if(!attachment?.storageKey)throw Error("New rollback attachment reference missing");
  const stored=await a.readGarageAttachment(attachment.storageKey);
  if(!stored||await stored.text()!=="rollback bytes")throw Error("New rollback attachment bytes do not match");
  return attachment.storageKey;
 },ids.p);
 await saved(page);
 const snapshot=async()=>app(page,async(a,key)=>{
  const stored=await a.loadGarageState();
  delete stored.savedAt;
  const attachment=await a.readGarageAttachment(key);
  return {stored,bytes:attachment?Array.from(new Uint8Array(await attachment.arrayBuffer())):null};
 },newAttachment);
 const beforeRollback=await snapshot();
 assert.equal(beforeRollback.stored.schemaVersion,9);
 assert.equal(beforeRollback.stored.vehicles.flatMap(v=>v.motorNoteConsumablesV1||[]).length,2,"Both consumable reports must survive rollback");
 assert.equal(beforeRollback.stored.vehicles.flatMap(v=>v.motorNoteRemindersV1||[]).length,1,"Reminder record must survive recovery build round trip");
 assert.ok(beforeRollback.stored.inventoryLedger.length>0);
 assert.equal(beforeRollback.stored.vendorOrders.length,3);
 assert.ok(beforeRollback.stored.toolInventory.some(t=>t.id==="rollback-tool"));
 assert.deepEqual(beforeRollback.bytes,Array.from(Buffer.from("rollback bytes")),"Newly uploaded rollback fixture must have exact committed bytes");
 const prefix="motornote-garage-shell-";
 // The browser predicate is asynchronous (CacheStorage and registration APIs).
 // Resolve it explicitly before deciding whether to continue polling. A
 // Promise itself is truthy, even when its eventual value is false.
 const waitForLifecycle=async(label,predicate,arg)=>{
  const deadline=Date.now()+45000;
  do{
   if(await page.evaluate(predicate,arg)===true)return;
   await new Promise(resolve=>setTimeout(resolve,100));
  }while(Date.now()<deadline);
  const detail=await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration(),c=navigator.serviceWorker.controller;return {controller:c?.state??null,active:r?.active?.state??null,waiting:r?.waiting?.state??null,installing:r?.installing?.state??null,caches:await caches.keys()};});
  throw Error("Timed out waiting for "+label+": "+JSON.stringify(detail));
 };
 // Derive exact cache bytes from each independently built fixture rather than
 // trusting a cache name or the first HTML entry. The generated worker rewrites
 // only the document and module imports; other responses remain byte-identical.
 const expectedPinnedShell=async version=>{
  const dir=version===recoveryShell?rollbackRoot:root,source=await readFile(resolve(dir,"garage-sw.js"),"utf8");
  assert.equal(source.match(/const VERSION = "([a-f0-9]{64})";/)?.[1],version);
  const assets=JSON.parse(source.match(/const ASSETS = (\[[\s\S]*?\]);/)[1]);
  const entrypoints=JSON.parse(source.match(/const MODULE_ENTRYPOINTS = (\[[\s\S]*?\]);/)?.[1]||"[]");
  const imports=JSON.parse(source.match(/const MODULE_IMPORTS = (\{[\s\S]*?\});/)?.[1]||"{}");
  const query="?garage-offline="+version,expected={};
  for(const path of assets){
   let bytes=await readFile(resolve(dir,"."+ (path==="/garage"?"/garage.html":path)));
   if(path==="/garage"){
    let html=bytes.toString("utf8");
    for(const ref of assets.slice(1)){
     if(ref.endsWith(".mjs")){
      if(entrypoints.includes(ref))for(const spec of [ref,"."+ref])html=html.split('import("'+spec+'")').join('import("'+ref+query+'")');
     }else{
      const attr=ref.endsWith(".css")?"href":"src";
      html=html.replace(attr+'="'+ref+'"',attr+'="'+ref+query+'"');
     }
    }
    bytes=Buffer.from(html);
   }else if(Object.hasOwn(imports,path)){
    let module=bytes.toString("utf8");
    for(const dep of imports[path])module=module.replace('"'+ "."+dep+'"','"'+ "."+dep+query+'"');
    bytes=Buffer.from(module);
   }
   expected[path==="/garage"?path:path+query]=createHash("sha256").update(bytes).digest("hex");
  }
  assert.equal(Object.keys(expected).length,assets.length);
  return expected;
 };
 const awaitInstalled=async version=>{
  const expected=await expectedPinnedShell(version);
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();if(!r)throw Error("No Garage registration");await r.update();});
  await waitForLifecycle("installed "+version,async({prefix,version,expected,engine})=>{
   const r=await navigator.serviceWorker.getRegistration(),keys=(await caches.keys()).filter(k=>k.startsWith(prefix)),key=prefix+version;
   if(!keys.includes(key))return false;
   // WebKit can retain a stale state on a waiting ServiceWorker wrapper after
   // moving it out of installing. Accept that state only for a distinct waiting
   // worker on the registered script while the previous controller is active.
   // Exact complete cache verification is required in every case, followed by
   // the unchanged strict activation/claim and cold offline checks.
   const waiting=r?.waiting,controller=navigator.serviceWorker.controller;
   const staleWaiting=engine==="webkit"&&waiting?.state==="installing"&&!r.installing&&
    waiting.scriptURL===location.origin+"/garage-sw.js"&&r.scope===location.origin+"/"&&
    !!controller&&controller===r.active&&controller!==waiting&&controller.state==="activated"&&keys.length===2;
   if(!(waiting?.state==="installed"||staleWaiting||(keys.length===1&&r?.active?.state==="activated")))return false;
   const cache=await caches.open(key),actual=(await cache.keys()).map(request=>request.url).sort();
   const expectedUrls=Object.keys(expected).map(path=>location.origin+path).sort();
   if(actual.length!==expectedUrls.length||actual.some((url,i)=>url!==expectedUrls[i]))return false;
   for(const [path,digest] of Object.entries(expected)){
    const response=await cache.match(location.origin+path);
    if(!response||response.status!==200)return false;
    const bytes=await response.arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    if(hash!==digest)return false;
   }
   if(staleWaiting)console.info("WebKit waiting wrapper stale; complete pinned shell verified before strict activation",version);
   return true;
  },{prefix,version,expected,engine:name});
  console.log(name,"verified complete installed shell cache",version,Object.keys(expected).length,"assets");
 };
 const activate=async(version,url)=>{
  // Release the previous Garage document before observing the replacement.
  // Do not run Garage startup (including another registration/update) until
  // activation has finished. The inert probe shares the origin and scope.
  // Closing the actual page releases WebKit's cached document and frame
  // clients. A same-page about:blank navigation can leave a suspended
  // client in the back/forward cache while clients.claim() is activating.
  // Keep the same browser context, origin, storage and worker registration.
  await page.close();
  page=await context.newPage();
  attachPageDiagnostics(page);attachDialogs(page);
  const probe=await navigate("fresh activation probe",()=>page.goto(origin+"/__garage-activation?version="+version));

  assert.equal(probe?.status(),200,"Activation probe must be served by the fixture");
  const fullyActivated=async({prefix,version})=>{
   const keys=(await caches.keys()).filter(k=>k.startsWith(prefix));
   const registration=await navigator.serviceWorker.getRegistration(),controller=navigator.serviceWorker.controller;
   // Cache cleanup happens during activate, before the lifecycle is complete.
   // Require the document to be controlled by the fully activated registration.
   return !!controller&&controller===registration?.active&&controller.state==="activated"&&!registration.waiting&&!registration.installing&&keys.length===1&&keys[0]===prefix+version;
  };
  await waitForLifecycle("activated on inert probe "+version,fullyActivated,{prefix,version});
  const response=await page.goto(url);
  assert.equal(response?.status(),200,"Garage must load after activation");
  await saved(page);
  await waitForLifecycle("activated Garage controller "+version,fullyActivated,{prefix,version});
 };
 const checkOfflineShell=async(version,url)=>{
  // Use a previously unvisited URL to rule out WebKit's reuse of the online navigation.
  const cold=new URL(url);
  cold.searchParams.set("offline-probe",version);
  const blockedStart=blockedPaths.length;
  // Activation already released the previous document. Navigate from the
  // verified controller to a never-visited URL without another blank round-trip.
  // Earlier cold-start checks still exercise blank-to-offline navigation.
  networkBlocked=true;
  try{
   await assert.rejects(fetch(origin+"/garage",{cache:"no-store"}));
   const response=await page.goto(cold.href);assert.equal(response?.status(),200);await saved(page);
   const diagnostic=await page.evaluate(async()=>({
    pinned:[...document.querySelectorAll('script[src],link[rel="stylesheet"][href]')].map(el=>new URL(el.src||el.href,location.href).searchParams.get("garage-offline")),
    caches:(await caches.keys()).filter(k=>k.startsWith("motornote-garage-shell-")),
    controlled:!!navigator.serviceWorker.controller,
    activeController:await (async()=>{const r=await navigator.serviceWorker.getRegistration(),c=navigator.serviceWorker.controller;return !!c&&c===r?.active&&c.state==="activated"&&!r.waiting&&!r.installing})(),
    url:location.href
   }));
   const attempted=blockedPaths.slice(blockedStart);
   console.log(name,"offline recovery probe",JSON.stringify({expected:version,...diagnostic,attempted}));
   assert.ok(attempted.includes(cold.pathname+cold.search),"Fresh offline navigation must attempt the blocked origin");
   assert.equal(diagnostic.controlled,true);
   assert.equal(diagnostic.activeController,true,"Offline probe must use the fully activated controller");
   assert.deepEqual(diagnostic.caches,[prefix+version]);
   const expectedAssets=version===recoveryShell?12:16;
   assert.equal(diagnostic.pinned.length,expectedAssets);
   assert.deepEqual(diagnostic.pinned,Array(expectedAssets).fill(version),"Offline resources must all use the selected build");
   if(name==="chromium")assert.equal(response.fromServiceWorker(),true);
   if(version===currentShell){
    assert.equal(await page.evaluate(()=>document.querySelector('meta[name="motornote-shell-build"]')?.content),version,"Offline document preserves the exact loaded shell identity");
    const graph=["garage-live-document-adapter","garage-live-document-storage","garage-document-vault","garage-sync-document-codec","garage-sync-attachments"];
    const pinnedModules=await page.evaluate(async({cache,version,graph})=>{
     const c=await caches.open(cache),urls=(await c.keys()).map(request=>new URL(request.url));
     return graph.filter(name=>urls.some(url=>url.pathname==="/"+name+".mjs"&&url.search==="?garage-offline="+version));
    },{cache:prefix+version,version,graph});
    assert.deepEqual(pinnedModules,graph,"Cold startup must have one pinned offline document module graph");
    assert.ok(!attempted.some(path=>graph.some(name=>path.startsWith("/"+name+".mjs"))),"Offline document startup must not reach the origin for any adapter dependency");
   }
   assert.deepEqual(await snapshot(),beforeRollback,"Offline startup must preserve the full V9 state");
  }finally{networkBlocked=false;}
 };
 try{
  rollbackMode=true;
  const url=origin+"/garage?recovery-fixture=1#specs";
  const response=await page.goto(url);
  assert.equal(response?.headers()["x-test-recovery-commit"],rollbackCommit,"Must actually load pinned V9 recovery HTML");
  await saved(page);
  assert.equal(await page.locator("[data-common-specs]").count(),0);
  assert.deepEqual(await snapshot(),beforeRollback,"Recovery build startup save must preserve every collection and attachment byte");
  assert.equal(await app(page,a=>window.MotorNoteInventoryEngine.audit(a.inventoryLedger,a.inventory).length),0);
  await awaitInstalled(recoveryShell);await activate(recoveryShell,url);
  await checkOfflineShell(recoveryShell,url);
 }finally{rollbackMode=false;}
 const currentUrl=origin+"/garage?recovery-fixture=return#specs";
 const returnResponse=await navigate("return from recovery build",()=>page.goto(currentUrl));
 assert.equal(returnResponse?.status(),200,"Return navigation must load a successful document");
 assert.equal(returnResponse?.headers()["x-test-recovery-commit"],undefined,"Return must not load recovery fixture");
 await saved(page);await tab(page,"profile");
 await awaitInstalled(currentShell);await activate(currentShell,currentUrl);
 assert.equal(await page.locator("[data-common-specs]").count(),1);
 assert.deepEqual(await snapshot(),beforeRollback,"Returning to current release must preserve the V9 data");
 await checkOfflineShell(currentShell,currentUrl);
 console.log(name,"same-origin V9 full asset and offline shell rollback and return preserved all persisted collections and attachment bytes");
 console.log(name,"navigation retry summary",JSON.stringify(navigationRetries));

 phase="component inventory conversion";
 await app(page,async a=>{a.currentTab="inventory";a.inventoryView="stock";a.openNewPartModal();Object.assign(a.newPartForm,{description:"Fixture upstream downstream oxygen sensor set",partNumber:"KIT-FIXTURE",vendor:"Fixture",quantity:1,unitCost:67.99,vehicleCompatibility:"Universal"});if(!await a.saveNewPart())throw Error(a.inventoryError||"Fixture kit save failed");});
 await tab(page,"inventory");
 const beforeSplit=await app(page,a=>({orders:JSON.stringify(a.vendorOrders),kitId:a.inventory.find(p=>p.partNumber==="KIT-FIXTURE").id}));
 await app(page,(a,id)=>a.openEditPartModal(a.inventory.find(p=>p.id===id)),beforeSplit.kitId);
 await page.getByRole("group",{name:"Inventory item sections"}).getByRole("button",{name:"Records",exact:true}).click();
 await page.getByRole("button",{name:"Split into components",exact:true}).click();
 const splitPanel=page.getByRole("region",{name:"Split set into components"});
 await splitPanel.waitFor({state:"visible"});
 await splitPanel.getByRole("button",{name:"Allocate equally per physical part",exact:true}).click();
 await splitPanel.getByText("Remaining allocation",{exact:true}).waitFor({state:"visible"});
 await splitPanel.getByRole("textbox",{name:"Reason",exact:true}).fill("Confirmed physical contents");
 await splitPanel.getByRole("checkbox").check();
 await splitPanel.getByRole("button",{name:"Confirm component conversion",exact:true}).click();
 await splitPanel.waitFor({state:"hidden"});await saved(page);
 const componentSnapshot=()=>app(page,(a,id)=>({orders:JSON.stringify(a.vendorOrders),parent:a.inventory.find(p=>p.id===id),children:a.inventory.filter(p=>p.componentSource?.parentId===id),ledger:a.inventoryLedger.filter(e=>e.reference?.action==="component-split"),issues:window.MotorNoteInventoryEngine.audit(a.inventoryLedger,a.inventory)}),beforeSplit.kitId);
 const converted=await componentSnapshot();assert.equal(converted.orders,beforeSplit.orders);assert.equal(converted.parent.quantity,0);assert.deepEqual(converted.children.map(p=>[p.quantity,p.unitCost]),[[1,34],[1,33.99]]);assert.equal(converted.ledger.length,3);assert.deepEqual(converted.issues,[]);
 await page.reload();await saved(page);assert.deepEqual(await componentSnapshot(),converted,"Set component stock and source references persist after reload");
 console.log(name,"component conversion preserves purchase history, allocates exact cents and persists");

 await app(page,a=>{a.currentTab="inventory";a.inventoryView="stock";a.inventorySearch="";});await tab(page,"inventory");
 const setCard=page.locator("[data-component-set]").filter({hasText:"Fixture upstream downstream oxygen sensor set"});
 await setCard.waitFor({state:"visible"});assert.equal(await setCard.count(),1);assert.equal(await setCard.locator("summary").getByText("2 available · 2 on hand",{exact:true}).isVisible(),true);
 await setCard.locator("summary").click();
 assert.equal(await setCard.locator("[data-component-child]").count(),2);assert.equal(await setCard.getByText("Upstream air/fuel ratio sensor",{exact:true}).isVisible(),true);
 assert.equal(await page.locator("[data-component-child]").count(),2);
 await page.getByRole("textbox",{name:"Search inventory",exact:true}).fill("Downstream oxygen sensor");
 assert.equal(await setCard.getByText("Downstream oxygen sensor",{exact:true}).isVisible(),true);
 console.log(name,"nested set cards retain component search and aggregated balances");

 {
 phase="universal product specification import";
 const productText=["Manufacturer: Fixture Brake","Brand: Fixture","Manufacturer Part Number: SPEC-FIXTURE","Item model number: SPEC-FIXTURE","Position: Rear","ASIN: B000TEST01"].join("\n");
 const beforeSpecs=await app(page,a=>JSON.stringify({inventory:a.inventory,orders:a.vendorOrders,ledger:a.inventoryLedger,projects:a.projects}));
 await app(page,a=>{a.modals.captureMenu=true;});
 const captureMenu=page.getByRole("dialog",{name:"Capture menu",exact:true});
 await captureMenu.getByText("Universal import",{exact:true}).click();
 await captureMenu.getByText("Manual import options",{exact:true}).click();
 await chooseModal(captureMenu.locator('select[x-model="intakeType"]'),"part");
 await captureMenu.getByRole("textbox",{name:"Document text",exact:true}).fill(productText);
 await captureMenu.getByRole("button",{name:"Review import →",exact:true}).click();
 const specPanel=page.locator("[data-amazon-spec-import]");
 await specPanel.getByText("Fixture SPEC-FIXTURE",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,orders:a.vendorOrders,ledger:a.inventoryLedger,projects:a.projects})),beforeSpecs,"Review must not commit");
 await specPanel.getByRole("button",{name:"Save reference-only part",exact:true}).click();await saved(page);
 const partInfo=()=>app(page,a=>{const p=a.inventory.find(x=>x.partNumber==="SPEC-FIXTURE");return {count:a.inventory.filter(x=>x.partNumber==="SPEC-FIXTURE").length,quantity:p?.quantity,cost:p?.unitCost,fitment:p?.vehicleCompatibility,asin:p?.productSpec?.asin,id:p?.id};});
 const imported=await partInfo();
 assert.equal(imported.count,1);assert.equal(imported.quantity,0);assert.equal(imported.cost,0);assert.equal(imported.fitment,"");assert.equal(imported.asin,"B000TEST01");
 await page.reload();await saved(page);assert.deepEqual(await partInfo(),imported);
 assert.ok(await app(page,a=>a.searchGarageRecords("B000TEST01").some(x=>x.target.stockId===a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE")?.id)));
 await app(page,a=>{a.currentTab="inventory";a.openNewPartModal();a.amazonSpecPaste="Manufacturer: Fixture Brake\nManufacturer Part Number: SPEC-FIXTURE\nASIN: B000TEST01";a.amazonSpecOpen=true;a.parseAmazonSpec();});
 await specPanel.getByRole("button",{name:/Use existing part:/}).click();
 await specPanel.getByRole("button",{name:"Save specifications to this part",exact:true}).click();await saved(page);
 assert.deepEqual(await partInfo(),imported,"Existing metadata import must not duplicate inventory");
 await app(page,a=>{a.modals.newPart=false;});
 console.log(name,"universal import review, zero-stock reference, duplicate matching and reload/search passed");
 await app(page,a=>{a.currentTab="inventory";a.openNewPartModal();a.amazonSpecOpen=true;});
 await specPanel.getByRole("textbox",{name:"Product source link",exact:true}).fill("https://manufacturer.example/spec-fixture");
 await specPanel.getByRole("textbox",{name:"Product title",exact:true}).fill("Fixture manufacturer specifications");
 await specPanel.getByRole("textbox",{name:"Product specifications",exact:true}).fill("Brand: Fixture\nMPN: SPEC-FIXTURE\nMaterial: Fixture alloy\nThickness: 5 mm");
 await specPanel.getByRole("button",{name:"Review specifications",exact:true}).click();
 await specPanel.getByText("5 mm",{exact:true}).waitFor({state:"visible"});
 await specPanel.getByRole("button",{name:/Use existing part:/}).click();
 await specPanel.getByRole("button",{name:"Save specifications to this part",exact:true}).click();await saved(page);
 assert.deepEqual(await partInfo(),imported);
 const savedPublic=page.locator("[data-saved-public-product]:visible");
 await savedPublic.getByText("Fixture manufacturer specifications",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE").publicProductSpecs[0].sourceUrl),"https://manufacturer.example/spec-fixture");
 const publicUrl="https://www.powerstop.com/product/spec-fixture";

 await app(page,a=>{a.setInventoryEditorTab("product");a.amazonSpecOpen=true;});
 await specPanel.getByRole("textbox",{name:"Product source link",exact:true}).fill(publicUrl);
 await specPanel.getByRole("button",{name:"Retrieve product details",exact:true}).click();
 await specPanel.getByText("42 mm",{exact:true}).first().waitFor({state:"visible"});
 await specPanel.getByRole("button",{name:"Save specifications to this part",exact:true}).click();await saved(page);
 assert.deepEqual(await partInfo(),imported);
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE").publicProductSpecs.length),2);
 await app(page,a=>{a.modals.newPart=false;});
 console.log(name,"generic pasted and retrieved specifications preserve existing quantity and cost");
 await app(page,a=>{a.currentTab="inventory";a.openNewPartModal();a.amazonSpecOpen=true;});
 const beforeAmazonClue=await app(page,a=>JSON.stringify({inventory:a.inventory,orders:a.vendorOrders,ledger:a.inventoryLedger,projects:a.projects}));
 const rawAmazonClue="https://www.amazon.com/NGK-Spark-Plug-BKR5EYA-Set/dp/B00M5ESME0/ref=mp_s_a_1_1?keywords=unrelated";
 await specPanel.getByRole("textbox",{name:"Product source link",exact:true}).fill(rawAmazonClue);
 await specPanel.getByRole("textbox",{name:"Product specifications",exact:true}).fill("Brand: NGK");
 await specPanel.getByRole("button",{name:"Retrieve product details",exact:true}).click();
 await specPanel.getByText(/URL wording \(unverified\): NGK Spark Plug BKR5EYA Set/).waitFor({state:"visible"});
 assert.equal(await specPanel.getByRole("textbox",{name:"Product source link",exact:true}).inputValue(),"https://www.amazon.com/dp/B00M5ESME0");
 assert.equal(await specPanel.getByRole("textbox",{name:"Product title",exact:true}).inputValue(),"NGK Spark Plug BKR5EYA Set");
 assert.equal(await specPanel.getByRole("textbox",{name:"Product specifications",exact:true}).inputValue(),"Brand: NGK");
 await specPanel.getByRole("textbox",{name:"Product title",exact:true}).fill("My observed title");
 await specPanel.getByRole("textbox",{name:"Product source link",exact:true}).fill(rawAmazonClue);
 await specPanel.getByRole("button",{name:"Retrieve product details",exact:true}).click();
 assert.equal(await specPanel.getByRole("textbox",{name:"Product title",exact:true}).inputValue(),"My observed title");
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,orders:a.vendorOrders,ledger:a.inventoryLedger,projects:a.projects})),beforeAmazonClue);
 await app(page,a=>{a.modals.newPart=false;});

 phase="unified part identification source chooser";
 await app(page,a=>{a.currentTab="inventory";a.openNewPartModal();});
 const partChooser=page.getByRole("group",{name:"Part identification methods",exact:true}),partDialog=page.getByRole("dialog",{name:"Inventory item",exact:true}),partStock=partDialog.locator('[data-inventory-section="stock"]');
 await partChooser.waitFor({state:"visible"});assert.equal(await partStock.isVisible(),false);
 await partChooser.getByRole("button",{name:"Enter manually",exact:true}).click();await partStock.waitFor({state:"visible"});
 await partDialog.getByRole("button",{name:"Change method",exact:true}).click();
 await partChooser.getByRole("button",{name:"Scan barcode",exact:true}).click();
 await partDialog.getByRole("region",{name:"Inventory barcode",exact:true}).waitFor({state:"visible"});
 await partDialog.getByRole("button",{name:"Change method",exact:true}).click();
 await partChooser.getByRole("button",{name:"Product link / specs",exact:true}).click();
 await specPanel.getByRole("textbox",{name:"Product source link",exact:true}).waitFor({state:"visible"});
 await partDialog.getByRole("button",{name:"Change method",exact:true}).click();
 await partChooser.getByRole("button",{name:"Photo / datasheet",exact:true}).click();
 const specFile=specPanel.locator("[data-part-spec-file]");
 assert.equal(await specFile.getByLabel("Take specification photo",{exact:true}).getAttribute("capture"),"environment");
 assert.equal(await specFile.getByLabel("Choose specification photo",{exact:true}).getAttribute("capture"),null);
 const rawSpec="Brand: Fixture\nMPN: SPEC-FIXTURE\nMaterial: Steel\nLength: 18 mm";
 const beforeFile=await app(page,a=>JSON.stringify({inventory:a.inventory,docs:a.sourceDocuments,ledger:a.inventoryLedger}));
 await specFile.getByLabel("Choose specification datasheet",{exact:true}).setInputFiles({name:"fixture-datasheet.txt",mimeType:"text/plain",buffer:Buffer.from(rawSpec)});
 await specFile.getByText("fixture-datasheet.txt",{exact:true}).waitFor({state:"visible"});
 assert.equal(await specPanel.getByRole("textbox",{name:"Product specifications",exact:true}).inputValue(),rawSpec);
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,docs:a.sourceDocuments,ledger:a.inventoryLedger})),beforeFile,"File reading must not commit records");
 await specPanel.getByRole("textbox",{name:"Product title",exact:true}).fill("Fixture datasheet");
 await specPanel.getByRole("button",{name:"Review specifications",exact:true}).click();
 await specPanel.getByText("18 mm",{exact:true}).waitFor({state:"visible"});
 await specPanel.getByRole("button",{name:/Use existing part:/}).click();
 await specPanel.getByRole("button",{name:"Save specifications to this part",exact:true}).click();await saved(page);
 assert.deepEqual(await partInfo(),imported);
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>{const p=a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE");return p.publicProductSpecs.length===3&&a.sourceDocuments.some(d=>d.source?.name==="fixture-datasheet.txt"&&d.source.base64&&d.links.some(l=>l.kind==="part"&&String(l.id)===String(p.id)));}),true);
 await app(page,a=>{a.modals.newPart=false;});
 console.log(name,"unified part method chooser and original datasheet persistence passed");
 phase="photo label identity without barcode";
 await app(page,a=>{a.currentTab="inventory";a.openNewPartModal();});
 await partChooser.getByRole("button",{name:"Photo / datasheet",exact:true}).click();
 await app(page,a=>{const c=window.MotorNoteCapture,old=c.extractProductLabelText;c.extractProductLabelText=async()=>{c.extractProductLabelText=old;return {text:"Brand: Fixture Oils\nFULL SYNTHETIC\nSAE OW-20\nMOTOR OIL\n5 US OT (4.73 L / 1.25°GAL)\ndexos\"1\nGM APPROVED-GEN 3",passes:5};};});
 await specFile.getByLabel("Choose specification photo",{exact:true}).setInputFiles({name:"fixture-oil-label.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkS0AAAAASUVORK5CYII=","base64")});
 await specPanel.getByText("0W-20",{exact:true}).waitFor({state:"visible"});
 const saveLabel=specPanel.getByRole("button",{name:"Save reference-only part",exact:true});
 assert.equal(await saveLabel.isEnabled(),false);
 await specPanel.getByRole("checkbox",{name:/I confirm the brand, formulation/}).check();
 await saveLabel.click();await saved(page);
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>{const p=a.inventory.find(p=>p.description.includes("Fixture Oils")&&p.description.includes("0W-20"));return !!p&&p.quantity===0&&p.unitCost===0&&p.barcode===""&&p.partNumber===""&&p.inventoryClass==="consumable"&&p.packageMeasure.amount===5&&a.sourceDocuments.some(d=>d.source?.name==="fixture-oil-label.png"&&d.links.some(l=>l.kind==="part"&&String(l.id)===String(p.id)));}),true);
 await app(page,a=>{a.modals.newPart=false;});
 console.log(name,"photo label review, no fabricated identity, zero-stock consumable, package volume and original photo persisted");
 phase="noisy coolant label review";
 await app(page,a=>{a.currentTab="inventory";a.openNewPartModal();});
 await partChooser.getByRole("button",{name:"Photo / datasheet",exact:true}).click();
 await specFile.getByRole("checkbox",{name:"Detailed photo scan (all 7 passes)",exact:true}).check();
 await app(page,a=>{const c=window.MotorNoteCapture,old=c.extractProductLabelText;c.extractProductLabelText=async(_file,_progress,options)=>{c.extractProductLabelText=old;if(!options?.detailed)throw Error("Detailed scan was not requested");return {text:"\"= HONDA' | HYUNDAY | NISSAN | SUBARU\nSEE BACKFOR ROOT DETALS\nEREX\nASIAN VEHICLE\nPree\nOLANT\nDILUTED ANTIER\nB1 canon (3.78L)\n* HONDA'| HYUNDAI | NISSAN | SUBARU |\n»\\Y/ Valvoline\nASIAN VEHICLE —\nANTIFREEZE AER 50/50\ncootmnr + () [EREED\nB1GAUON (378) wwe\nTEREX\nASIAN VEHICLE\nREAD BACK PANE\n50/50\nDO NOT ADD\n\"= HONDA AHR [NEA | SUBARU\nBACK FOR ADDITIONAL DETALS\nIER\n+7 valvoline\nASIAN VEHICLE\nBORATE FREE FORMULA\nPREDILUTED A\nNTIF\nOLANT\nB1 cao (3.78L)\nHONDA | HYUNDAI | NISSAN | SUBARU\n| Valvoline\nBR GALLON (3781)\n| ASIAN VEHICLE —\ni ANTIFREEZE fg 50/50 ee\n$1 COOLANT pred Hh",passes:7};};});
 await specFile.getByLabel("Choose specification photo",{exact:true}).setInputFiles({name:"fixture-coolant-label.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGOUDDjBwMDAxMDAwMDAAAANxwE1L2upOAAAAABJRU5ErkJggg==","base64")});
 await specPanel.getByText("50/50 prediluted",{exact:true}).waitFor({state:"visible"});
 await specPanel.getByText("1 US gal / 3.78 L",{exact:true}).waitFor({state:"visible"});
 assert.equal(await saveLabel.isEnabled(),false);
 await specPanel.getByRole("checkbox",{name:/I confirm the brand, exact product variant/}).check();
 await saveLabel.click();await saved(page);await page.reload();await saved(page);
 assert.equal(await app(page,a=>{const p=a.inventory.find(p=>p.description.includes("ZEREX Asian Vehicle"));return !!p&&p.quantity===0&&p.unitCost===0&&p.barcode===""&&p.partNumber===""&&p.vehicleCompatibility===""&&p.consumableCategory==="coolant"&&p.packageMeasure.amount===1&&p.packageMeasure.unit==="gal"&&a.sourceDocuments.some(d=>d.source?.name==="fixture-coolant-label.png"&&d.links.some(l=>l.kind==="part"&&String(l.id)===String(p.id)));}),true);
 await app(page,a=>{a.modals.newPart=false;});
 console.log(name,"noisy coolant label structured review, original photo and unverified fitment persisted");
 phase="rear label barcode identity without package capacity";
 await app(page,a=>{a.currentTab="inventory";a.openNewPartModal();});
 await partChooser.getByRole("button",{name:"Photo / datasheet",exact:true}).click();
 await app(page,a=>{const c=window.MotorNoteCapture,old=c.extractProductLabelText;c.extractProductLabelText=async(_file,_progress,options)=>{c.extractProductLabelText=old;if(options?.detailed)throw Error("Quick scan is no longer the default");return {text:"ZEREX by Valvoline\nASIAN VEHICLE ANTIFREEZE COOLANT 50/50\nHonda Subaru\nPART NO: 861398",barcode:"074130017573",passes:3,earlyStop:true};};});
 await specFile.getByLabel("Choose specification photo",{exact:true}).setInputFiles({name:"fixture-rear-label.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAAF0lEQVR4nGPUCNjHwMDAwMDAxAADCBYAIcoBPKnMAoIAAAAASUVORK5CYII=","base64")});
 await specPanel.getByText("GTIN: 074130017573",{exact:true}).waitFor({state:"visible"});

 await specFile.getByRole("status").filter({hasText:/Quick scan complete · 3 of 7 passes/}).waitFor({state:"visible"});
 const uploadedLabel=specPanel.getByRole("img",{name:"Uploaded product label"});
 await uploadedLabel.waitFor({state:"visible"});
 assert.match(await uploadedLabel.getAttribute("src"),/^data:image\/png;base64,/);
 assert.equal(await saveLabel.isEnabled(),false);
 await specPanel.getByRole("checkbox",{name:/I confirm this product and the identifier/}).check();
 assert.equal(await saveLabel.isEnabled(),true);
 await saveLabel.click();await saved(page);await page.reload();await saved(page);
 assert.equal(await app(page,a=>{const p=a.inventory.find(p=>p.barcode==="074130017573");return !!p&&p.partNumber==="861398"&&p.quantity===0&&p.unitCost===0&&p.vehicleCompatibility===""&&p.consumableCategory==="coolant"&&!p.packageMeasure&&a.sourceDocuments.some(d=>d.source?.name==="fixture-rear-label.png"&&d.links.some(l=>l.kind==="part"&&String(l.id)===String(p.id)));}),true);
 await app(page,a=>{a.modals.newPart=false;});
 console.log(name,"rear label identifiers unlock confirmed reference save without inventing package volume");
 phase="inventory command cards and mobile actions";
 await app(page,a=>{a.currentTab="inventory";a.inventoryView="stock";a.inventoryArchiveFilter="active";a.inventorySearch="074130017573";a.inventoryCardLayout="cards";});
 const invTab=page.locator('[data-garage-tab="inventory"]');
 const rearCard=invTab.locator('[data-inventory-card]').filter({hasText:"ZEREX Asian Vehicle"});
 await rearCard.waitFor({state:"visible"});
 await rearCard.getByRole("img",{name:"Product photo"}).waitFor({state:"visible"});
 const beforeCard=await app(page,a=>{const p=a.inventory.find(p=>p.barcode==="074130017573");return {id:p.id,quantity:p.quantity,ledger:a.inventoryLedger.length};});
 const previousViewport=page.viewportSize();
 try{for(const width of [320,390,1024]){
  await page.setViewportSize({width,height:844});
  const geom=await rearCard.evaluate(card=>{const r=card.getBoundingClientRect(),buttons=[...card.querySelectorAll("button")].filter(b=>b.getClientRects().length);return {fits:r.left>=-1&&r.right<=innerWidth+1,overflow:card.scrollWidth-card.clientWidth,tappable:buttons.every(b=>b.getBoundingClientRect().height>=44)};});
  assert.equal(geom.fits,true);assert.ok(geom.overflow<=1);assert.equal(geom.tappable,true);
 }}finally{await page.setViewportSize(previousViewport);}
 const layouts=invTab.getByRole("group",{name:"Inventory presentation"});
 await layouts.getByRole("button",{name:"Compact",exact:true}).click();
 const compactRear=invTab.locator('[data-compact-inventory-card]').filter({hasText:"ZEREX Asian Vehicle"});
 await compactRear.waitFor({state:"visible"});await compactRear.getByRole("img",{name:"Product photo"}).waitFor({state:"visible"});
 await rearCard.waitFor({state:"hidden"});
 try{for(const [width,columns] of [[320,2],[390,2],[1024,4]]){
  await page.setViewportSize({width,height:844});
  const g=await compactRear.evaluate(button=>{const r=button.getBoundingClientRect(),photo=button.querySelector(".mn-compact-image").getBoundingClientRect(),grid=button.closest(".mn-inventory-rows");return {fits:r.left>=-1&&r.right<=innerWidth+1,overflow:button.scrollWidth-button.clientWidth,square:Math.abs(photo.width-photo.height)<=1,columns:getComputedStyle(grid).gridTemplateColumns.split(" ").length,hasNestedControls:!!button.querySelector("button,input,select")};});
  assert.equal(g.fits,true);assert.ok(g.overflow<=1);assert.equal(g.square,true);assert.equal(g.columns,columns);assert.equal(g.hasNestedControls,false);
 }}finally{await page.setViewportSize(previousViewport);}
 await compactRear.click();const compactDetail=page.getByRole("dialog",{name:"Inventory item",exact:true});
 await compactDetail.waitFor({state:"visible"});assert.equal(await app(page,a=>a.editingInventoryId),beforeCard.id);
 await compactDetail.getByRole("button",{name:"Stock & Storage",exact:false}).click();
 await compactDetail.locator("[data-compact-consumable-controls]").waitFor({state:"visible"});
 await compactDetail.getByRole("button",{name:"‹ Item overview"}).click();
 await compactDetail.getByRole("region",{name:"Inventory detail menu"}).waitFor({state:"visible"});
 assert.equal(await compactDetail.getByRole("button",{name:"Reserve",exact:true}).isDisabled(),true);
 await compactDetail.getByRole("button",{name:"Receive",exact:true}).click();
 await invTab.getByRole("region",{name:"Purchase recording mode"}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.vendorDraft.lines[0].inventoryId),beforeCard.id);
 assert.deepEqual(await app(page,a=>{const p=a.inventory.find(p=>p.barcode==="074130017573");return {id:p.id,quantity:p.quantity,ledger:a.inventoryLedger.length};}),beforeCard);
 await app(page,a=>{a.vendorDraft=null;a.inventoryView="stock";a.inventorySearch="Fixture upstream downstream oxygen sensor set";});
 const compactSet=invTab.getByRole("button",{name:/Open component set:.*Fixture upstream downstream oxygen sensor set/});
 await compactSet.waitFor({state:"visible"});await compactSet.click();
 const compactSetDialog=page.getByRole("dialog",{name:"Inventory component set"});await compactSetDialog.waitFor({state:"visible"});
 assert.equal(await compactSetDialog.locator("[data-compact-component-child]").count(),2);
 await compactSetDialog.getByRole("button",{name:"Close",exact:true}).click();await compactSetDialog.waitFor({state:"hidden"});
 await app(page,a=>{const row=a.inventoryVisibleStock.find(r=>r.isSet&&String(r.item.description).includes("Fixture upstream downstream oxygen sensor set"));if(!row)throw Error("Set fixture missing");a.focusGarageSearchTarget("set:"+row.item.id);});
 await compactSetDialog.waitFor({state:"visible"});await compactSetDialog.getByRole("button",{name:"Close",exact:true}).click();
 await app(page,a=>{a.inventorySearch="074130017573";});
 await layouts.getByRole("button",{name:"Cards",exact:true}).click();
 await rearCard.getByRole("img",{name:"Product photo"}).waitFor({state:"visible"});
 await rearCard.getByRole("button",{name:/Open inventory details:/}).click();
 await page.getByRole("dialog",{name:"Inventory item",exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.editingInventoryId),beforeCard.id);
 await app(page,a=>{a.modals.newPart=false;});
 await rearCard.getByRole("button",{name:"Receive",exact:true}).click();
 await invTab.getByRole("region",{name:"Purchase recording mode"}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.vendorDraft.lines[0].inventoryId),beforeCard.id);
 assert.deepEqual(await app(page,a=>{const p=a.inventory.find(p=>p.barcode==="074130017573");return {id:p.id,quantity:p.quantity,ledger:a.inventoryLedger.length};}),beforeCard);
 await app(page,a=>{a.vendorDraft=null;a.inventoryView="stock";a.inventorySearch="";});
 const useCandidate=await app(page,a=>a.inventoryVisibleStock.find(r=>!r.archived&&!r.isSet&&r.item.inventoryClass!=="consumable"&&r.available>0)?.item.id);
 assert.ok(useCandidate!=null,"Expected an existing available non-consumable stock fixture");
 const useCard=invTab.locator('[data-inventory-card-id="'+useCandidate+'"]');
 await useCard.getByRole("button",{name:"Reserve",exact:true}).click();
 const reserveDialog=page.getByRole("dialog",{name:"Assign inventory to project"});await reserveDialog.waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.inventoryProjectDraft.reserve),true);
 await reserveDialog.getByRole("button",{name:"Exit"}).click();await reserveDialog.waitFor({state:"hidden"});
 await useCard.getByRole("button",{name:"Use",exact:true}).click();
 assert.equal(await app(page,a=>a.modals.usage&&a.usageDraft.locked&&String(a.usageDraft.id)===String(a.inventory.find(p=>String(p.id)===String(a.usageDraft.id))?.id)),true);
 await app(page,a=>{a.modals.usage=false;});
 console.log(name,"inventory image cards, barcode search, compact layout, 320/390/1024px buttons and linked purchase routing passed");






 await app(page,a=>{a.currentTab="inventory";a.inventoryView="stock";a.inventoryArchiveFilter="active";a.inventorySearch="";a.openEditPartModal(a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE"));});
 await page.getByRole("group",{name:"Inventory item sections"}).getByRole("button",{name:"Records",exact:true}).click();
 await page.getByRole("button",{name:"Archive reference part",exact:true}).click();await saved(page);
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE").manualArchive),true);
 assert.equal(await app(page,a=>a.inventoryVisibleStock.some(r=>r.item.partNumber==="SPEC-FIXTURE")),false);
 await page.reload();await saved(page);
 await app(page,a=>{a.currentTab="inventory";a.inventoryView="stock";a.inventoryArchiveFilter="archive";a.inventorySearch="";});
 assert.equal(await app(page,a=>a.inventoryVisibleStock.some(r=>r.item.partNumber==="SPEC-FIXTURE"&&r.archived)),true);
 await app(page,a=>a.openEditPartModal(a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE")));
 await page.getByRole("group",{name:"Inventory item sections"}).getByRole("button",{name:"Records",exact:true}).click();
 await page.getByRole("button",{name:"Restore to active inventory",exact:true}).click();await saved(page);
 assert.deepEqual(await partInfo(),imported,"Manual archive and restore must preserve identity, stock and specifications");
 assert.equal(await app(page,a=>!!a.inventory.find(p=>p.partNumber==="SPEC-FIXTURE").manualArchive),false);
 await app(page,a=>{a.inventoryArchiveFilter="active";});
 console.log(name,"reference archive and restore persist without stock changes");

 }





 {
 phase="parse-first multi-record document transaction";
 const invoice=["Vendor: Fixture supplier","Order Number: V26-INVOICE-001","Order Date: 2026-11-28","Vehicle: Scion xB","Mileage: 219000","Service performed: Fixture brake service V26","Product: Fixture V26 brake shoe","Part Number: V26-SHOE","Quantity: 1","Unit Price: $40.00","Product: Fixture V26 fluid","Part Number: V26-FLUID","Quantity: 1","Unit Price: $10.00","Subtotal: $50.00","Tax: $0.00","Total: $50.00"].join("\n");
 const state=()=>app(page,a=>JSON.stringify({stock:a.inventory,orders:a.vendorOrders,logs:a.logs,docs:a.sourceDocuments,ledger:a.inventoryLedger}));
 const before=await state();
 await app(page,a=>{a.modals.captureMenu=true;});
 const menu=page.getByRole("dialog",{name:"Capture menu",exact:true});
 await menu.getByText("Universal import",{exact:true}).click();
 await menu.getByRole("button",{name:"Paste text",exact:true}).click();
 await menu.getByRole("textbox",{name:"Document text",exact:true}).fill(invoice);
 await menu.getByRole("button",{name:"Parse document →",exact:true}).click();
 const review=menu.locator("[data-universal-review]");
 await review.getByText("Fixture V26 brake shoe",{exact:true}).waitFor({state:"visible"});
 assert.equal(await state(),before,"Parsing must not mutate records");
 await app(page,a=>{const d=a.documentReview;d.purchase=true;d.items[0].purchase=true;d.items[0].part=true;d.serviceSelected=true;d.service.vehicleId=String(a.vehicles.find(v=>/scion/i.test(v.name)).id);d.service.confirmed=true;});
 const failed=await app(page,async a=>{const save=a.saveToStorage;a.saveToStorage=async()=>false;try{return await a.commitUniversalDocument();}finally{a.saveToStorage=save;}});
 assert.equal(failed,false);assert.equal(await state(),before,"All selected changes roll back on failed save");
 await review.getByRole("button",{name:"Save selected records",exact:true}).click();await saved(page);
 const result=await app(page,a=>{const doc=a.sourceDocuments.find(d=>d.invoice?.orderNumber==="V26-INVOICE-001"),order=a.vendorOrders.find(o=>o.sourceDocumentId===doc?.id),log=a.logs.find(l=>l.sourceDocumentId===doc?.id),part=a.inventory.find(p=>p.partNumber==="V26-SHOE");return {doc,order,log,part,excluded:a.inventory.some(p=>p.partNumber==="V26-FLUID")};});
 assert.equal(result.doc.links.length,3);assert.equal(result.doc.text,invoice);assert.equal(result.order.lines.length,1);assert.equal(result.order.lines[0].receivedQuantity,0);assert.equal(result.part.quantity,0);assert.equal(result.part.unitCost,0);assert.equal(result.log.cost,null);assert.equal(result.excluded,false);
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>a.sourceDocuments.some(d=>d.invoice?.orderNumber==="V26-INVOICE-001")),true);
 const duplicateBefore=await state();
 const duplicate=await app(page,async(a,text)=>{a.intakeText=text;a.parseUniversalDocument();a.documentReview.items[0].part=true;return await a.commitUniversalDocument();},invoice);
 assert.equal(duplicate,false);assert.equal(await state(),duplicateBefore,"Duplicate source must not create records");
 const portable=await app(page,async a=>{const b=await a.portableGarageState();return b.sourceDocuments.some(d=>d.invoice?.orderNumber==="V26-INVOICE-001");});assert.equal(portable,true);
 console.log(name,"parse-first invoice selection, atomic rollback, linked records, duplicate source and portable persistence passed");

 const sizes=await app(page,async a=>{
 const c=window.MotorNoteCapture,large=new File([new Uint8Array(3*1048576)],"large-original.pdf",{type:"application/pdf"});
 let legacyRejected=false,oversizedRejected=false,emptyRejected=false;
 try{await c.receiptFile(large);}catch(e){legacyRejected=/limit is 2 MB/.test(e.message);}
 const original=await c.receiptFile(large,{maxBytes:15*1048576});
 try{await c.receiptFile(new File([new Uint8Array(16*1048576)],"too-large.pdf",{type:"application/pdf"}),{maxBytes:15*1048576});}catch(e){oversizedRejected=/limit is 15 MB/.test(e.message);}
 try{await c.receiptFile(new File([],"empty.pdf",{type:"application/pdf"}),{maxBytes:15*1048576});}catch(e){emptyRejected=/empty or unreadable/.test(e.message);}
 const portable=await a.portableGarageState();portable.sourceDocuments=[...portable.sourceDocuments,{id:"document-"+original.sha256,textHash:"f".repeat(64),name:original.name,text:"Large original fixture",source:original,links:[{kind:"part",id:a.inventory[0].id,label:"Fixture"}]}];
 const checked=await window.MotorNoteBackup.inspect(portable,a.appSchemaVersion,window.MotorNoteInventoryEngine.audit);
 return {legacyRejected,oversizedRejected,emptyRejected,size:original.size,backup:checked.portable};
 });
 assert.deepEqual(sizes,{legacyRejected:true,oversizedRejected:true,emptyRejected:true,size:3*1048576,backup:true});
 console.log(name,"large original intake, specific size errors and portable backup validation passed");

 phase="shared document library and additional records";
 await app(page,a=>{a.intakeText="";a.intakeSource=null;a.documentReview=null;a.openDocumentLibrary();});
 const library=page.getByRole("dialog",{name:"Document library",exact:true});
 await library.getByRole("searchbox",{name:"Search documents"}).fill("V26-INVOICE-001");
 assert.equal(await app(page,a=>a.filteredDocumentLibrary.length),1,"Shared source and purchase receipt appear once");
 await library.getByRole("button",{name:/Pasted document.txt/}).click();
 await library.getByText("Linked records",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.selectedLibraryDocument.links.length),3);
 assert.ok(await app(page,a=>a.searchGarageRecords("V26-INVOICE-001").some(x=>x.target.documentKey==="shared:"+a.selectedLibraryDocument.id)));
 await library.getByRole("button",{name:/part: Fixture V26 brake shoe/}).click();
 const linkedPartEditor=page.getByRole("dialog",{name:"Inventory item",exact:true});
 await linkedPartEditor.getByRole("group",{name:"Inventory item sections"}).getByRole("button",{name:"Records",exact:true}).click();
 const partLinks=linkedPartEditor.locator('section[aria-label="Related records"]:visible');
 await partLinks.waitFor({state:"visible"});
 await partLinks.getByRole("button",{name:/Source document · Pasted document.txt/}).click();
 await library.getByRole("button",{name:"Create additional linked records",exact:true}).click();
 await review.getByText("Fixture V26 fluid",{exact:true}).waitFor({state:"visible"});
 const reopenedBefore=await state();
 await app(page,a=>{a.documentReview.items[0].part=true;});
 assert.equal(await app(page,a=>a.commitUniversalDocument()),false);assert.equal(await state(),reopenedBefore);
 await app(page,a=>{a.documentReview.items[0].part=false;a.documentReview.items[1].part=true;});
 await review.getByRole("button",{name:"Save selected records",exact:true}).click();await saved(page);
 await page.reload();await saved(page);
 const extended=await app(page,a=>{const doc=a.sourceDocuments.find(d=>d.invoice?.orderNumber==="V26-INVOICE-001");return {id:doc.id,text:doc.text,links:doc.links.length,docs:a.sourceDocuments.filter(d=>d.id===doc.id).length,orders:a.vendorOrders.filter(o=>o.sourceDocumentId===doc.id).length,logs:a.logs.filter(l=>l.sourceDocumentId===doc.id).length,part:a.inventory.find(p=>p.partNumber==="V26-FLUID")?.quantity};});
 assert.deepEqual(extended,{id:result.doc.id,text:invoice,links:4,docs:1,orders:1,logs:1,part:0});
 console.log(name,"shared document search, two-way part navigation, additional record deduplication and persistence passed");


 phase="document linked follow-up reminder";
 const reminderText="Reminder: Fixture document follow-up\nFollow-up date: 2027-03-15\nReminder note: Verify warranty coverage";
 const reminderState=()=>app(page,a=>JSON.stringify({vehicles:a.vehicles,documents:a.sourceDocuments,stock:a.inventory,orders:a.vendorOrders,logs:a.logs,ledger:a.inventoryLedger}));
 const reminderBefore=await reminderState();
 await app(page,(a,text)=>{a.modals.captureMenu=true;a.intakeText=text;a.intakeSource=null;a.reopenedDocumentId=null;a.parseUniversalDocument();},reminderText);
 await review.getByText("Follow-up reminder",{exact:true}).waitFor({state:"visible"});
 assert.equal(await reminderState(),reminderBefore,"Parsing a follow-up must be read-only");
 await review.getByRole("checkbox",{name:"Follow-up reminder",exact:true}).check();
 assert.equal(await app(page,a=>a.documentReview.reminder.dueDate),"2027-03-15");
 assert.equal(await app(page,a=>a.commitUniversalDocument()),false,"Require explicit confirmation");
 assert.equal(await reminderState(),reminderBefore);
 await review.getByRole("checkbox",{name:"Confirm reminder and schedule",exact:true}).check();
 assert.equal(await app(page,async a=>{const save=a.saveToStorage;a.saveToStorage=async()=>false;try{return await a.commitUniversalDocument();}finally{a.saveToStorage=save;}}),false);
 assert.equal(await reminderState(),reminderBefore,"Failed save must roll back reminder and source together");
 await review.getByRole("button",{name:"Save selected records",exact:true}).click();await saved(page);
 await page.reload();await saved(page);
 const followup=await app(page,a=>{const doc=a.sourceDocuments.find(d=>d.text.includes("Fixture document follow-up"));const link=doc.links.find(l=>l.kind==="reminder");return {doc,link,record:a.reminderRecords.find(r=>r.id===link.id),target:a.documentRecordTarget(link),reverse:a.sourceLinksForRecord("reminder",link.id),financial:JSON.stringify({stock:a.inventory,orders:a.vendorOrders,logs:a.logs,ledger:a.inventoryLedger})};});
 assert.equal(followup.doc.text,reminderText);assert.equal(followup.record.title,"Fixture document follow-up");assert.equal(followup.record.dueDate,"2027-03-15");assert.equal(followup.record.status,"open");assert.deepEqual(followup.target,{reminderId:followup.link.id});assert.equal(followup.reverse[0].key,"shared:"+followup.doc.id);
 const beforeFinance=JSON.parse(reminderBefore);assert.equal(followup.financial,JSON.stringify({stock:beforeFinance.stock,orders:beforeFinance.orders,logs:beforeFinance.logs,ledger:beforeFinance.ledger}));
 await app(page,(a,key)=>a.openDocumentLibrary(key),"shared:"+followup.doc.id);
 await library.getByRole("button",{name:/reminder: Fixture document follow-up/}).click();
 const reminderEditor=page.getByRole("dialog",{name:"Reminder editor",exact:true});
 await reminderEditor.getByRole("button",{name:/Source document · Pasted document.txt/}).click();
 await library.getByRole("button",{name:"Create additional linked records",exact:true}).click();
 assert.equal(await review.getByRole("checkbox",{name:"Follow-up reminder",exact:true}).isDisabled(),true);
 await app(page,a=>{a.documentReview.reminderSelected=true;a.documentReview.reminder.confirmed=true;});
 assert.equal(await app(page,a=>a.commitUniversalDocument()),false,"Reject repeat reminder for the same source");
 await app(page,a=>{a.documentReview=null;a.reopenedDocumentId=null;a.intakeText="";a.intakeSource=null;a.modals.captureMenu=false;});
 console.log(name,"document reminder confirmation, atomic rollback, source navigation, reload and duplicate prevention passed");

 phase="copied Amazon linked products";
 const linkedProducts=["[Raybestos H17387 Rear Brake Hardware Kit](https://www.amazon.com/dp/B000IYKXDW?ref_=ppx_printOD_image_mob) ([image](https://m.media-amazon.com/images/I/fixture.jpg))","[Raybestos H17387 Professional Grade Drum Brake Hardware Kit](https://www.amazon.com/dp/B000IYKXDW?ref_=ppx_printOD_title_mob)","Sold by: Amazon.com","Supplied by: Other","[Household fixture](https://www.amazon.com/dp/B000OTHER0?ref_=ppx_printOD_title_mob)","Supplied by: Other"].join("\n\n");
 const beforeBatch=await app(page,a=>({orders:a.vendorOrders.length,logs:a.logs.length,ledger:JSON.stringify(a.inventoryLedger),stock:a.inventory.length,docs:a.sourceDocuments.length}));
 await app(page,(a,t)=>{a.modals.captureMenu=true;a.intakeText=t;a.parseUniversalDocument();},linkedProducts);
 await review.getByRole("button",{name:"Select likely automotive parts",exact:true}).click();
 assert.deepEqual(await app(page,a=>a.documentReview.items.map(i=>[i.productSpec.asin,i.part])),[["B000IYKXDW",true],["B000OTHER0",false]]);
 await review.getByRole("button",{name:"Save selected records",exact:true}).click();await saved(page);
 await page.reload();await saved(page);
 const batch=await app(page,a=>({orders:a.vendorOrders.length,logs:a.logs.length,ledger:JSON.stringify(a.inventoryLedger),stock:a.inventory.length,docs:a.sourceDocuments.length,part:a.inventory.find(p=>p.productSpec?.asin==="B000IYKXDW"),excluded:a.inventory.some(p=>p.productSpec?.asin==="B000OTHER0")}));
 assert.equal(batch.orders,beforeBatch.orders);assert.equal(batch.logs,beforeBatch.logs);const priorLedger=JSON.parse(beforeBatch.ledger),afterLedger=JSON.parse(batch.ledger);
 assert.deepEqual(afterLedger.slice(0,priorLedger.length),priorLedger,"Prior inventory movements must remain intact");
 const addedLedger=afterLedger.slice(priorLedger.length);
 assert.equal(addedLedger.length,1,"One new reference ledger entry expected");
 assert.equal(String(addedLedger[0].itemId),String(batch.part.id));
 assert.equal(addedLedger[0].delta.onHand,0);assert.equal(addedLedger[0].delta.reserved,0);
 assert.equal(addedLedger[0].after.onHand,0);assert.equal(addedLedger[0].after.reserved,0);assert.equal(batch.stock,beforeBatch.stock+1);assert.equal(batch.docs,beforeBatch.docs+1);assert.equal(batch.part.partNumber,"H17387");assert.equal(batch.part.quantity,0);assert.equal(batch.part.unitCost,0);assert.equal(batch.excluded,false);
 await app(page,a=>{a.intakeText="[https://www.amazon.com/dp/B000IYKXDW](https://www.amazon.com/dp/B000IYKXDW)";a.parseUniversalDocument();});
 assert.equal(await app(page,a=>a.documentPartMatches(a.documentReview.items[0]).length),1);
 console.log(name,"Amazon copied cards, explicit automotive selection and subsequent URL identity matching passed");

 phase="Amazon listing reconciliation against legacy inventory";
 await app(page,a=>{a.modals.captureMenu=false;a.openNewPartModal();a.newPartForm={...a.newPartForm,description:"Legacy brake hardware fixture",partNumber:"LEGACY-17387",quantity:2,unitCost:13.9,vehicleCompatibility:"Not verified"};});
 assert.equal(await app(page,a=>a.saveNewPart()),true);await saved(page);
 const legacyBefore=await app(page,a=>({part:a.inventory.find(p=>p.partNumber==="LEGACY-17387"),count:a.inventory.length,orders:a.vendorOrders.length,logs:a.logs.length}));
 assert.ok(!legacyBefore.part.productSpec?.asin);
 const requestsBefore=legacyListingRequests;
 await app(page,async a=>{a.modals.captureMenu=true;a.intakeText="https://www.amazon.com/dp/B000LEG001";await a.parseUniversalDocumentAndLookup();});
 assert.equal(legacyListingRequests,requestsBefore);assert.equal(await app(page,a=>!!a.documentReview.items[0].lookupComplete),false);assert.match(await app(page,a=>a.documentReview.items[0].lookupError),/Amazon is browser-only/);
 await app(page,a=>{a.intakeText="https://www.amazon.com/dp/B000LEG001\nBrand: Raybestos\nManufacturer Part Number: LEGACY-17387";a.parseUniversalDocument();});
 assert.equal(await app(page,a=>a.documentPartMatches(a.documentReview.items[0])[0]?.id),legacyBefore.part.id);
 await review.getByText("Reference part (no stock)",{exact:true}).click();
 await review.getByRole("button",{name:"Save selected records",exact:true}).click();await saved(page);
 await page.reload();await saved(page);
 const legacyAfter=await app(page,a=>({part:a.inventory.find(p=>p.partNumber==="LEGACY-17387"),count:a.inventory.length,orders:a.vendorOrders.length,logs:a.logs.length}));
 assert.equal(legacyAfter.count,legacyBefore.count);assert.equal(legacyAfter.orders,legacyBefore.orders);assert.equal(legacyAfter.logs,legacyBefore.logs);
 assert.equal(legacyAfter.part.id,legacyBefore.part.id);assert.equal(legacyAfter.part.quantity,2);assert.equal(legacyAfter.part.unitCost,13.9);assert.equal(legacyAfter.part.description,legacyBefore.part.description);
 assert.equal(legacyAfter.part.productSpec.asin,"B000LEG001");assert.ok(!legacyAfter.part.productSpec.listingEvidence);
 console.log(name,"Amazon copied details reconciled existing ASIN-free stock and preserved quantity, cost and identity");

 phase="Amazon product identity conflict protection";
 const conflictResult=await app(page,a=>{
  const api=window.MotorNoteAmazonSpecs;
  const existing={id:"identity-conflict-fixture",partNumber:"FIX-123",brand:"Fixture A",quantity:3,unitCost:12.5,productSpec:{asin:"B000CNF001",brand:"Fixture A"}};
  const snapshot=JSON.stringify(existing);
  const cases=[
   api.parse("ASIN: B000CNF001\nBrand: Fixture A\nManufacturer Part Number: FIX-999"),
   api.parse("ASIN: B000CNF002\nBrand: Fixture A\nManufacturer Part Number: FIX-123"),
   api.parse("ASIN: B000CNF001\nBrand: Fixture B\nManufacturer Part Number: FIX-123")
  ];
  const results=cases.map(spec=>{
   const evidence=api.matchEvidence(spec,existing);
   const candidateCount=api.matches(spec,[existing]).length;
   let fullBlocked=false,listingBlocked=false;
   try{api.applyToPart(existing,spec,{existing:true});}catch{fullBlocked=true;}
   try{api.mergeListingReference(existing,{...spec,listingTitles:[]});}catch{listingBlocked=true;}
   return {conflict:evidence.startsWith("Conflicting"),candidateCount,fullBlocked,listingBlocked};
  });
  const good=api.parse("ASIN: B000CNF001\nBrand: Fixture A\nManufacturer Part Number: FIX-123");
  const merged=api.mergeListingReference(existing,{...good,listingTitles:["Fixture A FIX-123"]});
  return {results,unchanged:JSON.stringify(existing)===snapshot,positive:{id:merged.id,quantity:merged.quantity,unitCost:merged.unitCost,asin:merged.productSpec.asin},ambiguous:api.matches(good,[existing,{...existing,id:"other"}]).length};
 });
 assert.deepEqual(conflictResult.results,Array.from({length:3},()=>({conflict:true,candidateCount:1,fullBlocked:true,listingBlocked:true})));
 assert.equal(conflictResult.unchanged,true);
 assert.deepEqual(conflictResult.positive,{id:"identity-conflict-fixture",quantity:3,unitCost:12.5,asin:"B000CNF001"});
 assert.equal(conflictResult.ambiguous,2);
 console.log(name,"Amazon identity conflicts block full and copied listing enrichment; positive identity and ambiguous candidates preserved");


 phase="Amazon mixed batch lookup";
 const batchBefore=await app(page,a=>JSON.stringify({inventory:a.inventory,orders:a.vendorOrders,ledger:a.inventoryLedger,logs:a.logs}));
 await app(page,async a=>{
  a.modals.captureMenu=true;
  a.intakeText=["[Fixture brake hardware](https://www.amazon.com/dp/B000LEG001)","[Raybestos H88888 brake hardware](https://www.amazon.com/dp/B000BAT002)","[Raybestos H77777 brake hardware](https://www.amazon.com/dp/B000BAT003)"].join("\n");
  await a.parseUniversalDocumentAndLookup();
 });
 const mixed=await app(page,a=>a.documentReview.items.map(i=>({asin:i.productSpec.asin,complete:!!i.lookupComplete,error:i.lookupError||"",selected:!!i.part,matches:a.documentPartMatches(i).map(p=>p.id)})));
 assert.equal(mixed.length,3);
 assert.equal(mixed[0].complete,false);assert.deepEqual(mixed[0].matches,[legacyAfter.part.id]);
 assert.ok(mixed.every(i=>!i.complete&&/Amazon is browser-only/.test(i.error)));
 assert.ok(mixed.every(i=>!i.selected));
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,orders:a.vendorOrders,ledger:a.inventoryLedger,logs:a.logs})),batchBefore);
 await app(page,a=>{a.documentReview.items[0].part=true;a.documentReview.items[1].part=true;});
 assert.equal(await app(page,a=>a.commitUniversalDocument()),false);
 assert.equal(await app(page,a=>JSON.stringify({inventory:a.inventory,orders:a.vendorOrders,ledger:a.inventoryLedger,logs:a.logs})),batchBefore);
 await app(page,a=>{a.intakeText="https://www.amazon.com/dp/B000LEG001\nBrand: Raybestos\nManufacturer Part Number: LEGACY-17387\nTitle: Reviewed fixture brake hardware";a.parseUniversalDocument();a.documentReview.items[0].part=true;});
 assert.equal(await app(page,a=>a.commitUniversalDocument()),true);await saved(page);
 await page.reload();await saved(page);
 assert.equal(await app(page,a=>a.inventory.length),legacyAfter.count);
 assert.equal(await app(page,a=>a.inventory.find(p=>p.partNumber==="LEGACY-17387").quantity),2);
 console.log(name,"Amazon mixed batch isolates lookup failures, rejects invalid selection and saves verified reference only");

 phase="barcode-first inventory capture";
 await app(page,a=>{a.modals.captureMenu=true;a.openBarcodeInventory();});
 const barcodePanel=page.locator('section[aria-label="Inventory barcode"]:visible');
 await barcodePanel.waitFor({state:"visible"});
 // Force the actual local decoder path with a known valid EAN-13 label.
 const decodedFixture=await app(page,async a=>{
  const code="5901234123457",canvas=document.createElement("canvas");
  const L=["0001101","0011001","0010011","0111101","0100011","0110001","0101111","0111011","0110111","0001011"];
  const invert=s=>s.replace(/[01]/g,x=>x==="0"?"1":"0");
  const G=L.map(s=>invert([...s].reverse().join(""))),R=L.map(invert);
  const parity="LGGLLG"; // EAN-13 first digit 5.
  const bits="101"+[...code.slice(1,7)].map((d,i)=>(parity[i]==="L"?L:G)[Number(d)]).join("")+"01010"+[...code.slice(7)].map(d=>R[Number(d)]).join("")+"101";
  canvas.width=460;canvas.height=160;const ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,460,160);ctx.fillStyle="#000";
  [...bits].forEach((bit,i)=>{if(bit==="1")ctx.fillRect(40+i*4,20,4,120);});
  assertLocalFrame: {
   const result=window.MotorNoteCapture.decodeBarcodeFrame(canvas,new window.ZXing.MultiFormatReader());
   if(result!==code)throw Error("Live frame decoder returned "+result);
  }
  const file=new File([await new Promise(resolve=>canvas.toBlob(resolve,"image/png"))],"fixture.png",{type:"image/png"});
  const original=window.BarcodeDetector;try{window.BarcodeDetector=undefined;
   const decoded=await window.MotorNoteCapture.scanImage(file);
   // A small retail code on the bottom-right of a full-size packaging photo.
   const photo=document.createElement("canvas");photo.width=1536;photo.height=2048;
   const p=photo.getContext("2d");p.fillStyle="#242a31";p.fillRect(0,0,1536,2048);p.fillStyle="#c9cbd0";p.fillRect(250,250,1040,1500);p.fillStyle="#154b90";p.fillRect(360,700,820,900);p.drawImage(canvas,920,1420,230,80);
   const photoFile=new File([await new Promise(resolve=>photo.toBlob(resolve,"image/png"))],"full-package.png",{type:"image/png"});
   const decoder=window.ZXing.BrowserMultiFormatReader.prototype,fullDecode=decoder.decodeFromImageElement;
   let fullAttempts=0;
   try{decoder.decodeFromImageElement=async()=>{fullAttempts++;throw Error("Fixture: full image scan missed small label");};
    const regional=await window.MotorNoteCapture.scanImage(photoFile,{preferGTIN:true});
    if(regional!==code||fullAttempts!==1)throw Error("Regional photo decoder returned "+regional);
   }finally{decoder.decodeFromImageElement=fullDecode;photo.width=photo.height=0;}
   return {decoded,image:canvas.toDataURL("image/png").split(",")[1]};
  }finally{window.BarcodeDetector=original;}
 });
 const {decoded,image}=decodedFixture;
 assert.equal(decoded,"5901234123457");
 const photoChoices=barcodePanel.getByRole("group",{name:"Scan barcode from a photo"});
 const cameraPhoto=photoChoices.getByLabel("Take barcode photo",{exact:true}),libraryPhoto=photoChoices.getByLabel("Choose barcode photo",{exact:true});
 assert.equal(await cameraPhoto.getAttribute("capture"),"environment");
 assert.equal(await libraryPhoto.getAttribute("capture"),null);
 assert.equal(await libraryPhoto.getAttribute("accept"),"image/*");
 assert.equal(await cameraPhoto.getAttribute("accept"),"image/*");
 await app(page,a=>{a.barcodeAutoLookup=false;});
 const barcodeFile={name:"fixture-barcode.png",mimeType:"image/png",buffer:Buffer.from(image,"base64")};
 for(const input of [libraryPhoto,cameraPhoto]){
  await input.setInputFiles(barcodeFile);
  await page.waitForFunction(()=>document.querySelector('[aria-label="Inventory barcode number"]').value==="5901234123457");
  await page.waitForFunction(sel=>!window.Alpine.$data(document.querySelector(sel)).captureBusy,selector);
  assert.equal(await app(page,a=>a.barcodeProduct),null);
  assert.equal(await app(page,a=>a.inventory.filter(p=>p.barcode==="5901234123457").length),0);
  await barcodePanel.getByRole("textbox",{name:"Inventory barcode number"}).fill("");
 }
 await app(page,a=>{a.barcodeAutoLookup=true;});
 console.log(name,"camera photo and library photo inputs independently decode without saving stock");
 const live=await app(page,async a=>{
  const c=window.MotorNoteCapture;let stops=0,frames=0,ready=0;
  const track={stop(){stops++},addEventListener(){},removeEventListener(){}};
  const stream={getTracks:()=>[track],getVideoTracks:()=>[track]};
  const video={readyState:2,videoWidth:640,videoHeight:480,play:async()=>{},pause(){},srcObject:null};
  const code=await new Promise((resolve,reject)=>c.startLiveBarcode(video,{requestStream:async()=>stream,decodeFrame:()=>++frames===2?"5901234123457":null,onReady:()=>ready++,onResult:resolve,onError:reject}));
  let resolveStream;const pending=new Promise(resolve=>resolveStream=resolve);
  const cancel=c.startLiveBarcode(video,{requestStream:()=>pending,decodeFrame:()=>null});
  cancel();resolveStream(stream);await Promise.resolve();await Promise.resolve();
  return {code,stops,frames,ready,released:video.srcObject===null};
 });
 assert.deepEqual(live,{code:"5901234123457",stops:2,frames:2,ready:1,released:true});
 await app(page,a=>{
  const c=window.MotorNoteCapture,original=c.startLiveBarcode;
  c.startLiveBarcode=(video,options)=>{c.startLiveBarcode=original;options.onReady();const timer=setTimeout(()=>options.onResult("5901234123457"),100);return ()=>clearTimeout(timer);};
 });
 await barcodePanel.getByRole("button",{name:"Start live barcode scanner"}).click();
 await page.waitForFunction(()=>document.querySelector('[aria-label="Inventory barcode number"]').value==="5901234123457");
 assert.equal(await app(page,a=>a.inventoryBarcodeLive),false);
 await barcodePanel.getByText("Fixture barcode product",{exact:true}).waitFor({state:"visible"});
 assert.equal(await app(page,a=>a.newPartForm.description),"","Automatic lookup does not apply product or save stock");
 assert.equal(await app(page,a=>a.inventory.filter(p=>p.barcode==="5901234123457").length),0);
 await barcodePanel.getByRole("button",{name:"Use these product details",exact:true}).click();
 assert.equal(await app(page,a=>a.newPartForm.description),"Fixture barcode product");
 assert.equal(await app(page,a=>a.newPartForm.partNumber),"FIX-BAR-1");
 await app(page,async a=>{a.barcodeAutoLookup=false;await a.handleScannedInventoryBarcode("5901234123457");});
 assert.equal(await app(page,a=>a.barcodeProduct),null,"Local-only scan must not fetch product");
 await app(page,a=>{a.barcodeAutoLookup=true;});
 const barcodeInput=barcodePanel.getByRole("textbox",{name:"Inventory barcode number"});
 // Rate-limit fallback keeps exact leading-zero GTIN and avoids repeat provider requests.
 const barcodeBefore=await app(page,a=>JSON.stringify(a.inventory));
 await app(page,a=>{window.__barcodeFallbackFetch=window.fetch;window.__barcodeFallbackCalls=[];window.fetch=async (url,opts)=>{const m=/\/api\/product-lookup\/barcode\/(000000000017|000000000024)$/.exec(String(url));if(!m)return window.__barcodeFallbackFetch(url,opts);window.__barcodeFallbackCalls.push({code:m[1],skip:opts.headers["x-motornote-upc-cooldown"]||""});return new Response(JSON.stringify({barcode:m[1],items:[],attempts:[{source:"UPCitemdb",status:m[1]==="000000000017"?"http-429":"rate-limit-backoff",retryAfterSeconds:60},{source:"Open Products Facts",status:"not-found"}],retryAfterSeconds:60}),{status:429,headers:{"content-type":"application/json","retry-after":"60"}});};});
 try{
  await barcodeInput.fill("000000000017");await barcodePanel.getByRole("button",{name:"Look up product details online",exact:true}).click();await barcodePanel.getByText(/Provider rate limit — automatic retries paused/).waitFor({state:"visible"});assert.equal(await barcodeInput.inputValue(),"000000000017");
  await barcodePanel.getByRole("button",{name:"Look up product details online",exact:true}).click();assert.equal(await app(page,a=>window.__barcodeFallbackCalls.length),1);
  await barcodeInput.fill("000000000024");await barcodePanel.getByRole("button",{name:"Look up product details online",exact:true}).click();await barcodePanel.getByText(/Provider rate limit — automatic retries paused/).waitFor({state:"visible"});assert.deepEqual(await app(page,a=>window.__barcodeFallbackCalls),[{code:"000000000017",skip:""},{code:"000000000024",skip:"1"}]);
  const fallback=barcodePanel.locator("[data-barcode-fallback]");await fallback.locator("summary").click();await fallback.getByLabel("Copied product details",{exact:true}).fill("UPC: 000000000024\nProduct Name: Synthetic fixture spray\nBrand: Fixture\nManufacturer Part Number: FIX-SPRAY\nSize: 12 oz");await fallback.getByRole("button",{name:"Populate copied fields",exact:true}).click();assert.equal(await fallback.getByLabel("Source UPC / GTIN",{exact:true}).inputValue(),"000000000024");await fallback.getByLabel("Source UPC / GTIN",{exact:true}).fill("000000000017");await fallback.getByLabel(/I verified the source/).check();await fallback.getByRole("button",{name:"Review copied product candidate",exact:true}).click();await fallback.getByText(/must match the detected/).waitFor({state:"visible"});
  await fallback.getByLabel("Source UPC / GTIN",{exact:true}).fill("000000000024");await fallback.getByLabel("Source product URL (optional)",{exact:true}).fill("https://retailer.example/product/fixture");await fallback.getByLabel(/I verified the source/).check();await fallback.getByRole("button",{name:"Review copied product candidate",exact:true}).click();await barcodePanel.getByText("Synthetic fixture spray",{exact:true}).waitFor({state:"visible"});assert.equal(await app(page,a=>window.__barcodeFallbackCalls.length),2);await barcodePanel.getByRole("button",{name:"Use these product details",exact:true}).click();assert.equal(await app(page,a=>a.newPartForm.description),"Fixture barcode product");assert.equal(await app(page,a=>JSON.stringify(a.inventory)),barcodeBefore);
 }finally{await app(page,a=>{window.fetch=window.__barcodeFallbackFetch;delete window.__barcodeFallbackFetch;delete window.__barcodeFallbackCalls;localStorage.removeItem("motornote.barcode-provider-backoff.v1");a.barcodeLookupCache={};a.resetBarcodeProduct();});}

 await barcodeInput.fill(decoded);
 await barcodePanel.getByRole("button",{name:"Find existing inventory"}).click();
 await app(page,a=>{a.newPartForm.description="Barcode fixture filter";a.newPartForm.quantity=2;a.newPartForm.unitCost=8;});
 assert.equal(await app(page,a=>a.saveNewPart()),true);await saved(page);
 await page.reload();await saved(page);
 await app(page,a=>a.openBarcodeInventory());
 await barcodeInput.fill(decoded);
 await barcodePanel.getByRole("button",{name:"Find existing inventory"}).click();
 assert.equal(await app(page,a=>a.newPartForm.quantity),2);
 assert.equal(await app(page,a=>a.inventory.filter(p=>p.barcode==="5901234123457").length),1);
 await app(page,a=>{a.modals.newPart=false;a.openNewPartModal();a.newPartForm={...a.newPartForm,barcode:"5901234123457",description:"Duplicate fixture",quantity:1,unitCost:1};});
 assert.equal(await app(page,a=>a.saveNewPart()),false);
 await app(page,a=>{a.modals.newPart=false;});
 console.log(name,"local barcode decoder, direct inventory save, reload, existing match and duplicate rejection passed");
 phase="legacy barcode reconciliation and consumable classification";
 const legacy=await app(page,async a=>{
 a.openNewPartModal();Object.assign(a.newPartForm,{description:"Fixture Brand Full Synthetic Motor Oil 5W-30",partNumber:"LEGACY-OIL-530",quantity:2,unitCost:19.25,vehicleCompatibility:"Universal"});
 if(!await a.saveNewPart())throw Error(a.inventoryError);
 const row=a.inventory.find(p=>p.partNumber==="LEGACY-OIL-530");
 return JSON.parse(JSON.stringify({row,count:a.inventory.length,logs:a.logs,ledger:a.inventoryLedger,projects:a.projects}));
 });
 await app(page,async a=>{a.openBarcodeInventory();await a.handleScannedInventoryBarcode("036000291452");});
 const matches=page.locator("[data-barcode-legacy-results]:visible");
 await matches.getByRole("button",{name:"Link barcode to existing item",exact:true}).waitFor({state:"visible"});
 await matches.getByRole("button",{name:"Link barcode to existing item",exact:true}).click();
 await page.getByText("Barcode linked to existing item. Stock, cost and fitment unchanged.",{exact:true}).waitFor({state:"visible"});
 await saved(page);
 const after=await app(page,a=>JSON.parse(JSON.stringify({row:a.inventory.find(p=>p.partNumber==="LEGACY-OIL-530"),count:a.inventory.length,logs:a.logs,ledger:a.inventoryLedger,projects:a.projects})));
 for(const key of ["id","quantity","unitCost","vehicleCompatibility","partNumber","description","reservedQuantity"])assert.deepEqual(after.row[key],legacy.row[key],key);
 assert.equal(after.count,legacy.count);assert.deepEqual(after.logs,legacy.logs);assert.deepEqual(after.projects,legacy.projects);assert.deepEqual(after.ledger,legacy.ledger);
 assert.equal(after.row.inventoryClass,"consumable");assert.equal(after.row.consumableCategory,"engine-oil");assert.equal(after.row.packageSizeLabel,"5 qt");
 await page.reload();await saved(page);
 assert.equal(await app(page,(a,id)=>a.inventory.find(p=>p.id===id)?.barcodeProductSpec?.source,after.row.id),"Fixture provider");
 const enrichment=await app(page,(a,id)=>{const p=a.inventory.find(p=>p.id===id),docs=a.sourceDocuments.filter(d=>d.kind==="product-lookup"&&d.links.some(l=>l.kind==="part"&&l.id===id));return {spec:p.barcodeProductSpec,docs:docs.map(d=>({text:d.text,links:d.links,source:d.source})),recordLinks:a.inventoryRecordLinks(id)};},after.row.id);
 assert.equal(enrichment.docs.length,1,"Reviewed product metadata is linked after reload");
 assert.equal(JSON.parse(enrichment.docs[0].text).model,"LEGACY-OIL-530");
 assert.equal(JSON.parse(enrichment.docs[0].text).source,"Fixture provider");
 assert.ok(enrichment.recordLinks.some(l=>l.target.documentKey),"Product document is accessible from inventory");
 assert.equal(enrichment.docs[0].source,null,"No fabricated photo for provider without image");
 console.log(name,"barcode enrichment document persistence passed");
 phase="enrich already linked barcode without stock mutation";
 const beforeRefresh=await app(page,(a,id)=>{const p=a.inventory.find(p=>p.id===id);a.openEditPartModal(p);return JSON.parse(JSON.stringify({record:p,ledger:a.inventoryLedger,count:a.inventory.length,docs:a.sourceDocuments.length}));},after.row.id);
 await page.getByRole("group",{name:"Inventory item sections"}).getByRole("button",{name:"Product",exact:true}).click();
 await page.getByRole("group",{name:"Part identification methods",exact:true}).getByRole("button",{name:"Scan barcode",exact:true}).click();
 await page.getByRole("button",{name:"Look up product details online",exact:true}).click();
 await page.getByRole("button",{name:"Enrich existing inventory",exact:true}).click();
 await page.getByText("Product information saved to existing inventory. Stock and cost unchanged.",{exact:true}).waitFor({state:"visible"});
 await saved(page);
 await page.reload();await saved(page);
 const refreshed=await app(page,(a,id)=>JSON.parse(JSON.stringify({record:a.inventory.find(p=>p.id===id),ledger:a.inventoryLedger,count:a.inventory.length,docs:a.sourceDocuments.length})),after.row.id);
 const {barcodeProductSpec:oldSpec,...oldRecord}=beforeRefresh.record,{barcodeProductSpec:newSpec,...newRecord}=refreshed.record;
 assert.deepEqual(newRecord,oldRecord);assert.deepEqual(refreshed.ledger,beforeRefresh.ledger);assert.equal(refreshed.count,beforeRefresh.count);assert.equal(refreshed.docs,beforeRefresh.docs);assert.equal(newSpec.source,oldSpec.source);
 console.log(name,"existing barcode enrichment preserved stock, identity and document count after reload");
 phase="shared product photo persistence";
 const photoTest=await app(page,async (a,id)=>{
 const record=a.inventory.find(p=>p.id===id),imageUrl="https://images.upcitemdb.com/fixture.png",otherUrl="https://images.upcitemdb.com/other.png",spec={provider:"Public product page",sourceUrl:"https://www.powerstop.com/product/fixture",partNumber:"PHOTO-FIXTURE",imageUrl,listingRetrievedAt:"2026-12-09T00:00:00Z"};
 const originalFetch=window.fetch;let downloads=0;
 try{
 window.fetch=async (...args)=>{if(args[0]!==imageUrl)return originalFetch(...args);downloads++;return new Response(Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2sAAAAASUVORK5CYII="),c=>c.charCodeAt(0)),{headers:{"content-type":"image/png"}});};
 const first=await a.productLookupDocuments(record,spec,a.sourceDocuments);
 const second=await a.productLookupDocuments(record,{...spec,listingRetrievedAt:"2026-12-10T00:00:00Z"},first);
 a.sourceDocuments=second;
 if(!await a.saveToStorage("Product photo fixture",{itemId:id}))throw Error(a.lastSaveError);
 return {downloads,first:first.length,second:second.length,photo:a.sourceDocumentPhoto(id,imageUrl),other:a.sourceDocumentPhoto(id,otherUrl)};
 }finally{window.fetch=originalFetch;}
 },after.row.id);
 assert.equal(photoTest.downloads,1);assert.equal(photoTest.first,photoTest.second);assert.match(photoTest.photo,/^data:image\/png;base64,/);assert.equal(photoTest.other,"");
 await page.reload();await saved(page);
 assert.match(await app(page,(a,id)=>a.sourceDocumentPhoto(id,"https://images.upcitemdb.com/fixture.png"),after.row.id),/^data:image\/png;base64,/);
 console.log(name,"shared product photo persisted and matched exact source after reload");
 phase="consumable inventory assignment and vehicle usage";
 const assignmentBefore=await app(page,(a,id)=>{a.currentTab="inventory";a.inventoryView="consumable-stock";const p=a.inventory.find(x=>x.id===id);return JSON.parse(JSON.stringify({part:p,vehicle:a.vehicles[0],count:a.inventory.length}));},after.row.id);
 const consumableCard=page.locator("[data-consumable-stock] article").filter({hasText:assignmentBefore.part.description});
 await consumableCard.getByRole("button",{name:"More",exact:true}).click();
 const stockDetails=page.getByRole("dialog",{name:"Inventory item",exact:true});await stockDetails.getByRole("button",{name:/Stock & Storage/}).click();
 await stockDetails.getByRole("button",{name:"Assign / move",exact:true}).click();
 await chooseModal(stockDetails.locator('select[aria-label="Assigned vehicle"]'),String(assignmentBefore.vehicle.id));
 await stockDetails.getByLabel("Storage location",{exact:true}).fill("GARAGE/OIL");
 await stockDetails.getByRole("button",{name:"Save assignment",exact:true}).click();
 await stockDetails.getByText("Assignment saved. Stock unchanged.",{exact:true}).waitFor({state:"visible"});
 await stockDetails.getByRole("button",{name:"Close",exact:true}).click();
 await saved(page);
 const assigned=await app(page,(a,id)=>JSON.parse(JSON.stringify(a.inventory.find(x=>x.id===id))),after.row.id);
 assert.equal(assigned.quantity,assignmentBefore.part.quantity);assert.equal(assigned.unitCost,assignmentBefore.part.unitCost);assert.equal(assigned.vehicleCompatibility,assignmentBefore.part.vehicleCompatibility);assert.equal(assigned.assignedVehicleId,String(assignmentBefore.vehicle.id));assert.equal(assigned.storageLocation,"GARAGE/OIL");
 await consumableCard.getByRole("button",{name:"Use",exact:true}).click();
 const usage=page.getByRole("dialog",{name:"Record stock used"});
 await usage.getByRole("checkbox").check();
 await usage.getByLabel("Actual quantity used",{exact:false}).fill("1");
 await usage.getByLabel("Reason",{exact:true}).fill("Fixture vehicle use");
 await usage.getByRole("button",{name:"Confirm stock used",exact:true}).click();
 await usage.waitFor({state:"hidden"});await saved(page);
 await page.reload();await saved(page);
 const used=await app(page,(a,id)=>JSON.parse(JSON.stringify({part:a.inventory.find(x=>x.id===id),count:a.inventory.length,entry:a.inventoryLedger.filter(x=>x.itemId===String(id)).at(-1)})),after.row.id);
 assert.equal(used.part.quantity,assigned.quantity-1);assert.equal(used.part.unitCost,assigned.unitCost);assert.equal(used.part.storageLocation,"GARAGE/OIL");assert.equal(used.count,assignmentBefore.count);assert.equal(used.entry.reference.vehicleId,String(assignmentBefore.vehicle.id));assert.equal(used.entry.reference.action,"consumable-use");
 console.log(name,"consumable vehicle assignment, storage and vehicle use survived reload");
 phase="measured partial container usage";
 await app(page,async(a,id)=>{const p=a.inventory.find(x=>x.id===id),c=window.MotorNoteCapture;p.packageMeasure=c.validatePackageMeasure(5,"qt");const basis=c.volumeObservationBasis(p,a.inventoryLedger,0);p.volumeObservation=c.measureRemainingVolume(p,a.inventoryLedger,0,{basis,fullCount:p.quantity,openVolume:0,unit:"qt",confirmed:true});if(!await a.saveToStorage("Measured package fixture"))throw Error(a.lastSaveError);a.currentTab="inventory";a.inventoryView="consumable-stock";},after.row.id);
 await saved(page);
 const measuredCard=page.locator("[data-consumable-stock] article").filter({hasText:assignmentBefore.part.description});
 await measuredCard.getByRole("button",{name:"Use",exact:true}).click();
 const measuredUsage=page.getByRole("dialog",{name:"Record stock used"});
 await chooseModal(measuredUsage.locator('select[aria-label="Usage method"]'),"fluid");
 await measuredUsage.getByLabel("Actual fluid used",{exact:true}).fill("0.5");
 await measuredUsage.getByLabel("Full stock units remaining",{exact:true}).fill("0");
 await measuredUsage.getByText("Confirm actual volume and remaining packages",{exact:true}).click();
 await measuredUsage.getByText("I confirm this product is suitable for this vehicle and the quantity was actually used.",{exact:true}).click();
 await measuredUsage.getByLabel("Reason",{exact:true}).fill("Fixture measured fluid use");
 await measuredUsage.getByRole("button",{name:"Confirm stock used",exact:true}).click();
 await measuredUsage.waitFor({state:"hidden"});await saved(page);await page.reload();await saved(page);
 const fluidResult=await app(page,(a,id)=>{const p=a.inventory.find(x=>x.id===id);return {quantity:p.quantity,volume:window.MotorNoteCapture.measuredVolumeStatus(p,a.inventoryLedger,0),entry:a.inventoryLedger.filter(x=>x.itemId===String(id)).at(-1)};},after.row.id);
 assert.equal(fluidResult.quantity,1);assert.equal(fluidResult.volume.total,4.5);assert.equal(fluidResult.entry.reference.volumeUsed,0.5);assert.equal(fluidResult.entry.delta.onHand,0);
 console.log(name,"partial-container fluid consumption persisted without fractional package stock");
 phase="distributed consumable inventory";
 const distributedId=await app(page,async a=>{a.openNewPartModal();Object.assign(a.newPartForm,{description:"Fixture distributed shop oil",quantity:4,unitCost:12,manualInventoryClass:"consumable",manualConsumableCategory:"engine-oil",vehicleCompatibility:"Universal"});if(!await a.saveNewPart())throw Error(a.inventoryError);const p=a.inventory.find(x=>x.description==="Fixture distributed shop oil");a.currentTab="inventory";a.inventoryView="consumable-stock";return p.id;});
 await saved(page);
 const dist=page.locator("[data-consumable-stock] article").filter({hasText:"Fixture distributed shop oil"});
 await dist.getByRole("button",{name:"More",exact:true}).click();
 const transferDetails=page.getByRole("dialog",{name:"Inventory item",exact:true});await transferDetails.getByRole("button",{name:/Stock & Storage/}).click();
 await transferDetails.getByRole("button",{name:"Transfer quantity",exact:true}).click();
 await chooseModal(transferDetails.locator('select[aria-label="Destination vehicle"]'),String(assignmentBefore.vehicle.id));
 await transferDetails.getByLabel("Destination location",{exact:true}).fill("TRUNK");
 await transferDetails.getByLabel("Quantity to transfer",{exact:true}).fill("2");
 await transferDetails.getByRole("button",{name:"Confirm transfer",exact:true}).click();
 await transferDetails.getByText("Transfer saved. Total stock unchanged.",{exact:true}).waitFor({state:"visible"});await transferDetails.getByRole("button",{name:"Close",exact:true}).click();await saved(page);
 const distributed=await app(page,(a,id)=>{const p=a.inventory.find(x=>x.id===id);return {part:JSON.parse(JSON.stringify(p)),pools:a.consumablePools(p)};},distributedId);
 assert.equal(distributed.part.quantity,4);assert.equal(distributed.part.unitCost,12);assert.deepEqual(distributed.pools.map(p=>p.quantity),[2,2]);
 await dist.getByRole("button",{name:"Use",exact:true}).click();
 const distUse=page.getByRole("dialog",{name:"Record stock used"});
 await chooseModal(distUse.locator('select[aria-label="Source stock location"]'),distributed.pools[1].key);
 await distUse.getByText("I confirm this product is suitable for this vehicle and the quantity was actually used.",{exact:true}).click();
 await distUse.getByLabel("Actual quantity used",{exact:false}).fill("1");
 await distUse.getByLabel("Reason",{exact:true}).fill("Fixture distributed usage");
 await distUse.getByRole("button",{name:"Confirm stock used",exact:true}).click();
 await distUse.waitFor({state:"hidden"});await saved(page);await page.reload();await saved(page);
 const distAfter=await app(page,(a,id)=>{const p=a.inventory.find(x=>x.id===id);return {quantity:p.quantity,pools:a.consumablePools(p),entry:a.inventoryLedger.filter(e=>e.itemId===String(id)).at(-1)};},distributedId);
 assert.equal(distAfter.quantity,3);assert.deepEqual(distAfter.pools.map(p=>p.quantity),[2,1]);assert.equal(distAfter.entry.reference.sourceLocation,"TRUNK");
 console.log(name,"distributed stock transfer and source-specific use persisted after reload");
 phase="compact inventory item editor";
 await app(page,(a,id)=>a.openEditPartModal(a.inventory.find(p=>p.id===id)),distributedId);
 const editor=page.getByRole("dialog",{name:"Inventory item",exact:true}),tabs=editor.getByRole("group",{name:"Inventory item sections"}),stock=editor.locator('[data-inventory-section="stock"]'),product=editor.locator('[data-inventory-section="product"]'),fluid=editor.locator('[data-inventory-section="fluid"]'),records=editor.locator('[data-inventory-section="records"]');
 await editor.locator("[data-inventory-summary]").waitFor({state:"visible"});
 await editor.getByRole("button",{name:"Edit storage & reorder settings",exact:true}).click();
 await editor.getByText("Automatically suggest replenishment",{exact:true}).click();
 await editor.getByLabel("Low stock threshold",{exact:true}).fill("1");
 await editor.getByLabel("Target stock level",{exact:true}).fill("4");
 await editor.getByRole("button",{name:"Save settings",exact:true}).click();
 await editor.getByText("Storage change saved.",{exact:true}).waitFor({state:"visible"});
 await saved(page);
 const settings=await app(page,(a,id)=>{const p=a.inventory.find(x=>x.id===id);return {quantity:p.quantity,minimum:p.reorderMinimum,target:p.reorderTarget,allocations:p.stockAllocations};},distributedId);
 assert.equal(settings.quantity,3);assert.equal(settings.minimum,1);assert.equal(settings.target,4);assert.equal(settings.allocations[0].quantity,1);

 assert.equal(await stock.isVisible(),true);assert.equal(await product.isVisible(),false);assert.equal(await fluid.isVisible(),false);assert.equal(await records.isVisible(),false);
 const bounds=await editor.evaluate(el=>{const r=el.getBoundingClientRect(),f=el.querySelector("footer").getBoundingClientRect();return {top:r.top,bottom:r.bottom,footerBottom:f.bottom,height:innerHeight};});
 assert.ok(bounds.top>=0&&bounds.bottom<=bounds.height+1&&bounds.footerBottom<=bounds.height+1,"Editor and save footer fit viewport");
 await tabs.getByRole("button",{name:"Product",exact:true}).click();await product.waitFor({state:"visible"});await stock.waitFor({state:"hidden"});
 await tabs.getByRole("button",{name:"Fluid",exact:true}).click();await fluid.waitFor({state:"visible"});await product.waitFor({state:"hidden"});
 await tabs.getByRole("button",{name:"Records",exact:true}).click();await records.waitFor({state:"visible"});await fluid.waitFor({state:"hidden"});
 assert.equal(await editor.getByRole("button",{name:"Save inventory part",exact:true}).isVisible(),true);
 await editor.getByRole("button",{name:"Close",exact:true}).click();
 await app(page,(a,id)=>a.openEditPartModal(a.inventory.find(p=>p.id===id)),distributedId);
 await stock.waitFor({state:"visible"});await records.waitFor({state:"hidden"});
 await editor.getByRole("button",{name:"Close",exact:true}).click();
 console.log(name,"compact inventory editor default section, tab isolation and persistent save geometry passed");





 }

 assert.deepEqual(external,[],"Unexpected external requests");assert.deepEqual(errors,[],"Browser runtime errors");assert.deepEqual(runtimeDetails,[],"Browser runtime diagnostics");
 await verifyDocumentRecovery(browser,name);
 await verifyOwnerNeutralStartup(browser,name);
 await verifyHistoricalServiceReview(browser,name);
 await verifyPredictiveInventory(browser,name);
 await verifyManualIsolation(browser,name);
 }catch(e){await mkdir("browser-diagnostics",{recursive:true});await page.screenshot({path:"browser-diagnostics/"+name+".png",fullPage:true}).catch(()=>{});await writeFile("browser-diagnostics/"+name+".json",JSON.stringify({error:String(e),errors,runtimeDetails,consoleDetails,navigationRetries,dialogs,external,url:page.url(),state:await app(page,a=>({saveState:a.saveState,lastSaveError:a.lastSaveError,projects:a.projects.map(p=>({id:p.id,title:p.title,attachments:(p.attachments||[]).map(x=>({id:x.id,storageKey:x.storageKey,name:x.name,hydrated:!!x.data}))}))})).catch(()=>null)},null,2));throw e;}
 finally{await context.close();await browser.close();}
}
try{const failures=[];for(const [name,launcher] of [["chromium",chromium],["webkit",webkit]]){try{await run(name,launcher)}catch(e){console.error(name,e);failures.push(name);}}if(failures.length)throw Error("Failed browsers: "+failures.join(", "));}finally{server.close();}
