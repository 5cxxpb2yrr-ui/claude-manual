import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import "../public/inventory-capture.js";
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
 assert.ok(html.includes("Identify document from text"));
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
 for(const token of ["receiptFile(file)","extractPdfText(file,progress)","extractImageText(file,progress)","await file.text()","duplicateReceipt(this.intakeSource,this.vendorOrders)","this.vendorDraft.receiptSource=this.intakeSource","this.intakeBusy=false"])assert.ok(route.includes(token),token);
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
 assert.ok(review.includes("confirm("));assert.ok(review.includes("new File([text]"));assert.ok(review.includes("validateDraft({...draft,receiptSource:source}"));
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
