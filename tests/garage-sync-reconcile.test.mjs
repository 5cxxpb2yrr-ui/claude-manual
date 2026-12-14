import test from "node:test";
import assert from "node:assert/strict";
import {planReconciliation as plan} from "../garage-sync-reconcile.mjs";
const baseline=()=>({revision:0,state:{vehicles:[{id:"v1",name:"Car"},{id:"v2",name:"Truck"}],inventory:[{id:"p",quantity:2}],inventoryLedger:[]},tombstones:[],applied:[]});
const batch=(id,operations,extra={})=>({version:1,id,reviewRequired:false,reason:"Edit",operations,...extra});
const opts=(deviceId="phone",baseRevision=0,validateState=()=>[])=>({deviceId,baseRevision,validateState});
const update=(id,name)=>({collection:"vehicles",kind:"update",recordId:id,before:{id,name:id==="v1"?"Car":"Truck"},after:{id,name}});
test("different records commute from an older revision; same-record edits require review",()=>{
 const start=baseline(),a=batch("a",[update("v1","Scion")]),b=batch("b",[update("v2","Subaru")]);
 const first=plan(start,a,opts());assert.equal(first.status,"candidate");assert.equal(first.revision,1);
 const second=plan(first.next,b,opts("tablet"));assert.equal(second.status,"candidate");assert.equal(second.revision,2);
 assert.deepEqual(second.next.state.vehicles.map(v=>v.name),["Scion","Subaru"]);
 assert.equal(plan(first.next,batch("c",[update("v1","Other")]),opts("tablet")).conflict.code,"stale-record");
 assert.equal(start.state.vehicles[0].name,"Car");
 assert.equal(plan(first.next,a,opts()).status,"duplicate");
 assert.equal(plan(first.next,batch("a",[update("v1","Different")]),opts()).conflict.code,"operation-id-reuse");
});
test("deleted identities cannot be recreated, even after reconnect",()=>{
 const start=baseline(),del=batch("d",[{collection:"vehicles",kind:"delete",recordId:"v1",before:start.state.vehicles[0]}]);
 const first=plan(start,del,opts());assert.equal(first.status,"candidate");assert.deepEqual(first.next.tombstones,[{collection:"vehicles",recordId:"v1",revision:1}]);
 const recreate=batch("r",[{collection:"vehicles",kind:"create",recordId:"v1",after:{id:"v1",name:"Car"}}]);
 assert.equal(plan(first.next,recreate,opts("tablet",1)).conflict.code,"deleted-record");
 assert.equal(plan(first.next,batch("e",[update("v1","Other")]),opts("tablet")).conflict.code,"missing-or-deleted");
});
test("batch is all-or-nothing and stock integrity validator is mandatory",()=>{
 const start=baseline(),before=JSON.stringify(start);
 const b=batch("i",[{collection:"inventory",kind:"update",recordId:"p",before:{id:"p",quantity:2},after:{id:"p",quantity:-1}}, {collection:"inventoryLedger",kind:"create",recordId:"l",after:{id:"l"}}]);
 assert.equal(plan(start,b,{deviceId:"phone",baseRevision:0}).conflict.code,"validator-required");
 assert.equal(plan(start,b,opts("phone",0,s=>s.inventory.some(p=>p.quantity<0)?["negative"]:[])).conflict.code,"state-integrity");
 assert.equal(JSON.stringify(start),before);
});
test("restore, ambiguous collection replacement, future revision and ledger edits are rejected",()=>{
 const start=baseline();start.state.inventoryLedger=[{id:"l"}];
 assert.equal(plan(start,batch("r",[update("v1","New")],{reviewRequired:true}),opts()).conflict.code,"restore-review");
 assert.equal(plan(start,batch("c",[{collection:"inventory",kind:"replace-collection",before:[],after:[]}]),opts()).conflict.code,"collection-review");
 assert.equal(plan(start,batch("a",[update("v1","New")]),opts("phone",1)).conflict.code,"invalid-batch");
 assert.equal(plan(start,batch("d",[{collection:"inventoryLedger",kind:"delete",recordId:"l",before:{id:"l"}}]),opts()).conflict.code,"immutable-ledger");
});
test("independent creates commute without losing either record",()=>{
 const start=baseline(),add=id=>batch(id,[{collection:"vehicles",kind:"create",recordId:id,after:{id}},{collection:"vehicles",kind:"order",before:["v1","v2"],after:["v1","v2",id]}]);
 const first=plan(start,add("v3"),opts());const second=plan(first.next,add("v4"),opts("tablet"));
 assert.equal(second.status,"candidate");assert.deepEqual(second.next.state.vehicles.map(v=>v.id),["v1","v2","v3","v4"]);
});


test("only lossless inventory quantity representation differences can pass the stale-record guard",()=>{
 const start=baseline();start.state.inventory=[{id:"p",quantity:2,description:"Part"}];
 const operation={collection:"inventory",kind:"update",recordId:"p",before:{id:"p",quantity:"2",description:"Part"},after:{id:"p",quantity:1,description:"Part"}};
 const input=batch("representation",[operation]),before=JSON.stringify(start);const result=plan(start,input,opts());assert.equal(result.status,"candidate");assert.equal(result.next.state.inventory[0].quantity,1);assert.equal(JSON.stringify(start),before);
 for(const qty of ["3","2.0","02","",null,3])assert.equal(plan(start,batch("different",[{...operation,before:{...operation.before,quantity:qty}}]),opts()).conflict.code,"stale-record");
 assert.equal(plan(start,batch("other-field",[{...operation,before:{...operation.before,description:"Different"}}]),opts()).conflict.code,"stale-record");
 assert.equal(plan(start,input,opts("phone",0,()=>["ledger mismatch"])).conflict.code,"state-integrity");
});
