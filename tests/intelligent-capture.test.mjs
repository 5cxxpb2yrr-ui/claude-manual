import "../public/inventory-engine.js";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import "../public/inventory-capture.js";
import "../public/amazon-product-specs.js";
const classify=globalThis.MotorNoteCapture.classifyDocument;
test("local document identification requires multiple independent signals",()=>{
 assert.equal(classify("Order number 123\nSubtotal $20\nQuantity 2"),"purchase");
 assert.equal(classify("Repair order 123\nVIN ABC\nLabor $100"),"service");
 assert.equal(classify("Insurance card\nPolicy number 123\nCoverage"),"insurance");
 assert.equal(classify("Limited warranty\nWarranty period 2 years\nWarranty claim"),"warranty");
 for(const t of ["","receipt","VIN ABC","Order number 123\nSubtotal $20\nRepair order 7\nLabor $30","ordinary note"])assert.equal(classify(t),"unknown",t);
});
test("document intake routes to existing forms without committing records",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const route=html.slice(html.indexOf("reviewCapturedText(kind){"),html.indexOf("get moreTabActive()"));
 for(const token of ["this.openVendorDraft()","this.applyReviewedReceiptText()","this.openNewRepairModal()","this.newRepairForm.notes=this.intakeText","if(this.vendorDraft)","this.newRepairForm.notes||this.newRepairForm.serviceTitle"])assert.ok(route.includes(token),token);
 assert.doesNotMatch(route,/saveNewRepairFromForm|commitVendor|localStorage\.setItem/);
 assert.ok(html.includes("Universal import"));
 assert.ok(html.includes('aria-label="Import type"'));
 for(const type of ["part","service","purchase"])assert.ok(html.includes('<option value="'+type+'">'));
 assert.ok(route.includes('else if(kind==="part")'));
 assert.ok(route.includes("this.openNewPartModal()"));
 assert.ok(route.includes("this.amazonSpecPaste=this.intakeText"));
 assert.ok(route.includes("this.parseAmazonSpec()"));
 assert.doesNotMatch(route,/saveAmazonSpec\(|saveNewPart\(|saveToStorage\(/);
 assert.ok(html.includes("dedicated filing not available yet"));
});


const orderTable=[
 "Vendor: Parts Supplier","Order #: ABC-123","Date: 2026-11-28",
 "Description | Part number | Qty | Unit price | Line total",
 "Brake pads | BP-123 | 2 | $20.00 | $40.00",
 "Brake hardware | BH-456 | 1 | $10.00 | $10.00",
 "Subtotal: $50.00","Tax: $4.00","Shipping: $5.00","Total: $59.00"
].join("\n");
test("copied parts order table preserves explicit quantities and reconciles cents",()=>{
 const result=globalThis.MotorNoteCapture.parseReceiptText(orderTable);
 assert.equal(result.vendor,"Parts Supplier");assert.equal(result.orderNumber,"ABC-123");
 assert.deepEqual(result.lines.map(l=>[l.partNumber,l.quantity,l.unitCost,l.vehicleCompatibility]),[["BP-123",2,20,"Not verified"],["BH-456",1,10,"Not verified"]]);
 assert.equal(result.receiptTotals.total,59);
 assert.equal(globalThis.MotorNoteCapture.parseReceiptText(orderTable.replaceAll(" | ","\t")).lines.length,2);
});
test("copied order tables fail closed on ambiguous rows and mismatched totals",()=>{
 const parse=globalThis.MotorNoteCapture.parseReceiptText;
 for(const bad of [orderTable.replace("$40.00","$41.00"),orderTable.replace("Subtotal: $50.00","Subtotal: $51.00"),orderTable.replace("Total: $59.00","Total: $60.00"),orderTable.replace("2026-11-28","2026-02-30"),orderTable.replace(" | 2 | "," | ? | "),orderTable+"\nRefund"])assert.throws(()=>parse(bad));
});
test("universal document upload uses existing local readers and carries source only to review",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const route=html.slice(html.indexOf("async readIntakeDocument(event){"),html.indexOf("get moreTabActive()"));
 for(const token of ["receiptFile(file,{maxBytes:(this.garageDB?15:2)*1048576})","extractPdfText(file,progress)","extractImageText(file,progress)","await file.text()","this.parseUniversalDocument()","duplicateReceipt(this.intakeSource,this.vendorOrders)","this.vendorDraft.receiptSource=this.intakeSource","this.intakeBusy=false"])assert.ok(route.includes(token),token);
 assert.ok(html.includes('capture="environment" @change="readIntakeDocument($event)"'));
 assert.doesNotMatch(route,/saveNewRepairFromForm|commitVendor|localStorage\.setItem/);
});


const labeledOrder=["RockAuto Order Confirmation","Order Number: 12345678","Order Date: November 28, 2026","Product: Front brake pads","Part Number: BP-123","Quantity: 2","Unit Price: $25.00","Line Total: $50.00","Product: Brake hardware","SKU: RET-456","Qty: 1","Price Each: $10.00","Subtotal: $60.00","Shipping: $5.00","Discount: -$3.00","Tax: $4.00","Order Total: $66.00"].join("\n");
test("labeled raw confirmations extract multiple explicit items without confusing SKU and MPN",()=>{
 const p=globalThis.MotorNoteCapture.parseReceiptText(labeledOrder);
 assert.equal(p.vendor,"RockAuto");assert.equal(p.orderedDate,"2026-11-28");assert.equal(p.orderNumber,"12345678");
 assert.deepEqual(p.lines.map(l=>[l.partNumber,l.retailerItemCode,l.quantity,l.unitCost]),[["BP-123","",2,25],["","RET-456",1,10]]);
 assert.deepEqual(p.receiptTotals,{subtotal:60,tax:4,shipping:5,discount:-3,total:66});
 assert.equal(globalThis.MotorNoteCapture.parseReceiptText(labeledOrder.replace("RockAuto Order Confirmation","Vendor: Example Dealer").replace("November 28, 2026","11/28/2026")).vendor,"Example Dealer");
});
test("labeled raw confirmation rejects conflicting fields, invalid dates and unreconciled costs",()=>{
 const parse=globalThis.MotorNoteCapture.parseReceiptText;
 for(const bad of [labeledOrder.replace("November 28, 2026","February 30, 2026"),labeledOrder.replace("Quantity: 2","Quantity: 2\nQuantity: 3"),labeledOrder.replace("Line Total: $50.00","Line Total: $49.99"),labeledOrder.replace("Subtotal: $60.00","Subtotal: $61.00"),labeledOrder.replace("Order Total: $66.00","Order Total: $67.00"),labeledOrder.replace("Discount: -$3.00","Discount: $3.00"),labeledOrder+"\nCore charge"])assert.throws(()=>parse(bad));
});


const matchLine={description:"Brake pads",partNumber:"BP-123",quantity:1,unitCost:20,unit:"each",vehicleCompatibility:"Scion xB"};
const matchContext={vehicles:[{id:"scion",name:"Scion xB"}],inventory:[{id:"stock-1",description:"Brake pads",partNumber:"BP-123",unit:"each",vehicleCompatibility:"Scion xB",quantity:0}],demand:[{key:"project:brakes",name:"Brake pads",partNumber:"BP-123",unit:"each",vehicleId:"scion",source:"Rear brakes project",shortage:1}]};
test("relational planning suggests unique verified stock and requirement links without mutating inputs",()=>{
 const lines=[{...matchLine}],before=JSON.stringify([lines,matchContext]);
 const p=globalThis.MotorNoteCapture.planOrderLinks(lines,matchContext)[0];
 assert.equal(p.stockId,"stock-1");assert.equal(p.demandKey,"project:brakes");
 assert.equal(JSON.stringify([lines,matchContext]),before);
 const unverified=globalThis.MotorNoteCapture.planOrderLinks([{...matchLine,vehicleCompatibility:"Not verified"}],matchContext)[0];
 assert.equal(unverified.stockId,null);assert.equal(unverified.demandKey,null);assert.deepEqual(unverified.fitmentOptions,["Scion xB"]);
});
test("relational plan avoids ambiguous matches, existing-link overrides and combined excess demand",()=>{
 const plan=globalThis.MotorNoteCapture.planOrderLinks;
 const duplicate={...matchContext,inventory:[...matchContext.inventory,{...matchContext.inventory[0],id:"stock-2"}]};
 assert.equal(plan([matchLine],duplicate)[0].stockId,null);
 const two=plan([matchLine,{...matchLine}],matchContext);assert.ok(two.every(p=>p.demandKey===null));
 const existing=plan([{...matchLine,inventoryId:"chosen",demandKey:"project:brakes"},matchLine],matchContext);
 assert.equal(existing[0].stockId,null);assert.equal(existing[0].demandKey,null);assert.equal(existing[1].demandKey,null);
 assert.equal(plan([{...matchLine,vehicleCompatibility:"Subaru Crosstrek"}],matchContext)[0].stockId,null);
 const ambiguousDemand={...matchContext,demand:[...matchContext.demand,{...matchContext.demand[0],key:"project:other"}]};
 assert.equal(plan([matchLine],ambiguousDemand)[0].demandKey,null);
});
test("bulk relational review requires explicit confirmation and only modifies draft links",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const body=html.slice(html.indexOf("applyVendorLinkPlan(){"),html.indexOf("selectVendorSuggestion(i,kind,key){"));
 assert.ok(body.includes("confirm("));assert.ok(body.includes("!line.inventoryId"));assert.ok(body.includes("!line.demandKey"));
 assert.doesNotMatch(body,/saveToStorage|saveVendorDraft|confirmVendorReceive|this\.inventory\s*=/);
 assert.ok(html.includes("Apply unique suggested links"));assert.ok(html.includes("Possible compatibility (verify)"));
});


