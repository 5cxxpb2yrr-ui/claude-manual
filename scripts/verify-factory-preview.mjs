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
 const [mode,manifest,shard,vehicle]=process.argv.slice(2);
 const m=JSON.parse(fs.readFileSync(manifest,"utf8"));
 if(mode==="manifest")checkManifest(m);
 else if(mode==="shard")checkShard(m,fs.readFileSync(shard),vehicle);
 else throw Error("Invalid verification mode");
}
