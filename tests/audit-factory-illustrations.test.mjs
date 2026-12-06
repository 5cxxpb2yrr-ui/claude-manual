import test from "node:test";
import assert from "node:assert/strict";
import {auditIllustrationCoverage,illustrationCases,verifyImageSignature} from "../scripts/audit-factory-illustrations.mjs";
const roots={"scion-xb":"/m/scion-service-manual/2006%20Scion%20xB%20Standard/images/","subaru-crosstrek":"/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/images/"};
function fixture(path){
 const ext=path.split(".").at(-1);
 const signatures={gif:Buffer.from("GIF89a"),png:Buffer.from("89504e470d0a1a0a","hex"),jpeg:Buffer.from("ffd8ff","hex")};
 return {type:"image/"+ext,bytes:Buffer.concat([signatures[ext],Buffer.alloc(20)])};
}
function adapter({omit=false,wrongVehicle=false}={}){
 return {async loadSource(v,id){
  const names=illustrationCases[v][id.split(":").at(-1)];
  return {id,vehicleId:wrongVehicle?"other":v,source:{id},executionEnabled:false,diagrams:(omit?[]:names).map((n,i)=>({id:id+":image:"+i,path:"images/"+n,assetExists:true,url:roots[v]+n}))};
 }};
}
test("illustration audit preserves exact page inventory, counts empty pages and deduplicates shared bytes",async()=>{
 const seen=[];
 const report=await auditIllustrationCoverage(adapter(),async path=>{seen.push(path);return fixture(path);});
 assert.equal(report.sources,17);
 assert.equal(report.associations,26);
 assert.equal(report.withoutImages,3);
 assert.equal(report.uniqueImages,25);
 assert.equal(new Set(seen).size,seen.length);
 assert.equal(report.executionEnabled,false);
});
test("audit rejects missing and wrong-vehicle illustration evidence",async()=>{
 await assert.rejects(auditIllustrationCoverage(adapter({omit:true}),async p=>fixture(p)),/inventory changed/);
 await assert.rejects(auditIllustrationCoverage(adapter({wrongVehicle:true}),async p=>fixture(p)),/identity/);
});
test("image signatures reject HTML, incorrect formats and corrupt content",()=>{
 for(const name of ["test.gif","test.png","test.jpeg"]){const v=fixture(name);verifyImageSignature(name,v.type,v.bytes);}
 assert.throws(()=>verifyImageSignature("test.png","text/html",Buffer.alloc(32)));
 assert.throws(()=>verifyImageSignature("test.gif","image/gif",Buffer.alloc(32)));
 assert.throws(()=>verifyImageSignature("test.jpeg","image/jpeg",Buffer.alloc(32)));
});