import "../public/inventory-purchasing.js";
test("final purchase review exposes blocking duplicate or incomplete records and warns on edited totals",()=>{
 const review=globalThis.MotorNotePurchasing.reviewDraft;
 const draft={vendor:"Parts Supplier",orderNumber:"ABC-123",lines:[{...matchLine,vehicleCompatibility:"Not verified",partNumber:""}],receiptText:"Example receipt",receiptTotals:{subtotal:25,shipping:0,discount:0,tax:2,total:27}};
 const before=JSON.stringify(draft),r=review(draft);
 assert.equal(r.itemSubtotal,20);assert.equal(r.errors.length,0);
 assert.ok(r.warnings.some(x=>x.includes("fitment")));assert.ok(r.warnings.some(x=>x.includes("manufacturer number")));assert.ok(r.warnings.some(x=>x.includes("subtotal differs")));
 assert.equal(JSON.stringify(draft),before);
 assert.ok(review(draft,[{vendor:"parts supplier",orderNumber:"abc-123"}]).errors.some(x=>x.includes("already recorded")));
 assert.ok(review({...draft,lines:[{...draft.lines[0],unitCost:""}]}).errors.length);
 assert.equal(review({...draft,lines:[{...draft.lines[0],unitCost:""}]}).itemSubtotal,null);
});
test("pasted receipt evidence retains extracted totals and exact-file duplicate protection",async()=>{
 const capture=globalThis.MotorNoteCapture,purchasing=globalThis.MotorNotePurchasing;
 const source=await capture.receiptFile(new File(["Example receipt"],"pasted-order.txt",{type:"text/plain"}));
 const draft={vendor:"Parts Supplier",orderNumber:"ABC-123",lines:[matchLine],receiptSource:source,receiptTotals:{subtotal:20,tax:2,total:22}};
 const saved=purchasing.validateDraft(draft);
 assert.equal(saved.receiptSource.sha256,source.sha256);assert.equal(saved.receiptTotals.total,22);
 assert.throws(()=>purchasing.validateDraft({...draft,orderNumber:"ABC-124"},[saved]),/exact receipt/);
});
test("final review preserves existing save path and stores pasted text only on record",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const review=html.slice(html.indexOf("async reviewAndSaveVendorDraft(){"),html.indexOf("openVendorReceive(order){"));
 assert.ok(review.includes("confirm("));assert.ok(review.includes("new File([text]"));assert.ok(review.includes("validateDraft({...draft,receiptSource:source,lines}"));
 assert.ok(html.includes('aria-label="Final purchase review"'));
 assert.doesNotMatch(review,/confirmVendorReceive\(/);
});


