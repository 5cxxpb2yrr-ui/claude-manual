import {createFactoryCorpusAdapter} from "../public/factory-corpus-adapter.mjs";
import {discoverPacketSources} from "../public/factory-source-discovery.mjs";
import {intakePacketSources} from "../public/factory-packet-intake.mjs";
import {reconcileFactoryReview} from "../public/factory-reconciliation.mjs";

const vehicleId="scion-xb",objective="Replace alternator and drive belt";
// Navigation-index leads, not a claim that these pages contain applicable facts.
// Independent leads measure discovery misses rather than masking them.
// Rechecked against the pinned revision's exact source directory. Overhaul and
// bulletin pages remain comparison/review candidates, not replacement steps.
const leads=[1872,1873,1874,1875,1876,1877,1878,1879,1880,1881,1882,1883,2720,2721,2722,2723,4355,4356,4357,5491,5492,14075].map(n=>vehicleId+":page:"+n);
const count=v=>Array.isArray(v)?v.length:0;
const list=v=>Array.isArray(v)?v:[];
// Bounded relationship review, preserving gaps and never claiming completeness.
export async function auditPacketRelationships(packet,adapter,{limit=4}={}){
 if(!Number.isInteger(limit)||limit<1||limit>4)throw Error("Invalid relationship audit limit");
 const refs=packet.sources,ids=new Set(refs.map(r=>r.id)),selected=refs.filter(r=>r.procedure||list(r.technicalRecords).some(t=>t.kind==="torque")).slice(0,limit);
 const records=[],issues=[],partitions=[];
 for(const ref of selected){
  try{
   const page=await adapter.loadRelationships(packet.vehicleId,ref.id,{partitionOffset:0,partitionLimit:1});
   if(page.status!=="review-required"){issues.push({sourceId:ref.id,kind:page.status});continue;}
   partitions.push({sourceId:ref.id,partitionCount:page.partitionCount,nextOffset:page.nextOffset,recordCount:page.records.length});
   records.push(...page.records);
  }catch{issues.push({sourceId:ref.id,kind:"unavailable"});}
 }
 const unique=[...new Map(records.map(r=>[JSON.stringify(r),r])).values()];
 const report=reconcileFactoryReview(packet.vehicleId,refs,{relationships:unique});
 const counts={};for(const finding of report.findings)counts[finding.code]=(counts[finding.code]||0)+1;
 const externalTargets=new Set();
 for(const ref of refs)for(const link of list(ref.references))if(link.targetExists===true&&!ids.has(link.targetId))externalTargets.add(link.targetId);
 for(const rel of unique){
  const targets=[rel.targetId,...list(rel.candidateProcedureIds).map(id=>id.slice(0,-":procedure".length)),...list(rel.operationCandidates).map(op=>op.procedureId.slice(0,-":procedure".length))];
  for(const id of targets)if(typeof id==="string"&&!ids.has(id))externalTargets.add(id);
 }
 return {status:"review-required",executionEnabled:false,selectedSourceIds:selected.map(r=>r.id),partitions,issues,relationshipCount:unique.length,unreviewedTargetIds:[...externalTargets].sort(),findingCounts:counts,procedureCount:report.procedure.procedures.length,unassignedEvidenceCount:report.procedure.unassigned.length,crossSourceTorqueCount:report.crossSourceTorque.rows.length,unresolvedIllustrationCount:report.illustrations.unresolved.length,limitations:["Only one relationship partition per selected source; other sources and partitions require review","Candidate associations do not authorize repairs"]};
}
export async function auditScionPacket(adapter){
 const discovery=await discoverPacketSources({vehicleId,objective,limit:12},{adapter});
 const discovered=[...new Set(discovery.groups.flatMap(g=>g.candidates.flatMap(c=>c.sourceIds)))];
 const found=new Set(discovered);
 // Keep the audit bounded, include all navigation leads, then a round-robin
 // sample of newly discovered candidates across the component facets.
 const selected=new Set(leads),queues=discovery.groups.map(g=>[...new Set(g.candidates.flatMap(c=>c.sourceIds))].filter(id=>!selected.has(id)));
 for(let i=0;selected.size<24&&queues.some(q=>q.length);i++){
  const q=queues[i%queues.length];if(q.length)selected.add(q.shift());
 }
 const packet=await intakePacketSources({vehicleId,objective,sourceIds:[...selected]},{adapter});
 const rows=packet.sources.map(ref=>({
  sourceId:ref.id,
  discoveryHit:found.has(ref.id),
  procedureItems:Number.isSafeInteger(ref.procedure?.orderedItems)?ref.procedure.orderedItems:0,
  technicalRecords:count(ref.technicalRecords),
  torqueRecords:list(ref.technicalRecords).filter(r=>r.kind==="torque").length+count(ref.figureTorqueRecords),
  toolRecords:list(ref.technicalRecords).filter(r=>r.kind==="tool").length,
  replacementRecords:list(ref.technicalRecords).filter(r=>r.kind==="replacement-part").length,
  diagrams:count(ref.diagrams),
  diagramLinks:list(ref.diagrams).filter(d=>d.assetExists===true&&typeof d.url==="string").length,
  illustrationRelationships:count(ref.illustrationRelationships),
  pageLinks:list(ref.references).filter(r=>r.targetExists===true).length,
  bulletinCandidate:/technical service bulletin|\btsb\b|\beg031[- ]?07\b/i.test([ref.source.title,...list(ref.source.scope),...list(ref.source.breadcrumbs)].filter(v=>typeof v==="string").join(" "))
 }));
 const totals=Object.fromEntries(["procedureItems","technicalRecords","torqueRecords","toolRecords","replacementRecords","diagrams","diagramLinks","illustrationRelationships","pageLinks"].map(k=>[k,rows.reduce((n,r)=>n+r[k],0)]));
 const reconciliation=await auditPacketRelationships(packet,adapter);
 return {reconciliation,corpusRevision:packet.corpusRevision,status:"review-required",executionEnabled:false,
 discovery:discovery.groups.map(g=>({facet:g.label,matchedScopes:g.matchedScopeCount,returnedScopes:g.candidates.length,truncated:g.truncated})),
 unmatchedFacets:discovery.unmatchedFacets,discoveredSourceCount:discovered.length,leadsNotDiscovered:leads.filter(id=>!found.has(id)),
 selectedCount:selected.size,resolvedCount:rows.length,issues:packet.issues.map(x=>({sourceId:x.sourceId,kind:x.kind})),totals,rows,
 bulletinCandidateCount:rows.filter(r=>r.bulletinCandidate).length,
 limitations:["Bounded candidate sample only","Original image bytes and bulletin applicability not verified","No completeness or execution claim"]};
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
 const base=process.env.MOTORNOTE_AUDIT_BASE;
 // Only the immutable, verified Worker preview; never forward Access headers elsewhere.
 if(!/^https:\/\/[a-z0-9][a-z0-9-]*-claude-manual\.phillipstg\.workers\.dev$/.test(base||""))throw Error("Invalid protected Worker Preview origin");
 const clientId=process.env.MOTORNOTE_ACCESS_CLIENT_ID,secret=process.env.MOTORNOTE_ACCESS_CLIENT_SECRET;
 if(!clientId||!secret)throw Error("Audit requires protected preview credentials");
 const adapter=createFactoryCorpusAdapter({fetcher:(path,opts)=>{
  if(!/^\/api\/factory-corpus\/(?:manifest\.json|scion-xb\/(?:component-scope-index|source-directory|evidence-\d{4}|relationships-\d{4})\.json)$/.test(path))throw Error("Unexpected audit request");
  return fetch(base+path,{...opts,redirect:"error",signal:AbortSignal.timeout(90000),headers:{Accept:"application/json","CF-Access-Client-Id":clientId,"CF-Access-Client-Secret":secret}});
 }});
 try{
  const report=await auditScionPacket(adapter);
  // Only fixed labels, source IDs, counts and status. Never original passages, images or credentials.
  console.log("SCION_PACKET_AUDIT "+JSON.stringify(report));
  if(report.issues.some(x=>x.kind==="unavailable")||report.reconciliation.issues.some(x=>x.kind==="unavailable"))throw Error("Protected audit source retrieval failed");
 }catch(e){console.error("Scion packet audit failed; inspect protected retrieval and index validation.");process.exitCode=1;}
}
