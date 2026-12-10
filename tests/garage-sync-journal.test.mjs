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