test("reviewed receipt text persists as bounded plain text, with legacy text fallback only",async()=>{
 const capture=globalThis.MotorNoteCapture,purchasing=globalThis.MotorNotePurchasing;
 const source=await capture.receiptFile(new File(["Legacy supplier note: zinc coated"],"pasted-order.txt",{type:"text/plain"}));
 const draft={vendor:"Supplier",orderNumber:"SEARCH-1",lines:[matchLine],receiptSource:source,receiptText:"Reviewed document: ceramic lining\u0000"};
 const saved=purchasing.validateDraft(draft);
 assert.equal(purchasing.receiptSearchText(saved),"Reviewed document: ceramic lining");
 assert.equal(purchasing.receiptSearchText({receiptSource:source}),"Legacy supplier note: zinc coated");
 assert.equal(purchasing.receiptSearchText({receiptSource:{...source,type:"application/pdf"}}),"");
 assert.equal(purchasing.receiptSearchText({receiptSource:{...source,base64:"!"}}),"");
 assert.equal(purchasing.receiptSearchText({...saved,receiptSearchText:"a".repeat(60000)}).length,50000);
 assert.equal(purchasing.receiptSearchText({receiptSearchText:"unattached draft"}),"");
});
test("document-only search fields are routed to existing orders without adding binary payloads",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const body=html.slice(html.indexOf("searchGarageRecords(query){"),html.indexOf("get garageSearchGroups(){"));
 assert.ok(body.includes("receiptSearchText(o)"));assert.ok(body.includes("text(orderFields(o),documentText)"));
 assert.ok(body.includes('excerpt?"Document text: "+excerpt'));assert.ok(body.includes("target:{orderId:o.id}"));
 assert.ok(body.includes("l.retailerItemCode"));assert.doesNotMatch(body,/\.base64/);
});


import "../public/garage-backup.js";
test("backup preserves reviewed receipt text and rejects invalid document evidence",async()=>{
 const source=await globalThis.MotorNoteCapture.receiptFile(new File(["Fixture evidence"],"fixture.txt",{type:"text/plain"}));
 const order={id:"order-1",vendor:"Supplier",orderNumber:"1",receiptSource:source,receiptSearchText:"Fixture evidence"};
 const base={schemaVersion:9,vehicles:[{id:"v"}],logs:[],projects:[],inventory:[],inventoryLedger:[],vendorOrders:[order],toolInventory:[],maintenancePlans:[],archivedMaintenance:[]};
 const b=globalThis.MotorNoteBackup;
 const portable=await b.portable(base,()=>{throw Error("No external attachment read expected");});
 assert.deepEqual(portable.vendorOrders,base.vendorOrders);
 assert.deepEqual(b.candidate(base,portable,()=>[]).vendorOrders,base.vendorOrders);
 for(const invalid of [{...order,receiptSearchText:42},{...order,receiptSearchText:"x".repeat(50001)},{...order,receiptSearchText:"bad\u0000text"},{...order,receiptSource:null}]){
  assert.throws(()=>b.candidate(base,{vendorOrders:[invalid]},()=>[]),/Invalid recognized receipt text/);
 }
 const legacy={...order};delete legacy.receiptSearchText;
 assert.deepEqual(b.candidate(base,{vendorOrders:[legacy]},()=>[]).vendorOrders,[legacy]);
});


const mixedAmazon=[
 "Order Summary","Order placed November 19, 2026","Order # 111-1234567-1234567","Item(s) Subtotal:","$333.02","Shipping &","Handling:","$0.00","Your Coupon","Savings:","-$24.00","Your Coupon","Savings:","-$20.40","Total before tax:","$288.62","Estimated tax to be","collected:","$20.20","Grand Total:","$308.82",
 "Delivered November 21","Your package was left near the front door or porch.","Example 2pcs upstream downstream oxygen sensor set","Sold by: Example seller","Return or replace items: Eligible through January 31, 2027","$67.99",
 "Delivered November 21","Your package was left near the front door or porch.","Example alternator","Sold by: Amazon.com","Supplied by: Other","Return or replace items: Eligible through January 31, 2027","$136.01",
 "Delivered November 22","Package was left in a secure location","78.8 inch sofa table","Sold by: Example home seller","Return or replace items: Eligible through January 31, 2027","$99.99",
 "https://www.amazon.com/gp/css/summary/print.html?orderID=1234567","11/29/26, 00:26","Page 1 of 2",
 "Delivered November 21","Your package was left near the front door or porch.","2","Example A23 batteries 6 Pack","Sold by: Example battery seller","Supplied by: Other","Return or replace items: Eligible through January 31, 2027","$5.98",
 "Example 3 Pack clothing","Sold by: Example clothing seller","Supplied by: Other","Return or replace items: Eligible through January 31, 2027","$17.07","Customer Service About Amazon"
].join("\n");
test("Amazon multi-page print summary reconciles quantity badges and multiple coupon discounts",()=>{
 const p=globalThis.MotorNoteCapture.parseReceiptText(mixedAmazon);
 assert.equal(p.lines.length,5);assert.equal(p.receiptSelection,true);
 assert.deepEqual(p.lines.map(l=>[l.quantity,l.unitCost,l.receiptIncluded]),[[1,67.99,false],[1,136.01,false],[1,99.99,false],[2,5.98,false],[1,17.07,false]]);
 assert.deepEqual(p.receiptTotals,{subtotal:333.02,shipping:0,discount:-44.4,tax:20.2,total:308.82});
 assert.equal(p.lines[3].description,"Example A23 batteries 6 Pack");
 const alternate=mixedAmazon.replace("\n2\nExample A23","\nExample A23").replace("Example battery seller\nSupplied by: Other\n","Example battery seller\nSupplied by: Other\n2\n");
 assert.equal(globalThis.MotorNoteCapture.parseReceiptText(alternate).lines[3].quantity,2);
 const recovered=globalThis.MotorNoteCapture.parseReceiptText(mixedAmazon.replace("\n2\nExample A23","\nExample A23"));
 assert.equal(recovered.lines[3].quantity,2);
 assert.equal(recovered.lines[3].receiptQuantityInferred,true);
 assert.match(recovered.receiptQuantityWarning,/inferred/);
 const splitFooter=mixedAmazon.replace("print.html?orderID=1234567","print.html?orderID\n=\n1234567&ref_=fixture").replace("00:26","00\n:\n26");
 const parsed=globalThis.MotorNoteCapture.parseReceiptText(splitFooter);
 assert.equal(parsed.lines[3].description,"Example A23 batteries 6 Pack");
 assert.equal(parsed.lines[3].quantity,2);
 assert.equal(parsed.receiptQuantityWarning,"");
});
test("mixed invoice selection saves only checked rows and distinguishes source totals",()=>{
 const p=globalThis.MotorNoteCapture.parseReceiptText(mixedAmazon),api=globalThis.MotorNotePurchasing;
 assert.throws(()=>api.validateDraft(p),/Select at least one/);
 p.lines[0].receiptIncluded=true;p.lines[1].receiptIncluded=true;
 const saved=api.validateDraft(p);
 assert.equal(saved.lines.length,2);assert.equal(saved.receiptScope,"selected-items");
 const review=api.reviewDraft(p);
 assert.equal(review.itemSubtotal,204);assert.ok(review.warnings.some(x=>x.includes("not allocated")));
 assert.ok(!review.warnings.some(x=>x.includes("Edited item subtotal differs")));
});


