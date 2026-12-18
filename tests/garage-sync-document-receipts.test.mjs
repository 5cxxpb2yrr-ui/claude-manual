import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {createDocumentCodec,decodeDocumentPage} from "../public/garage-sync-document-codec.mjs";

const original=Buffer.from("Synthetic original");
const sha256=createHash("sha256").update(original).digest("hex");
const full={id:"document-"+sha256,source:{sha256,size:original.length,type:"application/pdf",name:"fixture.pdf",base64:original.toString("base64")}};
const {base64,...metadata}=full.source;
const ref={...full,source:{...metadata,syncFileRef:1}};
const batch=(row,id="local")=>({id,operations:[{collection:"sourceDocuments",kind:"create",recordId:row.id,after:row}]});
const entry=(deviceId,id)=>({deviceId,id,batch:batch(ref,id)});

test("a verified local receipt can reuse journal bytes, but a remote entry still downloads",async()=>{
 let reads=0;
 const freshCodec=()=>createDocumentCodec({download:async()=>{reads++;return original;}});
 const result=await decodeDocumentPage({entries:[entry("phone","local"),entry("tablet","remote")]},freshCodec(),{deviceId:"phone",pending:[batch(full)],freshCodec});
 assert.deepEqual(result.entries.map(e=>e.batch),[batch(full),batch(full,"remote")]);
 assert.equal(reads,1);
});

test("receipt recovery cannot reuse corrupt local bytes or a nonmatching operation",async()=>{
 let reads=0;
 const freshCodec=()=>createDocumentCodec({download:async()=>{reads++;return original;}});
 const incoming={entries:[entry("phone","local")]};
 const bad={...full,source:{...full.source,base64:Buffer.alloc(original.length).toString("base64")}};
 await assert.rejects(decodeDocumentPage(incoming,freshCodec(),{deviceId:"phone",pending:[batch(bad)],freshCodec}),/checksum/);
 assert.equal(reads,0);
 const result=await decodeDocumentPage(incoming,freshCodec(),{deviceId:"phone",pending:[batch(full,"unrelated")],freshCodec});
 assert.deepEqual(result.entries[0].batch,batch(full));assert.equal(reads,1);
});
