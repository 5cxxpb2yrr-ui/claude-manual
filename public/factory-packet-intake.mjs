// V23 candidate-only packet intake. No public-web or owner-data fallback.
import {CORPUS_REVISION,createFactoryCorpusAdapter} from "./factory-corpus-adapter.mjs";
const vehicles=new Set(["scion-xb","subaru-crosstrek"]);
const maxSources=24;
const validId=(vehicle,id)=>typeof id==="string"&&id.startsWith(vehicle+":page:")&&/^[1-9]\d*$/.test(id.slice((vehicle+":page:").length))&&Number.isSafeInteger(Number(id.slice((vehicle+":page:").length)));
const requireThat=(v,m)=>{if(!v)throw Error(m);};

// Only explicitly selected source identities; discovery and review are separate.
// Missing/unavailable sources remain visible and are never silently substituted.
export async function intakePacketSources({vehicleId,objective,sourceIds},{adapter=createFactoryCorpusAdapter()}={}){
 requireThat(vehicles.has(vehicleId),"Unknown vehicle");
 requireThat(typeof objective==="string"&&objective.trim().length>0&&objective.length<=500,"Invalid repair objective");
 requireThat(Array.isArray(sourceIds)&&sourceIds.length>0&&sourceIds.length<=maxSources&&sourceIds.every(id=>validId(vehicleId,id)),"Invalid or foreign source selection");
 const ids=[...new Set(sourceIds)],sources=[],issues=[];
 // Sequential bounded retrieval avoids parallel full-shard memory pressure.
 for(const id of ids){
  let ref;
  try{ref=await adapter.loadSource(vehicleId,id);}
  catch{issues.push({sourceId:id,kind:"unavailable",reason:"Protected corpus retrieval or integrity validation failed"});continue;}
  if(ref===null){issues.push({sourceId:id,kind:"missing",reason:"Selected source is absent from the pinned corpus"});continue;}
  requireThat(ref?.id===id&&ref.source?.id===id&&ref.vehicleId===vehicleId&&ref.corpusRevision===CORPUS_REVISION&&ref.status==="review-required"&&ref.executionEnabled===false&&/^[a-f0-9]{64}$/.test(ref.source.sha256||""),"Foreign or unauthorized packet evidence");
  sources.push(structuredClone(ref));
 }
 return {schemaVersion:1,vehicleId,objective:objective.trim(),corpusRevision:CORPUS_REVISION,selectedSourceIds:ids,sources,issues,
 status:"review-required",executionEnabled:false,selectionResolved:issues.length===0,
 blockers:["Source selection alone does not establish complete procedure coverage, applicability, illustration accuracy or executable repair instructions.",...issues.map(x=>x.reason)]};
}