test("compact receipt labels preserve the original listing and never confirm vehicle fitment",()=>{
 const summarize=globalThis.MotorNoteCapture.receiptLineSummary,vehicles=[{name:"2019 Subaru Crosstrek"},{name:"2006 Scion xB"}];
 const sensor={description:"Example 2pcs upstream downstream oxygen sensor for 2018 2019 2020 Subaru Crosstrek 2.0L",quantity:1,vehicleCompatibility:"Not verified"};
 const before=JSON.stringify(sensor),result=summarize(sensor,vehicles);
 assert.equal(result.title,"Example oxygen sensor set");
 assert.equal(result.subtitle,"Listing mentions Subaru Crosstrek · verify · Qty 1");
 assert.equal(JSON.stringify(sensor),before);
 assert.equal(summarize({description:"Premier Gear 80A Alternator for Scion xB 2004-2006",quantity:1},vehicles).title,"Premier Gear alternator");
 assert.equal(summarize({description:"78.8 inch Long Sofa Table with lights",quantity:1},vehicles).title,"Sofa table");
 assert.equal(summarize({description:"Example High Capacity A23 Batteries 6 Pack",quantity:2},vehicles).title,"Example A23 batteries");
 assert.equal(summarize({description:"Example 3 Pack Girls Winter Leggings",quantity:1},vehicles).title,"Example leggings");
 assert.match(summarize({...sensor,vehicleCompatibility:"2019 Subaru Crosstrek"},vehicles).subtitle,/^2019 Subaru Crosstrek/);
});
test("imported review keeps selection and price visible with original fields in expandable details",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 assert.ok(html.includes("Review imported items"));assert.ok(html.includes("receiptLineSummary(line).title"));
 assert.ok(html.includes("receiptLineSummary(line).subtitle"));assert.ok(html.includes('x-model="line.receiptIncluded"'));
 assert.ok(html.includes('Edit item details'));assert.ok(html.includes('x-model="line.description"'));
 assert.ok(html.includes('Selected items subtotal'));assert.ok(html.includes('receiptCompact:true'));
});


test("duplicate purchase evidence remains discoverable independently of stock and only unreceived orders can be removed",()=>{
 const api=globalThis.MotorNotePurchasing,order={id:"order-1",vendor:"Amazon",orderNumber:"ORDER-1",status:"Ordered",lines:[{...matchLine,receivedQuantity:0}],receipts:[],receiptSource:{sha256:"fixture-hash"}};
 assert.equal(api.findDuplicateOrder({receiptSource:{sha256:"fixture-hash"}},[order]),order);
 assert.equal(api.findDuplicateOrder({vendor:" amazon ",orderNumber:"order-1"},[order]),order);
 assert.equal(api.findDuplicateOrder({receiptSource:{sha256:"fixture-hash"}},[]),null);
 assert.equal(api.removableOrder(order),true);
 assert.equal(api.removableOrder({...order,status:"Received"}),false);
 assert.equal(api.removableOrder({...order,lines:[{...order.lines[0],receivedQuantity:1}]}),false);
 assert.equal(api.removableOrder({...order,receipts:[{timestamp:"fixture"}]}),false);
});
test("receipt center exposes purchase sources and safe removal uses backup and persistent order state",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 assert.ok(html.includes('x-for="order in filteredVendorReceipts"'));
 assert.ok(html.includes("Open existing purchase order"));
 assert.ok(html.includes("Remove unreceived order"));
 const body=html.slice(html.indexOf("async removeVendorOrder(id){"),html.indexOf("get vendorReview(){"));
 assert.ok(body.includes("this.canRemoveVendorOrder(order)"));assert.ok(body.includes("confirm("));
 assert.ok(body.includes("pre-vendor-order-removal"));assert.ok(body.includes("saveToStorage("));assert.ok(body.includes("this.vendorOrders=prior"));
 assert.doesNotMatch(body,/this\.inventory\s*=/);
});


test("received receipt review reprocesses original evidence without changing persisted records",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const body=html.slice(html.indexOf("async previewRecordedReceipt(order){"),html.indexOf("descriptionRefreshPlan(order,parsed){"));
 for(const token of ["source.base64","extractPdfText(file,progress)","extractImageText(file,progress)","parseReceiptText(","vendorReceiptPreview.parsed=parsed"])assert.ok(body.includes(token),token);
 assert.doesNotMatch(body,/saveToStorage|saveVendorDraft|confirmVendorReceive|this\.inventory\s*=|this\.vendorOrders\s*=/);
 assert.ok(html.includes("Reprocess receipt (review only)"));
 assert.ok(html.includes('aria-label="Existing receipt preview"'));
});

