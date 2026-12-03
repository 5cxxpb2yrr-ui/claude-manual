// Candidate-only reconciliation. Never infer operation order across pages or authorize work.
import {CORPUS_REVISION} from "./factory-corpus-adapter.mjs";
const vehicles=new Set(["scion-xb","subaru-crosstrek"]);
const array=v=>Array.isArray(v)?v:[];
const string=v=>typeof v==="string"&&v.trim().length>0;
function requireThat(value,message){if(!value)throw Error(message);}
export function reconcileFactorySources(vehicle,references){
 requireThat(vehicles.has(vehicle)&&Array.isArray(references),"Invalid reconciliation scope");
 const seen=new Set(),procedures=[],unassigned=[],blockers=[],scopes=[];
 for(const ref of references){
  requireThat(ref?.vehicleId===vehicle&&ref.corpusRevision===CORPUS_REVISION&&ref.status==="review-required"&&ref.executionEnabled===false&&ref.source?.id===ref.id&&string(ref.id)&&ref.id.startsWith(vehicle+":page:")&&!seen.has(ref.id),"Foreign, duplicate or unauthorized source");
  seen.add(ref.id);
  const sourceId=ref.id,scope=array(ref.source.scope);
  scopes.push({sourceId,path:scope.filter(string)});
  const proc=ref.procedure,steps=[],ids=new Set();
  const validRecord=r=>r?.sourceId===sourceId&&r.review==="candidate"&&r.executionEnabled===false&&string(r.id)&&r.id.startsWith(sourceId+":");
  const evidence=[...array(ref.technicalRecords),...array(ref.figureTorqueRecords)];
  requireThat(evidence.every(validRecord)&&new Set(evidence.map(r=>r.id)).size===evidence.length,"Invalid candidate evidence identity");
  if(proc){
   requireThat(validRecord(proc),"Invalid candidate procedure identity");
   function walk(nodes,parentStepId=null,depth=0){
    requireThat(depth<=64,"Procedure nesting exceeds limit");
    for(const node of array(nodes)){
     if(!node||typeof node!=="object")continue;
     let parent=parentStepId;
     if(node.kind==="item"){
      requireThat(string(node.id)&&node.id.startsWith(sourceId+":")&&!ids.has(node.id),"Duplicate or foreign procedure step");
      ids.add(node.id);parent=node.id;
      steps.push({id:node.id,sourceId,procedureId:proc.id,parentStepId,depth,sourceOrder:steps.length,evidenceIds:[]});
     }
     walk(node.children,parent,depth+1);
    }
   }
   walk(proc.blocks);
   if(!steps.length)blockers.push({sourceId,reason:"No ordered procedure items extracted"});
   if(Number.isSafeInteger(proc.orderedItems)&&proc.orderedItems!==steps.length)blockers.push({sourceId,reason:"Extracted item count requires reconciliation"});
   procedures.push({sourceId,procedureId:proc.id,steps,scope:scope.filter(string),sequenceStatus:"source-order-only"});
  }
  const byId=new Map(steps.map(step=>[step.id,step]));
  for(const record of evidence){
   const step=byId.get(record.stepId);
   if(step&&record.procedureId===proc?.id)step.evidenceIds.push(record.id);
   else unassigned.push({sourceId,recordId:record.id,kind:record.kind??"unknown",reason:"No exact procedure and step association"});
  }
 }
 blockers.push({reason:"Component identity, applicability, cross-source sequence and technical facts require review of original sources"});
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,scopes,procedures,unassigned,blockers};
}
