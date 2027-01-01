// Bounded live illustration acceptance against the manifest-verified corpus.
// Fixed review leads checked against the pinned revision; no manual bytes in Git or logs.
import assert from "node:assert/strict";
import {createFactoryCorpusAdapter} from "../public/factory-corpus-adapter.mjs";

export const illustrationCases=Object.freeze({
 "scion-xb":Object.freeze({
  1873:["G04227366.gif"],1874:["G04227367.gif"],
  1876:["G04227373.gif","G04227374.gif"],
  1877:["G04227375.gif","G04227376.gif","G04227377.gif","G04227378.gif"],
  1881:["G04227405.gif","G04227406.gif","G04227407.gif"],
  2720:["G04226749.gif"],2721:["G04226750.gif","G04226751.gif","G04226752.gif"],
  2722:["G04226753.gif","G04226754.gif"],2723:["G04226755.gif","G04226756.gif","G04226757.gif"]
 }),
 "subaru-crosstrek":Object.freeze({
  7655:["G11252907.jpeg"],7656:[],7657:["G11252908.png"],
  7658:["G11252909.jpeg"],7659:[],7660:["G11252908.png"],
  14687:["G11246458.png","G12399174.png"],14688:[]
 })
});
const roots={"scion-xb":"/m/scion-service-manual/2006%20Scion%20xB%20Standard/images/","subaru-crosstrek":"/m/subaru-service-manual/2019%20Subaru%20Crosstrek%20Limited/images/"};
export function verifyImageSignature(name,type,bytes){
 const b=Buffer.from(bytes);
 assert.ok(b.length>=16&&b.length<=8*1024*1024,"Illustration byte size outside audit bounds");
 if(name.endsWith(".gif")){
  assert.match(type,/^image\/gif(?:;|$)/i);
  assert.ok(["GIF87a","GIF89a"].includes(b.subarray(0,6).toString("ascii")),"Invalid GIF signature");
 }else if(name.endsWith(".jpeg")){
  assert.match(type,/^image\/jpeg(?:;|$)/i);
  assert.equal(b.subarray(0,3).toString("hex"),"ffd8ff");
 }else if(name.endsWith(".png")){
  assert.match(type,/^image\/png(?:;|$)/i);
  assert.equal(b.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
 }else throw Error("Unexpected illustration format");
}
export async function auditIllustrationCoverage(adapter,readImage){
 let sources=0,associations=0,withoutImages=0;
 const verified=new Set();
 for(const [vehicle,pages] of Object.entries(illustrationCases)){
  for(const [page,names] of Object.entries(pages)){
   const sourceId=vehicle+":page:"+page;
   const ref=await adapter.loadSource(vehicle,sourceId);
   assert.ok(ref&&ref.id===sourceId&&ref.source.id===sourceId&&ref.vehicleId===vehicle&&ref.executionEnabled===false,"Unexpected source identity");
   assert.deepEqual(ref.diagrams.map(d=>d.path).sort(),names.map(n=>"images/"+n).sort(),"Exact illustration inventory changed: "+sourceId);
   sources++;
   if(!names.length)withoutImages++;
   for(const name of names){
    const path=roots[vehicle]+name;
    const matches=ref.diagrams.filter(d=>d.path==="images/"+name&&d.assetExists===true&&d.url===path);
    assert.equal(matches.length,1,"Missing or ambiguous image reference: "+sourceId);
    assert.ok(matches[0].id.startsWith(sourceId+":"),"Illustration source identity mismatch");
    associations++;
    if(verified.has(path))continue;
    const {type,bytes}=await readImage(path);
    verifyImageSignature(name,type,bytes);
    verified.add(path);
   }
  }
 }
 return {sources,associations,withoutImages,uniqueImages:verified.size,status:"review-required",executionEnabled:false};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const base=process.env.MOTORNOTE_AUDIT_BASE;
 assert.match(base||"",/^https:\/\/[a-z0-9][a-z0-9-]*-claude-manual\.phillipstg\.workers\.dev$/,"Protected Worker Preview only");
 const id=process.env.MOTORNOTE_ACCESS_CLIENT_ID,secret=process.env.MOTORNOTE_ACCESS_CLIENT_SECRET;
 assert.ok(id&&secret,"Preview credentials required");
 const auth={"CF-Access-Client-Id":id,"CF-Access-Client-Secret":secret};
 const request=(path,headers)=>fetch(base+path,{redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(90000),headers});
 const adapter=createFactoryCorpusAdapter({fetcher:(path)=>{
  assert.match(path,/^\/api\/factory-corpus\/(?:manifest\.json|(?:scion-xb|subaru-crosstrek)\/(?:source-directory|evidence-\d{4})\.json)$/);
  return request(path,{...auth,Accept:"application/json"});
 }});
 const allowed=new Set(Object.entries(illustrationCases).flatMap(([v,pages])=>Object.values(pages).flat().map(n=>roots[v]+n)));
 try{
  const result=await auditIllustrationCoverage(adapter,async path=>{
   assert.ok(allowed.has(path),"Non-audit asset path rejected");
   const anonymous=await request(path,{});
   assert.ok([302,303,307,308,401,403].includes(anonymous.status),"Anonymous illustration access not denied");
   await anonymous.body?.cancel();
   const response=await request(path,auth);
   assert.equal(response.status,200,"Protected image retrieval failed");
   const reader=response.body.getReader(),chunks=[];
   let length=0;
   try{
    while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;assert.ok(length<=8*1024*1024,"Image exceeds audit limit");chunks.push(Buffer.from(value));}
   }finally{await reader.cancel();}
   return {type:response.headers.get("content-type")||"",bytes:Buffer.concat(chunks,length)};
  });
  console.log("FACTORY_ILLUSTRATION_AUDIT "+JSON.stringify(result));
 }catch(e){console.error("Protected illustration audit failed: "+e.name);process.exitCode=1;}
}