test("receipt display refresh changes only metadata on exact source and existing linked records",()=>{
 const c=globalThis.MotorNoteCapture,p=globalThis.MotorNotePurchasing,parsed=c.parseReceiptText(mixedAmazon);
 parsed.lines[0].receiptIncluded=true;
 const order=p.validateDraft(parsed);order.id="o";order.status="Received";order.lines[0].inventoryId="stock";order.lines[0].receivedQuantity=1;order.receipts=[{timestamp:"fixture",lines:[{lineId:order.lines[0].id,itemId:"stock",quantity:1}]}];
 const stock=[{...order.lines[0],id:"stock",quantity:0,unitCost:67.99}],projects=[{id:"p",partRequirements:[{id:"r",inventoryId:"stock",description:order.lines[0].description,quantity:2}]}];
 const original=JSON.stringify({order,stock,projects}),plan=p.planDescriptionRefresh(order,parsed,stock,projects,c.receiptLineSummary,[]);
 assert.equal(plan.rows.length,1);assert.equal(plan.rows[0].stockId,"stock");assert.equal(plan.rows[0].requirements.length,1);
 const result=p.applyDescriptionRefresh(order,stock,projects,plan);
 assert.equal(result.order.lines[0].displayDescription,"Example oxygen sensor set");
 assert.equal(result.inventory[0].displayDescription,"Example oxygen sensor set");
 assert.equal(result.projects[0].partRequirements[0].displayDescription,"Example oxygen sensor set");
 assert.equal(result.inventory[0].quantity,0);assert.deepEqual(result.order.receipts,order.receipts);assert.equal(result.order.lines[0].description,order.lines[0].description);
 assert.equal(JSON.stringify({order,stock,projects}),original);
 const missing=p.planDescriptionRefresh(order,parsed,[],projects,c.receiptLineSummary,[]);
 assert.equal(missing.rows[0].stockId,null);assert.equal(missing.rows[0].requirements.length,0);assert.ok(missing.warnings.length);
 assert.equal(p.planDescriptionRefresh({...order,lines:[{...order.lines[0],description:"edited"}]},parsed,stock,projects,c.receiptLineSummary,[]).rows.length,0);
 assert.throws(()=>p.planDescriptionRefresh(order,{...parsed,orderNumber:"other"},stock,projects,c.receiptLineSummary,[]),/does not match/);
});


test("deleted received stock restoration requires ledger proof and explicit current count",()=>{
 const api=globalThis.MotorNotePurchasing,line={id:"line-1",description:"Example alternator",displayDescription:"Example alternator",subdescription:"80A",inventoryId:"stock-1",receivedQuantity:1,quantity:1,unitCost:100,unit:"each",vehicleCompatibility:"Not verified"};
 const order={id:"order-1",vendor:"Amazon",status:"Received",lines:[line],receipts:[{lines:[{lineId:line.id,itemId:line.inventoryId,quantity:1}]}]};
 const ledger=[{itemId:"stock-1",type:"stock-removed",present:false,after:{onHand:0,reserved:0}}];
 const req={count:0,unitCost:100,partNumber:"",vehicleCompatibility:"2006 Scion xB"},before=JSON.stringify(order);
 const result=api.recoverMissingStock(order,line.id,[],ledger,[order],req);
 assert.equal(result.inventory[0].id,"stock-1");assert.equal(result.inventory[0].quantity,0);assert.equal(result.inventory[0].displayDescription,"Example alternator");assert.equal(result.reference.action,"physical-count");assert.equal(JSON.stringify(order),before);
 assert.throws(()=>api.recoverMissingStock(order,line.id,[],ledger,[order],{...req,count:""}),/actual whole quantity/);
 assert.throws(()=>api.recoverMissingStock(order,line.id,[],[],[order],req),/ledger history/);
 assert.throws(()=>api.recoverMissingStock(order,line.id,[{id:"other",description:line.description}],ledger,[order],req),/Possible existing stock/);
 assert.throws(()=>api.recoverMissingStock(order,line.id,[],ledger,[order,{...order,id:"other"}],req),/shared/);
 assert.throws(()=>api.recoverMissingStock({...order,receipts:[]},line.id,[],ledger,[order],req),/receiving link/);
});
test("missing stock recovery is a confirmed stock correction with snapshot, not a new receipt",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const body=html.slice(html.indexOf("async restoreMissingStock(){"),html.indexOf("canRemoveVendorOrder(order){"));
 for(const token of ["recoverMissingStock(","createSafetySnapshot(","confirm(","saveToStorage(","inventoryHasActiveLinks(","engine.audit("])assert.ok(body.includes(token),token);
 assert.doesNotMatch(body,/confirmVendorReceive|saveVendorDraft|this\.vendorOrders\s*=/);
});


test("component split preserves parent receipt identity, exact cents and individual stock movements",()=>{
 const e=globalThis.MotorNoteInventoryEngine,parent={id:"kit",description:"Example upstream downstream oxygen sensor set",quantity:1,reservedQuantity:0,unitCost:67.99,vehicleCompatibility:"2019 Subaru Crosstrek",unit:"each",vendor:"Amazon"};
 const orders=[{id:"received",status:"Received",lines:[{inventoryId:"kit",quantity:1,receivedQuantity:1}]}],context={vendorOrders:orders};
 const ledger=e.reconcile([], [parent]),d=e.componentSplitDraft(parent);
 assert.deepEqual(d.rows.map(r=>r.description),["Upstream air/fuel ratio sensor","Downstream oxygen sensor"]);
 const amounts=e.equalComponentAllocation(6799,d.rows);assert.deepEqual(amounts,[3400,3399]);
 d.rows.forEach((r,i)=>r.allocation=(amounts[i]/100).toFixed(2));d.verified=true;d.reason="Verified contents";
 const result=e.splitComponents([parent],ledger,d,context);
 assert.equal(result.inventory[0].id,"kit");assert.equal(result.inventory[0].quantity,0);assert.equal(result.inventory[0].componentConversion.totalCents,6799);
 assert.deepEqual(result.inventory.slice(1).map(p=>[p.quantity,p.unitCost,p.componentSource.parentId]),[[1,34,"kit"],[1,33.99,"kit"]]);
 assert.equal(Math.round(result.inventory.reduce((n,p)=>n+p.quantity*p.unitCost,0)*100),6799);
 const journal=e.reconcile(ledger,result.inventory,{reference:result.reference});
 assert.deepEqual(journal.slice(1).map(r=>r.type),["component-split-out","component-split-in","component-split-in"]);
 assert.deepEqual(e.audit(journal,result.inventory),[]);assert.equal(orders[0].lines[0].receivedQuantity,1);assert.equal(parent.quantity,1);
 assert.throws(()=>e.splitComponents(result.inventory,journal,d,context),/already split/);
 assert.throws(()=>e.physicalCount(result.inventory,{id:"kit",expected:0,count:1,reason:"test"}),/split/);
 assert.throws(()=>e.splitComponents([parent],ledger,{...d,rows:[{...d.rows[0],allocation:"1"},d.rows[1]]},context),/equal the full/);
 assert.throws(()=>e.splitComponents([{...parent,reservedQuantity:1}],ledger,d,context),/reservations/);
 assert.throws(()=>e.splitComponents([parent],ledger,d,{vendorOrders:[{...orders[0],status:"Ordered"}]}),/active work/);
 assert.throws(()=>e.splitComponents([parent],ledger,{...d,verified:false},context),/Confirm physical/);
});
test("multipack cost allocation reconciles across multiple sets and one component type",()=>{
 const e=globalThis.MotorNoteInventoryEngine,p={id:"pack",description:"Rag pack",quantity:2,reservedQuantity:0,unitCost:10.01,vehicleCompatibility:"Universal"};
 const d={...e.componentSplitDraft(p),verified:true,reason:"Counted",rows:[{description:"Shop rag",perSet:6,allocation:"20.02"}]};
 const result=e.splitComponents([p],[],d);assert.equal(result.inventory[1].quantity,12);assert.equal(Math.round(result.inventory[1].quantity*result.inventory[1].unitCost*100),2002);
});


