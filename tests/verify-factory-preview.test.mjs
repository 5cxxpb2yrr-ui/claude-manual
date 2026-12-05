import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {REVISION} from "../factory-corpus-gateway.mjs";
import {checkManifest,checkShard} from "../scripts/verify-factory-preview.mjs";
function fixture(vehicle="scion-xb"){
 const raw=Buffer.from(JSON.stringify([{source:{id:vehicle+":page:1"}}]));
 const entry={path:"evidence-0000.json",bytes:raw.length,sha256:createHash("sha256").update(raw).digest("hex")};
 const m={schemaVersion:1,corpusRevision:REVISION,status:"candidate-only",executionEnabled:false,vehicles:{"scion-xb":{files:[entry]},"subaru-crosstrek":{files:[entry]}}};
 return {m,raw};
}
test("preview verification accepts matching bytes and vehicle; rejects tampering and cross-vehicle evidence",()=>{
 const {m,raw}=fixture();
 checkManifest(m);checkShard(m,raw,"scion-xb");
 assert.throws(()=>checkShard(m,Buffer.from("[]"),"scion-xb"),/integrity/);
 assert.throws(()=>checkShard(m,raw,"subaru-crosstrek"),/isolation/);
 assert.throws(()=>checkManifest({...m,executionEnabled:true}),/rejected/);
});
