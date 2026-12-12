import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const capture=createRequire(import.meta.url)("./public/inventory-capture.js");
test("Document follow-up extraction distinguishes deadlines from invoice dates",()=>{
 const value=capture.documentReminderCandidate("Invoice date: 2026-12-08\nReminder: Inspect rear brakes\nFollow-up date: 2027-03-15\nNext service mileage: 150,000 miles\nReminder note: Review shop recommendation");
 assert.deepEqual(value,{title:"Inspect rear brakes",dueDate:"2027-03-15",dueMileage:"150000",note:"Review shop recommendation"});
 assert.deepEqual(capture.documentReminderCandidate("Invoice date: 2026-12-08\nMileage: 140000"),{title:"",dueDate:"",dueMileage:"",note:""});
});
test("Ambiguous and invalid due dates are never selected by extraction",()=>{
 assert.equal(capture.documentReminderCandidate("Follow-up date: 2027-01-01\nWarranty expires: 2027-02-01").dueDate,"");
 assert.equal(capture.documentReminderCandidate("Follow-up date: 2027-02-30").dueDate,"");
 assert.equal(capture.documentReminderCandidate("Reminder: One\nReminder: Two").title,"");
});
test("Explicit warranty or insurance renewal dates may populate an unconfirmed reminder",()=>{
 assert.equal(capture.documentReminderCandidate("Warranty expires: 2027-05-31").dueDate,"2027-05-31");
 assert.equal(capture.documentReminderCandidate("Insurance renewal date: 2027-06-01").dueDate,"2027-06-01");
});
