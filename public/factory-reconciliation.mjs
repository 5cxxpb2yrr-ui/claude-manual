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

// Numeric normalization is for candidate comparison only, never a replacement for the source.
const torqueUnits=new Map([["N·m",1],["N.m",1],["Nm",1],["N m",1],["kgf·cm",0.0980665],["kgf·m",9.80665],["ft·lbf",1.355817948],["ft-lb",1.355817948],["in·lbf",0.112984829],["in-lb",0.112984829]]);
export function reconcileFactoryTorque(vehicle,references){
 const graph=reconcileFactorySources(vehicle,references),rows=[];
 const stepByRecord=new Map(graph.procedures.flatMap(p=>p.steps.flatMap(s=>s.evidenceIds.map(id=>[id,s]))));
 for(const ref of references){
  for(const [origin,records] of [["technical",array(ref.technicalRecords).filter(r=>r.kind==="torque")],["figure",array(ref.figureTorqueRecords)]]){
   for(const record of records){
    const step=stepByRecord.get(record.id),issues=[];
    const values=array(record.values).map(v=>{
     const factor=torqueUnits.get(v?.unit),valid=typeof v?.value==="number"&&Number.isFinite(v.value)&&v.value>0&&factor!==undefined&&Number.isFinite(v.value*factor);
     return {original:structuredClone(v),newtonMetres:valid?v.value*factor:null};
    });
    if(!values.length||values.some(v=>v.newtonMetres===null))issues.push("Unresolved numerical form or unit");
    const numeric=values.map(v=>v.newtonMetres).filter(v=>v!==null);
    if(numeric.length>1&&Math.max(...numeric)/Math.min(...numeric)>1.06)issues.push("Multiple values require distinction between alternate units, ranges or stages");
    const fastener=string(record.fastener)?record.fastener:null,applicability=string(record.applicability)?record.applicability:null;
    if(!fastener)issues.push("Fastener identity unresolved");
    if(!applicability)issues.push("Applicability unresolved");
    if(!step)issues.push("No exact source procedure and step association");
    if(origin==="figure")issues.push("Original illustration and callout require verification");
    rows.push({sourceId:ref.id,recordId:record.id,origin,scope:[...array(ref.source.scope)],procedureId:step?.procedureId??null,stepId:step?.id??null,fastener,applicability,values,evidence:structuredClone(record.evidence??null),figure:structuredClone(record.figure??null),issues,status:"review-required",executionEnabled:false});
   }
  }
 }
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,rows};
}