test("component inventory groups parents and children once and finds children by part number",()=>{
 const e=globalThis.MotorNoteInventoryEngine;
 const stock=[{id:"kit",description:"Sensor set",quantity:0,unitCost:67.99,componentConversion:{childIds:["up","down"]}},{id:"up",description:"Upstream sensor",partNumber:"UP-1",quantity:1,reservedQuantity:1,unitCost:34.99,componentSource:{parentId:"kit"}},{id:"down",description:"Downstream sensor",partNumber:"DOWN-1",quantity:1,unitCost:33,componentSource:{parentId:"kit"}},{id:"filter",description:"Filter",quantity:4,unitCost:6.50}];
 const before=JSON.stringify(stock),groups=e.groupComponentStock(stock);
 assert.equal(groups.length,2);assert.deepEqual(groups[0].children.map(p=>p.id),["up","down"]);assert.equal(groups[0].available,1);assert.equal(groups[0].onHand,2);assert.equal(Math.round(groups[0].value*100),6799);
 assert.equal(e.groupComponentStock(stock,"DOWN-1")[0].item.id,"kit");assert.equal(e.groupComponentStock(stock,"DOWN-1")[0].children.length,2);
 assert.equal(e.groupComponentStock(stock,"",true)[0].item.id,"kit");assert.equal(e.groupComponentStock(stock.slice(1),"UP-1")[0].item.id,"up");
 assert.equal(JSON.stringify(stock),before);
});

test("universal intake accepts larger original bytes only under the explicit bounded policy",async()=>{
 const capture=globalThis.MotorNoteCapture;
 const bytes=new Uint8Array(3*1048576);bytes[0]=65;bytes[bytes.length-1]=90;
 const file=new File([bytes],"large-original.pdf",{type:"application/pdf"});
 await assert.rejects(capture.receiptFile(file),/limit is 2 MB/);
 const source=await capture.receiptFile(file,{maxBytes:15*1048576});
 assert.equal(source.size,bytes.length);
 assert.deepEqual(Buffer.from(source.base64,"base64"),Buffer.from(bytes));
 assert.match(source.sha256,/^[a-f0-9]{64}$/);
 await assert.rejects(capture.receiptFile(new File([],"empty.pdf",{type:"application/pdf"}),{maxBytes:15*1048576}),/empty or unreadable/);
 await assert.rejects(capture.receiptFile(new File([new Uint8Array(16*1048576)],"oversized.pdf",{type:"application/pdf"}),{maxBytes:15*1048576}),/limit is 15 MB/);
 await assert.rejects(capture.receiptFile(file,{maxBytes:16*1048576}),/Invalid document size limit/);
});


const historicalPrint=[
 "Order Summary","Order placed June 2, 2014","Order # 111-2222222-3333333",
 "Item(s) Subtotal: $70.00","Shipping &","Handling: $0.00","Total before tax: $70.00","Grand Total: $75.60",
 "Due to data retention policies, Tax","information is not shown for orders","older than 10 years.",
 "Autospecialty KOE999 Fixture Brake Kit","Sold by: Amazon.com","Supplied by: Other","$20.00",
 "ACDelco 18E999 Fixture Cylinder","https://www.amazon.com/gp/css/summary/print.html?orderID","=","3333333&ref_=fixture 12/6/26, 12",":","49","Page 1 of 2",
 "Sold by: Amazon.com","Supplied by: Other","$15.00",
 "35 Fixture Household Pack","Sold by: Fixture seller","Supplied by: Other","$10.00",
 "Wagner QuickStop Z999 Fixture Shoes","Sold by: Amazon.com","Supplied by: Other","$12.00",
 "Raybestos H99999 Fixture Hardware","Sold by: Amazon.com","Supplied by: Other","$8.00",
 "Fixture soap","Supplied by: Other","$5.00",
 "Customer Service About Amazon Conditions of Use Privacy Notice","Page 2 of 2"
].join("\n");
test("historical Amazon invoices reconcile without inventing tax, quantities or part fitment",()=>{
 const c=globalThis.MotorNoteCapture,p=c.parseReceiptText(historicalPrint);
 assert.equal(p.lines.length,6);
 assert.deepEqual(p.lines.map(l=>l.partNumber),["KOE999","18E999","","Z999","H99999",""]);
 assert.ok(p.lines.every(l=>l.quantity===1&&!l.receiptQuantityExplicit&&!l.receiptIncluded&&l.vehicleCompatibility==="Not verified"));
 assert.equal(p.lines[2].description,"35 Fixture Household Pack");
 assert.equal(p.lines[1].description,"ACDelco 18E999 Fixture Cylinder");
 assert.deepEqual(p.receiptTotals,{subtotal:70,shipping:0,discount:null,tax:null,total:75.6});
 const review=c.parseDocumentCandidates(historicalPrint);
 assert.equal(review.kind,"purchase");assert.equal(review.items.filter(i=>i.partEligible).length,4);
 assert.ok(review.warnings.some(w=>w.includes("Tax not shown")));
 const order=globalThis.MotorNotePurchasing.validateDraft({...p,lines:p.lines.map(l=>({...l,receiptIncluded:!!l.partNumber}))});
 assert.equal(order.lines.length,4);assert.ok(order.lines.every(l=>l.receivedQuantity===0));
});
test("historical Amazon parsing rejects incomplete item cards and inconsistent printed totals",()=>{
 const c=globalThis.MotorNoteCapture;
 for(const bad of [historicalPrint.replace("$15.00","$16.00"),historicalPrint.replace("Total before tax: $70.00","Total before tax: $71.00"),historicalPrint.replace("Grand Total: $75.60","Grand Total: $69.99"),historicalPrint.replace("Supplied by: Other\n$15.00","$15.00")])assert.throws(()=>c.parseReceiptText(bad));
});


