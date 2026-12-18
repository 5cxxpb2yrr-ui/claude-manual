import test from "node:test";
import assert from "node:assert/strict";
import {initializeRevision,readRevision,persistRevision} from "../garage-sync-persistence.mjs";
const user="a".repeat(64),other="b".repeat(64);
const baseline=()=>({vehicles:[{id:"a",name:"A"},{id:"b",name:"B"}],inventory:[],inventoryLedger:[]});
const validateState=s=>s.inventory.some(x=>x.quantity<0)?["negative"]:[];
const opts=(deviceId="phone",baseRevision=0)=>({deviceId,baseRevision,validateState});
const batch=(id,recordId,name)=>({version:1,id,reviewRequired:false,reason:"Edit",operations:[{kind:"update",collection:"vehicles",recordId,before:{id:recordId,name:recordId.toUpperCase()},after:{id:recordId,name}}]});
function bucket(){
 const data=new Map();let seq=0;
 return {async get(k){const r=data.get(k);return r?{etag:r.etag,size:r.bytes.length,text:async()=>new TextDecoder().decode(r.bytes),arrayBuffer:async()=>r.bytes.buffer.slice(r.bytes.byteOffset,r.bytes.byteOffset+r.bytes.byteLength)}:null;},
 async put(k,bytes,{onlyIf}){
 const old=data.get(k);if(onlyIf.etagDoesNotMatch==="*"&&old)return null;
 if(onlyIf.etagMatches!==undefined&&old?.etag!==onlyIf.etagMatches)return null;
 const etag=String(++seq);data.set(k,{etag,bytes:bytes.slice()});return {etag};
 }};
}
test("explicit initialization, principal isolation, and no baseline overwrite",async()=>{
 const b=bucket();assert.equal((await persistRevision(b,user,batch("one","a","X"),opts())).status,"baseline-required");
 assert.equal((await initializeRevision(b,user,baseline(),validateState)).status,"initialized");
 assert.equal((await initializeRevision(b,user,{vehicles:[],inventory:[]},validateState)).status,"already-initialized");
 assert.equal((await readRevision(b,user)).current.state.vehicles.length,2);
 assert.equal(await readRevision(b,other),null);
});
test("concurrent independent commits use CAS and preserve both edits",async()=>{
 const b=bucket();await initializeRevision(b,user,baseline(),validateState);
 const results=await Promise.all([persistRevision(b,user,batch("one","a","X"),opts()),persistRevision(b,user,batch("two","b","Y"),opts("tablet"))]);
 assert.deepEqual(results.map(x=>x.status),["committed","committed"]);
 const saved=await readRevision(b,user);assert.equal(saved.current.revision,2);
 assert.deepEqual(saved.current.state.vehicles.map(x=>x.name),["X","Y"]);assert.equal(saved.history.length,2);
});
test("replayed commit after lost response is duplicate and stale edits do not write",async()=>{
 const b=bucket();await initializeRevision(b,user,baseline(),validateState);
 const operation=batch("one","a","X");await persistRevision(b,user,operation,opts());
 assert.equal((await persistRevision(b,user,operation,opts())).status,"duplicate");
 assert.equal((await persistRevision(b,user,batch("two","a","Y"),opts("tablet"))).conflict.code,"stale-record");
 assert.equal((await readRevision(b,user)).current.revision,1);
});
test("tombstones persist and invalid inventory changes leave storage unchanged",async()=>{
 const b=bucket();await initializeRevision(b,user,baseline(),validateState);
 const del={version:1,id:"del",reviewRequired:false,reason:"Edit",operations:[{kind:"delete",collection:"vehicles",recordId:"a",before:{id:"a",name:"A"}}]};
 await persistRevision(b,user,del,opts());
 const before=await readRevision(b,user);assert.equal(before.current.tombstones.length,1);
 const invalid={version:1,id:"bad",reviewRequired:false,reason:"Edit",operations:[{kind:"create",collection:"inventory",recordId:"p",after:{id:"p",quantity:-1}}]};
 assert.equal((await persistRevision(b,user,invalid,opts("phone",1))).conflict.code,"state-integrity");
 assert.deepEqual(await readRevision(b,user),before);
});

test("unrelated revisions verify compact document bytes without rewriting originals",async()=>{
 const {createHash}=await import("node:crypto");
 const b=bucket(),raw=Buffer.alloc(2214931,97),sha256=createHash("sha256").update(raw).digest("hex"),source={sha256,size:raw.length,type:"application/pdf",name:"fixture.pdf",base64:raw.toString("base64")};
 const document={id:"doc",source},state={...baseline(),sourceDocuments:[document],vendorOrders:[{id:"order",receiptSource:{base64:"A".repeat(5900000)}}]};
 await initializeRevision(b,user,state,validateState);
 const initial=(await readRevision(b,user,{compact:true})).current.state.sourceDocuments;
 let originalWrites=0;const put=b.put.bind(b);b.put=async(k,...args)=>{if(k.startsWith("sync-attachments/"))originalWrites++;return put(k,...args);};
 const operation=batch("one","a","X");
 const result=await persistRevision(b,user,operation,{...opts(),compactUnchangedDocuments:true});
 assert.equal(result.status,"committed");
 const saved=await readRevision(b,user,{compact:true});assert.deepEqual(saved.current.state.sourceDocuments,initial);assert.deepEqual(saved.current.state.vendorOrders,state.vendorOrders);assert.equal(originalWrites,0);
 assert.equal((await persistRevision(b,user,operation,{...opts(),compactUnchangedDocuments:true})).status,"duplicate");
 // Simulate a missing original. An unrelated revision must still fail closed.
 const get=b.get.bind(b);b.get=async k=>k.startsWith("sync-attachments/")?null:get(k);
 await assert.rejects(persistRevision(b,user,batch("two","b","Y"),{...opts("phone",1),compactUnchangedDocuments:true}),/Original document bytes unavailable/);
 assert.equal((await readRevision(b,user,{compact:true})).current.revision,1);
});
