import fs from "node:fs";
import {createHash} from "node:crypto";
import {validManifest} from "../factory-corpus-gateway.mjs";
export function checkManifest(m){
 if(!validManifest(m))throw Error("Pinned manifest rejected");
 for(const vehicle of ["scion-xb","subaru-crosstrek"]){
  const files=m.vehicles[vehicle].files;
  if(!files.some(f=>f.path==="evidence-0000.json"))throw Error("Missing initial evidence shard");
  const oversized=files.filter(f=>f.bytes>32*1024*1024);
  console.log(vehicle+" manifest entries: "+files.length+"; oversized: "+oversized.length);
 }
}
// Additional live checks for the partitioned release. No evidence bodies in logs.
export function checkTargetedFile(m,raw,vehicle,name){
 if(!["scion-xb","subaru-crosstrek"].includes(vehicle)||!validManifest(m))throw Error("Invalid pinned release");
 const files=m.vehicles[vehicle].files,entry=files.find(f=>f.path===name);
 if(!entry||raw.length!==entry.bytes||createHash("sha256").update(raw).digest("hex")!==entry.sha256)throw Error("Targeted file integrity mismatch");
 const obj=JSON.parse(raw),belongs=id=>typeof id==="string"&&new RegExp("^"+vehicle+":page:[1-9]\\d*$").test(id);
 if(name==="source-directory.json"){
  if(obj.schemaVersion!==1||obj.vehicleId!==vehicle||obj.review!=="candidate"||obj.executionEnabled!==false||!obj.sources||Object.keys(obj.sources).length!==m.vehicles[vehicle].counts?.pages||obj.relationshipCount!==m.vehicles[vehicle].counts?.relationship_candidates)throw Error("Invalid source directory");
  const listed=new Map(files.map(f=>[f.path,f]));
  for(const [id,row] of Object.entries(obj.sources)){
   if(!belongs(id)||!/^evidence-\d{4}\.json$/.test(row.evidence)||!listed.has(row.evidence)||!Array.isArray(row.relationships)||row.relationships.some(n=>!/^relationships-\d{4}\.json$/.test(n)||!listed.has(n)||listed.get(n).bytes>2*1024*1024))throw Error("Invalid directory mapping");
  }
  console.log("Verified "+vehicle+" directory: "+Object.keys(obj.sources).length+" sources");
 }else if(name==="relationships-0000.json"){
  if(raw.length>2*1024*1024||!Array.isArray(obj)||!obj.length||obj.some(r=>!belongs(r.sourceId)||(r.targetId!==undefined&&!belongs(r.targetId))||r.executionEnabled===true))throw Error("Invalid relationship partition");
  console.log("Verified "+vehicle+" first relationship partition: "+obj.length+" candidates");
 }else throw Error("Unsupported targeted file");
}
export function checkShard(m,raw,vehicle){
 if(!["scion-xb","subaru-crosstrek"].includes(vehicle))throw Error("Invalid vehicle");
 if(!validManifest(m))throw Error("Pinned manifest rejected");
 const e=m.vehicles[vehicle].files.find(f=>f.path==="evidence-0000.json");
 if(!e||raw.length!==e.bytes||createHash("sha256").update(raw).digest("hex")!==e.sha256)throw Error("Shard integrity mismatch");
 const rows=JSON.parse(raw);
 if(!Array.isArray(rows)||!rows.length||rows.some(r=>!r.source?.id?.startsWith(vehicle+":page:")))throw Error("Vehicle isolation check failed");
 console.log("Verified "+vehicle+" evidence shard: "+rows.length+" sources");
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const [mode,manifest,shard,vehicle,name]=process.argv.slice(2);
 const m=JSON.parse(fs.readFileSync(manifest,"utf8"));
 if(mode==="manifest")checkManifest(m);
 else if(mode==="shard")checkShard(m,fs.readFileSync(shard),vehicle);
 else if(mode==="targeted")checkTargetedFile(m,fs.readFileSync(shard),vehicle,name);
 else throw Error("Invalid verification mode");
}
