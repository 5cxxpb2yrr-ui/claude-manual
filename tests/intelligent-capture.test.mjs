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