test("used project archive distinguishes consumed stock from references and replenishable items",()=>{
 const archive=globalThis.MotorNoteInventoryEngine.projectUsedArchive;
 const part={id:"alternator-fixture",quantity:0,reservedQuantity:0};
 const project={id:"repair-fixture",title:"Replace alternator",status:"Completed",partRequirements:[{inventoryId:part.id,status:"Used",consumedQuantity:1}]};
 const before=JSON.stringify([part,project]);
 assert.deepEqual(archive(part,[project]),[{id:project.id,title:project.title}]);
 assert.deepEqual(archive(part,[]),[]);
 assert.deepEqual(archive({...part,quantity:1},[project]),[]);
 assert.deepEqual(archive({...part,reservedQuantity:1},[project]),[]);
 assert.deepEqual(archive({...part,reorderMinimum:1},[project]),[]);
 assert.deepEqual(archive(part,[project,{status:"Active",partRequirements:[{inventoryId:part.id,status:"Required"}]}]),[]);
 assert.deepEqual(archive(part,[project],[],[{status:"Ordered",lines:[{inventoryId:part.id,quantity:1,receivedQuantity:0}]}]),[]);
 assert.deepEqual(archive({...part,componentConversion:{}},[project]),[]);
 assert.deepEqual(archive(part,[{...project,partRequirements:[{inventoryId:part.id,status:"Used"}]}]),[]);
 const ledger=[{itemId:part.id,present:true,reference:{action:"consume",itemId:part.id,projectId:project.id},delta:{onHand:-1},after:{onHand:0}}];
 assert.equal(archive(part,[{...project,partRequirements:[]}],ledger).length,1);
 assert.equal(JSON.stringify([part,project]),before);
});


test("Amazon direct listing links produce unverified ASIN references and optional pasted specification enrichment",async()=>{
 const c=globalThis.MotorNoteCapture,s=globalThis.MotorNoteAmazonSpecs;
 const direct="https://www.amazon.com/dp/B000TEST02",variant="https://www.amazon.com/Fixture-Brakes/gp/aw/d/B000TEST02?ref=example";
 const p=c.parseDocumentCandidates(direct);
 assert.equal(p.kind,"part");assert.equal(p.product.linkOnly,true);assert.equal(p.product.asin,"B000TEST02");assert.equal(p.product.partNumber,"");assert.equal(p.product.description,"B000TEST02");assert.equal(p.items[0].quantity,null);assert.equal(p.items[0].unitCost,null);assert.equal(p.receipt,null);
 assert.equal((await c.documentIdentity(direct)).id,(await c.documentIdentity(variant)).id);
 const rich=c.parseDocumentCandidates(direct+"\nManufacturer: Fixture Brake\nManufacturer Part Number: FIX-42\nASIN: B000TEST02");
 assert.equal(rich.product.partNumber,"FIX-42");assert.equal(rich.product.manufacturer,"Fixture Brake");assert.equal(rich.product.linkOnly,undefined);
 assert.deepEqual(s.matches(p.product,[{id:1,partNumber:"FIX-42",productSpec:{asin:"B000TEST02"}}]).map(x=>x.id),[1]);
 for(const invalid of ["https://www.amazon.com/gp/your-account/order-details?orderID=111-2222222-3333333","https://amzn.to/example","https://amazon.com.example.com/dp/B000TEST02","http://amazon.com/dp/B000TEST02",direct+"\nASIN: B000TEST03",direct+"\nhttps://www.amazon.com/dp/B000TEST03"])assert.throws(()=>c.parseDocumentCandidates(invalid));
 assert.equal(c.parseDocumentCandidates(historicalPrint).kind,"purchase");
});


test("copied Markdown invoice tables support retailer SKUs without creating false manufacturer identities",()=>{
 const c=globalThis.MotorNoteCapture;
 const md=orderTable.split("\n").map(l=>l.includes("|")?"| "+l+" |":l);
 md.splice(4,0,"| --- | :--- | ---: | ---: | ---: |");
 const result=c.parseReceiptText(md.join("\n").replace("Part number","SKU"));
 assert.equal(result.lines.length,2);assert.equal(result.lines[0].partNumber,"");assert.equal(result.lines[0].retailerItemCode,"BP-123");
 assert.equal(result.receiptTotals.total,59);
 assert.ok(c.parseDocumentCandidates(md.join("\n").replace("Part number","SKU")).items.every(l=>!l.partEligible));
});
test("invoice selection reconciles cents without allocating unknown tax, shipping or discounts",()=>{
 const reconcile=globalThis.MotorNotePurchasing.reconcileInvoiceSelection;
 const lines=[{quantity:1,unitCost:75.78},{quantity:1,unitCost:81.50},{quantity:1,unitCost:151.63}];
 const totals={subtotal:308.91,shipping:0,discount:null,tax:null,total:323.52};
 const before=JSON.stringify({lines,totals});
 const r=reconcile(lines,totals,[true,true,false]);
 assert.equal(r.selectedSubtotal,157.28);assert.equal(r.excludedSubtotal,151.63);assert.equal(r.unallocatedDifference,14.61);
 assert.equal(r.tax,null);assert.equal(r.status,"partial");assert.equal(r.selectedCount,2);
 const known=reconcile([{quantity:2,unitCost:20},{quantity:1,unitCost:10}],{subtotal:50,shipping:5,discount:-3,tax:4,total:56},[true,false]);
 assert.equal(known.status,"reconciled");assert.equal(known.selectedSubtotal,40);assert.equal(known.unallocatedDifference,0);
 assert.equal(reconcile(lines,{...totals,subtotal:309}).status,"review");
 assert.equal(reconcile([{quantity:1,unitCost:null}],totals).status,"incomplete");
 assert.equal(JSON.stringify({lines,totals}),before);
});


