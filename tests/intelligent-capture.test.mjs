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
