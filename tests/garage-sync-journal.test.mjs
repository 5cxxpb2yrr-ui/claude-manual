import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const m={exports:{}};new Function("module",readFileSync(new URL("../public/garage-backup.js",import.meta.url),"utf8"))(m);const B=m.exports;
const options={id:"test-operation",sequence:1,reason:"Inventory change"};
const before={schemaVersion:9,inventory:[{id:"a",quantity:2},{id:"b",quantity:1}],inventoryLedger:[{id:"l1"}],archivedMaintenance:[]};
test("first save and timestamp-only changes do not invent operations",()=>{
 assert.equal(B.buildChangeBatch(null,before,options),null);
 assert.equal(B.buildChangeBatch(before,{...before,savedAt:"later"},options),null);
});
test("stock and ledger edits form one detached batch with deletion evidence",()=>{
 const after={...before,inventory:[{id:"a",quantity:1},{id:"c",quantity:3}],inventoryLedger:[...before.inventoryLedger,{id:"l2"}],savedAt:"2026-12-10T21:55:00Z"};
 const batch=B.buildChangeBatch(before,after,options);
 assert.equal(batch.id,options.id);assert.equal(batch.sequence,1);
 assert.deepEqual(batch.operations.filter(o=>o.kind!=="order").map(o=>[o.collection,o.kind,o.recordId]),[["inventory","delete","b"],["inventory","update","a"],["inventory","create","c"],["inventoryLedger","create","l2"]]);
 assert.equal(batch.operations[0].before.quantity,1);
 after.inventory[0].quantity=99;
 assert.equal(batch.operations.find(o=>o.kind==="update").after.quantity,1);
});
test("records without unique IDs are retained as explicit collection changes",()=>{
 const a={archivedMaintenance:[{vehicleId:"v",scheduleId:"s"}]},b={archivedMaintenance:[]};
 assert.deepEqual(B.buildChangeBatch(a,b,options).operations,[{collection:"archivedMaintenance",kind:"replace-collection",before:a.archivedMaintenance,after:[]}]);
});
test("reordering and manual restore are explicit; restore is never silently transferable",()=>{
 const b={...before,inventory:[...before.inventory].reverse()};
 assert.deepEqual(B.buildChangeBatch(before,b,options).operations,[{collection:"inventory",kind:"order",before:["a","b"],after:["b","a"]}]);
 const restore=B.buildChangeBatch(before,before,{...options,reason:"Backup recovery"});
 assert.equal(restore.reviewRequired,true);assert.deepEqual(restore.operations,[]);
});

test("journal summary counts batches and operations, limits recent history and omits record payloads",()=>{
 const make=(sequence,reviewRequired=false)=>({key:"sync-journal-v1:id-"+sequence,value:{version:1,id:"id-"+sequence,sequence,createdAt:"2026-12-10T21:55:00Z",reviewRequired,operations:[{kind:"update",after:{secret:"private"}}]}});
 const rows=[make(2),make(1,true),make(3)];
 const summary=B.summarizeJournal(rows,2);
 assert.equal(summary.batches,3);assert.equal(summary.operations,3);assert.equal(summary.reviewRequired,1);assert.equal(summary.latestSequence,3);
 assert.deepEqual(summary.recent.map(r=>r.sequence),[3,2]);
 assert.equal(summary.recent[0].counts.update,1);
 assert.ok(!JSON.stringify(summary).includes("private"));
 assert.throws(()=>B.summarizeJournal([rows[0],rows[0]]),/Invalid local change journal/);
 assert.deepEqual(B.summarizeJournal([]),{batches:0,operations:0,reviewRequired:0,latestSequence:0,recent:[]});
});
test("synchronization modal explicitly distinguishes local journal from remote transfers",()=>{
 const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
 assert.ok(html.includes('aria-label="Synchronization journal"'));
 assert.ok(html.includes("Remote synchronization is not enabled until checked. Changes stay on this device."));
 assert.ok(html.includes("Protected preview synchronization · explicit actions only"));
 assert.ok(html.includes('aria-label="Synchronization controls"'));
 assert.ok(html.includes("runSyncAction('status')"));
 assert.ok(html.includes("runSyncAction('sync')"));
 assert.ok(html.includes("runSyncAction('confirm')"));
 assert.ok(html.includes("runSyncAction('resolve')"));
 assert.ok(html.includes("syncBaselineConfirmed"));
 assert.ok(html.includes("syncReloadRequired"));
 assert.ok(html.includes("Last successful synchronization: Not available"));
 assert.ok(html.includes("MotorNoteBackup.readJournalSummary(this.garageDB)"));
});


test("batch detail exposes before and after quantity and ledger evidence without raw attachments",()=>{
 const batch={version:1,id:"detail",sequence:11,reason:"Stock use",operations:[{kind:"update",collection:"inventory",recordId:"p",before:{id:"p",description:"Filter",quantity:2,notes:"PRIVATE-BEFORE"},after:{id:"p",description:"Filter",quantity:1,notes:"PRIVATE-AFTER"}},{kind:"create",collection:"inventoryLedger",recordId:"l",after:{id:"l",before:{onHand:2,reserved:0},after:{onHand:1,reserved:0},delta:{onHand:-1,reserved:0}}},{kind:"order",collection:"inventoryLedger",before:[],after:["l"]}]};
 const before=JSON.stringify(batch),detail=B.describeJournalBatch(batch);assert.equal(detail.sequence,11);assert.equal(detail.operations[0].label,"Filter");assert.deepEqual(detail.operations[0].changes,[{field:"quantity",before:"2",after:"1"}]);assert.deepEqual(detail.operations[0].otherFields,["notes"]);assert.ok(detail.operations[1].changes.some(c=>c.field==="after.onHand"&&c.after==="1"));assert.equal(detail.operations[2].summary,"0 → 1 records");assert.ok(!JSON.stringify(detail).includes("PRIVATE"));assert.equal(JSON.stringify(batch),before);
});
test("journal rows and conflict diagnostics open a read-only batch modal",()=>{const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");assert.ok(html.includes('aria-label="Journal batch details"'));assert.ok(html.includes("openSyncBatch(row.sequence)"));assert.ok(html.includes("openSyncBatch(syncConflictReport.diagnostic.sequence)"));});