test("Amazon copied order cards group repeated ASINs, identify title-derived part numbers and ignore image and seller links",()=>{
 const c=globalThis.MotorNoteCapture,s=globalThis.MotorNoteAmazonSpecs;
 const automotive=[
 ["B00AN5RX70","PowerStop Z17 Replacement Brake Pad & Rotor Kit Front KOE109 | Scion xB 2004-06","Autospecialty KOE109 1-Click OE Replacement Brake Kit","KOE109"],
 ["B000NSND2G","ACDelco Professional 18E824 (19157871) Rear Passenger Side Drum Brake Wheel Cylinder","ACDelco 18E824 Professional Rear Passenger Side Drum Brake Wheel Cylinder","18E824"],
 ["B004JAXEOQ","Wagner QuickStop Brake Z832 Drum Brake Shoe | Compatible with 2004-2006 Scion xB","Wagner QuickStop Z832 Brake Shoe Set, Rear","Z832"],
 ["B000IYKXDW","Raybestos R-Line Automotive Replacement Rear Parking Brake Hardware Kit for Select Scion, Toyota (H17387)","Raybestos H17387 Professional Grade Drum Brake Hardware Kit","H17387"],
 ["B000NSND3A","ACDelco Professional 18E825 (19157872) Rear Driver Side Drum Brake Wheel Cylinder","ACDelco 18E825 Professional Rear Driver Side Drum Brake Wheel Cylinder","18E825"]];
 const other=Array.from({length:10},(_,i)=>["B000OTHER"+i,"image","Fixture household product "+i,""]);
 const text=[...automotive,...other].map(([asin,title,original],i)=>"["+title+"](https://www.amazon.com/dp/"+asin+"?ref_=ppx_printOD_image_mob_b_fed_asin_title_"+i+"_0) ([image](https://m.media-amazon.com/images/I/fixture.jpg))\n\n["+original+"](https://www.amazon.com/dp/"+asin+"?ref_=ppx_printOD_title_mob_b_fed_asin_title_"+i+"_0)\n\nSold by: [Fixture](https://www.amazon.com/gp/aag/main?seller=TEST)\n\nSupplied by: Other").join("\n\n###\n\n");
 const r=c.parseDocumentCandidates(text);
 assert.equal(r.kind,"part");assert.equal(r.receipt,null);assert.equal(r.listingProducts,15);assert.equal(r.items.length,15);
 assert.deepEqual(r.items.filter(i=>i.automotiveSuggestion).map(i=>[i.productSpec.asin,i.partNumber]),automotive.map(x=>[x[0],x[3]]));
 assert.ok(r.items.every(i=>i.quantity===null&&i.unitCost===null));assert.equal(r.items[0].description,automotive[0][2]);assert.equal(r.items[0].productSpec.listingTitles.length,2);
 const single=c.parseDocumentCandidates("[https://www.amazon.com/dp/B000IYKXDW](https://www.amazon.com/dp/B000IYKXDW)");
 assert.equal(single.items.length,1);assert.equal(single.product.asin,"B000IYKXDW");assert.equal(single.product.linkOnly,true);assert.equal(single.product.partNumber,"");
 const prior={id:1,description:"Existing brake hardware",partNumber:"H17387",quantity:3,unitCost:12,vehicleCompatibility:"Scion xB",productSpec:{brand:"Raybestos",weight:"1 lb",rawText:"Prior specifications"}};
 const updated=s.mergeListingReference(prior,r.items[3].productSpec);
 assert.equal(updated.productSpec.asin,"B000IYKXDW");assert.equal(updated.productSpec.weight,"1 lb");assert.equal(updated.quantity,3);assert.equal(updated.unitCost,12);assert.equal(updated.description,prior.description);
 assert.throws(()=>s.mergeListingReference({...prior,productSpec:{asin:"B000WRONG1"}},r.items[3].productSpec));
 const conflict=c.parseDocumentCandidates("[Wagner Z832](https://www.amazon.com/dp/B004JAXEOQ)\n[Wagner Z833](https://www.amazon.com/dp/B004JAXEOQ)");
 assert.equal(conflict.items[0].partEligible,false);assert.equal(conflict.items[0].identityConflict,true);
});


test("inventory live scanner is wired to the deployed local decoder, with explicit photo fallback",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 const worker=readFileSync(new URL("../worker.js",import.meta.url),"utf8");
 const sw=readFileSync(new URL("../scripts/garage-sw.template.js",import.meta.url),"utf8");
 assert.ok(worker.includes('"zxing.min.js":"text/javascript; charset=utf-8"'));
 assert.ok(sw.includes('"/garage-ui-v1/zxing.min.js"'));
 assert.ok(html.includes('@click="openBarcodeInventory(true)"'));
 assert.ok(html.includes('x-ref="inventoryBarcodeVideo" autoplay muted playsinline'));
 const camera=html.match(/<input\b[^>]*aria-label="Take barcode photo"[^>]*>/)?.[0],photo=html.match(/<input\b[^>]*aria-label="Choose barcode photo"[^>]*>/)?.[0];
 assert.ok(camera&&photo,"Both photo choices must be available");
 assert.match(camera,/capture="environment"/);
 assert.doesNotMatch(photo,/\bcapture\s*=/);
 for(const input of [camera,photo]){assert.match(input,/accept="image\/\*"/);assert.match(input,/@change="scanInventoryBarcode\(\$event\)"/);}
 assert.ok(html.includes('if(!modals.newPart&&inventoryBarcodeLive)stopInventoryBarcode()'));
 assert.equal(typeof globalThis.MotorNoteCapture.startLiveBarcode,"function");
});

test("Universal Import recognizes supported non-Amazon URLs without inventing identity",()=>{
 const c=globalThis.MotorNoteCapture;
 const url="https://www.powerstop.com/product/fixture";
 const p=c.parseDocumentCandidates(url);
 assert.equal(p.kind,"part");assert.equal(p.product.provider,"Public product page");
 assert.equal(p.product.sourceUrl,url);assert.equal(p.product.linkOnly,true);
 assert.equal(p.product.partNumber,"");assert.equal(p.items[0].quantity,null);
 assert.equal(p.items[0].unitCost,null);
 for(const invalid of ["https://www.powerstop.com.example.org/product/fixture","https://www.powerstop.com/account/orders","http://www.powerstop.com/product/fixture","https://127.0.0.1/product","https://user:secret@www.powerstop.com/product/fixture"])assert.throws(()=>c.parseDocumentCandidates(invalid));
});
