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

// Cross-page suggestions require an explicit source link or compiler procedure candidate.
// A shared scope alone never establishes applicability, fastener identity, or step order.
export function reconcileCrossSourceTorque(vehicle,references,relationships=[]){
 const graph=reconcileFactorySources(vehicle,references),torque=reconcileFactoryTorque(vehicle,references);
 requireThat(Array.isArray(relationships),"Invalid relationship records");
 const sources=new Map(references.map(ref=>[ref.id,ref]));
 const procedures=new Map(graph.procedures.map(proc=>[proc.procedureId,proc]));
 const validSource=id=>typeof id==="string"&&id.startsWith(vehicle+":page:")&&/^[1-9][0-9]*$/.test(id.slice((vehicle+":page:").length));
 const validProcedure=id=>typeof id==="string"&&id.endsWith(":procedure")&&validSource(id.slice(0,-":procedure".length));
 const pairs=new Map();
 function link(from,to,basis){
  if(from===to||!sources.has(from)||!sources.has(to))return;
  const key=JSON.stringify([from,to]);
  if(!pairs.has(key))pairs.set(key,new Set());
  pairs.get(key).add(basis);
 }
 for(const ref of references){
  for(const l of array(ref.references)){
   if(l?.targetExists===true&&validSource(l.targetId))link(ref.id,l.targetId,"manual-page-link");
  }
 }
 const explicit=new Map();
 for(const r of relationships){
  requireThat(r?.review==="candidate"&&r.executionEnabled===false&&validSource(r.sourceId),"Invalid candidate relationship");
  if(r.targetId!==undefined){
   requireThat(validSource(r.targetId),"Foreign relationship target");
   if(r.status==="page-resolved")link(r.sourceId,r.targetId,"compiler-page-link");
  }
  const candidates=[...array(r.candidateProcedureIds),...array(r.operationCandidates).map(op=>{
   requireThat(op?.executionEnabled===false,"Unsafe operation candidate");return op.procedureId;
  })];
  for(const id of candidates){
   requireThat(validProcedure(id),"Foreign procedure candidate");
   if(!procedures.has(id)||!sources.has(r.sourceId))continue;
   if(!explicit.has(r.sourceId))explicit.set(r.sourceId,new Set());
   explicit.get(r.sourceId).add(id);
  }
 }
 const rows=[];
 for(const spec of torque.rows){
  for(const proc of procedures.values()){
   if(proc.sourceId===spec.sourceId)continue;
   const basis=new Set();
   for(const k of [JSON.stringify([spec.sourceId,proc.sourceId]),JSON.stringify([proc.sourceId,spec.sourceId])]){
    for(const reason of pairs.get(k)||[])basis.add(reason);
   }
   if(explicit.get(spec.sourceId)?.has(proc.procedureId))basis.add("compiler-procedure-candidate");
   if(!basis.size)continue;
   const specScope=spec.scope,procedureScope=proc.scope;
   const sameScope=specScope.length>0&&specScope.length===procedureScope.length&&specScope.every((x,i)=>x===procedureScope[i]);
   rows.push({sourceId:spec.sourceId,recordId:spec.recordId,procedureSourceId:proc.sourceId,procedureId:proc.procedureId,stepId:null,basis:[...basis],sameScope,fastener:spec.fastener,applicability:spec.applicability,status:"review-required",executionEnabled:false,issues:["Cross-source association is a candidate only; verify exact fastener, component, operation and conditions",...(!sameScope?["Component scope differs or is unresolved"]:[]),...spec.issues]});
  }
 }
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,rows};
}

// Exact SST identity only. Ownership, access, compatibility and necessity are independent.
function normalizedToolNumber(value){
 if(typeof value!=="string")return null;
 const v=value.trim();
 return /^(?:\d{5}[- ]?\d{5}|\d{9})$/.test(v)?v.replace(/[- ]/g,""):null;
}
export function reconcileFactoryTools(vehicle,references,inventory=[]){
 const graph=reconcileFactorySources(vehicle,references);
 requireThat(Array.isArray(inventory),"Invalid tool inventory");
 const steps=new Map(graph.procedures.flatMap(p=>p.steps.flatMap(s=>s.evidenceIds.map(id=>[id,s]))));
 const rows=[];
 for(const ref of references){
  for(const record of array(ref.technicalRecords).filter(r=>r.kind==="tool")){
   const step=steps.get(record.id),numbers=array(record.toolNumbers),validNumbers=[...new Set(numbers.map(normalizedToolNumber).filter(Boolean))];
   const issues=["Tool necessity, alternatives, vehicle applicability and actual access require review"];
   if(!step)issues.push("No exact source procedure and step association");
   if(!validNumbers.length)issues.push("No exact SST number extracted");
   if(numbers.some(n=>!normalizedToolNumber(n)))issues.push("Unrecognized tool number format retained for review");
   const tools=validNumbers.map(number=>{
    const matches=inventory.filter(t=>t&&t.id!=null&&normalizedToolNumber(t.specialToolNumber)===number);
    return {number,inventoryMatches:matches.map(t=>({id:t.id,name:string(t.name)?t.name:null,storageLocation:string(t.storageLocation)?t.storageLocation:null})),identityStatus:matches.length?"exact-number-candidate":"not-recorded",accessStatus:"unverified",substituteApproved:false};
   });
   rows.push({sourceId:ref.id,recordId:record.id,scope:[...array(ref.source.scope)],procedureId:step?.procedureId??null,stepId:step?.id??null,originalNumbers:structuredClone(numbers),evidence:structuredClone(record.evidence??null),tools,issues,necessity:"unverified",status:"review-required",executionEnabled:false});
  }
 }
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,rows};
}

// Material evidence is read-only. Match existing records without creating requirements,
// inferring quantities, reserving stock, or treating a replacement mention as mandatory.
const materialName=value=>typeof value==="string"?value.normalize("NFC").trim().replace(/\s+/g," ").toLowerCase():"";
export function reconcileFactoryMaterials(vehicle,references,{project=null,inventory=[],vehicleName=null}={}){
 const graph=reconcileFactorySources(vehicle,references);
 requireThat(Array.isArray(inventory),"Invalid material inventory");
 requireThat(project===null||(project?.vehicleId===vehicle&&Array.isArray(project.partRequirements??[])),"Foreign or invalid project");
 const steps=new Map(graph.procedures.flatMap(p=>p.steps.flatMap(s=>s.evidenceIds.map(id=>[id,s]))));
 const rows=[];
 for(const ref of references){
  for(const record of array(ref.technicalRecords).filter(r=>["consumable","replacement-part"].includes(r.kind))){
   const step=steps.get(record.id),mentions=array(record.mentions),names=new Set(mentions.map(materialName).filter(Boolean));
   const named=(...values)=>values.some(v=>names.has(materialName(v)));
   const requirements=array(project?.partRequirements).filter(r=>r&&r.id!=null&&!r.used&&!/^(used|installed|cancelled|canceled)$/i.test(String(r.status??"").trim())&&named(r.description,r.displayDescription,r.reviewOriginal?.description)).map(r=>({id:r.id,description:r.displayDescription??r.description??null,status:r.status??null,inventoryId:r.inventoryId??null,matchBasis:"exact-material-name-candidate"}));
   const stock=inventory.filter(p=>p&&p.id!=null&&!p.componentConversion&&(p.vehicleCompatibility==="Universal"||(string(vehicleName)&&p.vehicleCompatibility===vehicleName))&&(!string(p.vehicleId)||p.vehicleId===vehicle)&&named(p.description,p.displayDescription)).map(p=>({id:p.id,description:p.displayDescription??p.description??null,unit:p.unit??null,matchBasis:"exact-material-name-candidate",availability:"unverified"}));
   const issues=["Verify exact material specification, fitment, necessity, quantity and applicable conditions against the original source"];
   if(!step)issues.push("No exact source procedure and step association");
   if(!names.size)issues.push("No explicit material name extracted");
   if(record.quantity==null)issues.push("Quantity unresolved");
   rows.push({sourceId:ref.id,recordId:record.id,kind:record.kind,scope:[...array(ref.source.scope)],procedureId:step?.procedureId??null,stepId:step?.id??null,originalMentions:structuredClone(mentions),evidence:structuredClone(record.evidence??null),sourceQuantity:structuredClone(record.quantity??null),applicability:structuredClone(record.applicability??null),necessity:"unverified",requirements,stock,issues,status:"review-required",executionEnabled:false});
  }
 }
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,rows};
}

// Only compiler-provided exact illustration relationships can associate a step.
// Figure torque evidence retains its own locator; no visual proximity inference.
export function reconcileFactoryIllustrations(vehicle,references){
 const graph=reconcileFactorySources(vehicle,references),rows=[],unresolved=[],figureEvidence=[];
 const procedures=new Map(graph.procedures.map(p=>[p.sourceId,p]));
 for(const ref of references){
  const proc=procedures.get(ref.id),steps=new Map((proc?.steps??[]).map(s=>[s.id,s]));
  const diagrams=new Map(),linked=new Map();
  for(const diagram of array(ref.diagrams)){
   requireThat(diagram&&string(diagram.id)&&!diagrams.has(diagram.id),"Invalid or duplicate diagram identity");
   diagrams.set(diagram.id,diagram);linked.set(diagram.id,new Set());
  }
  for(const rel of array(ref.illustrationRelationships)){
   if(rel?.kind!=="procedure-illustration")continue;
   requireThat(rel.sourceId===ref.id&&rel.review==="candidate"&&rel.executionEnabled===false,"Invalid illustration relationship");
   if(!diagrams.has(rel.diagramId)||!proc||rel.procedureId!==proc.procedureId||!steps.has(rel.stepId)){
    unresolved.push({sourceId:ref.id,diagramId:rel.diagramId??null,procedureId:rel.procedureId??null,stepId:rel.stepId??null,reason:"No exact local diagram, procedure and step association"});continue;
   }
   linked.get(rel.diagramId).add(rel.stepId);
  }
  for(const [id,diagram] of diagrams){
   const stepIds=[...linked.get(id)].sort((a,b)=>steps.get(a).sourceOrder-steps.get(b).sourceOrder);
   const issues=["Verify original illustration, component labels and callouts"];
   if(!stepIds.length)issues.push("No exact procedure step association");
   if(diagram.assetExists!==true||!string(diagram.url))issues.push("Illustration asset unavailable; consult original source");
   rows.push({sourceId:ref.id,diagramId:id,procedureId:stepIds.length?proc.procedureId:null,stepIds,diagram:structuredClone(diagram),issues,status:"review-required",executionEnabled:false});
  }
  for(const record of array(ref.figureTorqueRecords)){
   const step=proc&&record.procedureId===proc.procedureId?steps.get(record.stepId):null;
   // Keep the compiler's figure locator intact, even if no explicit diagram ID exists.
   const diagramId=record.diagramId;
   const diagram=string(diagramId)?diagrams.get(diagramId):null;
   figureEvidence.push({sourceId:ref.id,recordId:record.id,diagramId:diagram?.id??null,procedureId:step?proc.procedureId:null,stepId:step?.id??null,figure:structuredClone(record.figure??null),evidence:structuredClone(record.evidence??null),issues:["Original figure and torque callout require verification",...(!diagram?["No explicit local diagram association"]:[])],status:"review-required",executionEnabled:false});
  }
 }
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,rows,unresolved,figureEvidence};
}

// A review report is not an approval mechanism. Potential conflicts never select a winner.
export function reconcileFactoryReview(vehicle,references,{relationships=[],toolInventory=[],project=null,inventory=[],vehicleName=null}={}){
 const procedure=reconcileFactorySources(vehicle,references);
 const torque=reconcileFactoryTorque(vehicle,references);
 const crossSourceTorque=reconcileCrossSourceTorque(vehicle,references,relationships);
 const tools=reconcileFactoryTools(vehicle,references,toolInventory);
 const materials=reconcileFactoryMaterials(vehicle,references,{project,inventory,vehicleName});
 const illustrations=reconcileFactoryIllustrations(vehicle,references);
 const findings=[],seen=new Set();
 function add(category,code,reason,locations){
  const key=JSON.stringify([category,code,reason,locations]);
  if(seen.has(key))return;seen.add(key);
  findings.push({category,code,reason,locations,status:"review-required",executionEnabled:false});
 }
 const location=r=>({sourceId:r.sourceId??null,recordId:r.recordId??null,procedureId:r.procedureId??null,stepId:r.stepId??null,diagramId:r.diagramId??null});
 if(!references.length)add("coverage","no-sources","No factory sources supplied",[]);
 if(!procedure.procedures.length)add("coverage","no-procedures","No ordered procedure evidence supplied",[]);

 // A resolved link is not proof that its target was included in this review.
 const includedSources=new Set(references.map(r=>r.id));
 for(const ref of references){
  for(const link of array(ref.references)){
   if(link?.targetExists===true&&string(link.targetId)&&link.targetId.startsWith(vehicle+":page:")&&!includedSources.has(link.targetId)){
    add("coverage","linked-source-not-reviewed","Linked factory source not included in this review",[location({sourceId:ref.id}),location({sourceId:link.targetId})]);
   }
  }
 }
 for(const b of procedure.blockers)add("procedure","procedure-review",b.reason,b.sourceId?[location(b)]:[]);
 for(const u of procedure.unassigned)add("procedure","unassigned-evidence",u.reason,[location(u)]);
 for(const [category,rows] of [["torque",torque.rows],["cross-source-torque",crossSourceTorque.rows],["tools",tools.rows],["materials",materials.rows],["illustrations",illustrations.rows],["figure-torque",illustrations.figureEvidence]]){
  for(const row of rows)for(const issue of row.issues)add(category,"evidence-review",issue,[location(row)]);
 }
 for(const row of illustrations.unresolved)add("illustrations","unresolved-relationship",row.reason,[location(row)]);
 // Compare scalar candidates only when full component scope, explicit fastener and
 // applicability match, and both records point to a common candidate procedure.
 // Different steps may represent different operations; do not compare them directly.
 const associated=new Map();
 for(const row of crossSourceTorque.rows){
  if(!associated.has(row.recordId))associated.set(row.recordId,new Set());
  associated.get(row.recordId).add(row.procedureId);
 }
 const candidates=[];
 for(const row of torque.rows){
  if(!row.fastener||!row.applicability||!row.scope.length||!row.scope.every(string)||row.origin!=="technical")continue;
  const values=row.values.map(v=>v.newtonMetres);
  if(!values.length||values.some(v=>v===null)||Math.max(...values)/Math.min(...values)>1.06)continue;
  const procs=new Set(associated.get(row.recordId)||[]);
  if(row.procedureId)procs.add(row.procedureId);
  if(!procs.size)continue;
  candidates.push({row,procs,min:Math.min(...values),max:Math.max(...values),key:JSON.stringify([row.scope,row.fastener,row.applicability])});
 }
 for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++){
  const a=candidates[i],b=candidates[j];
  if(a.key!==b.key||![...a.procs].some(id=>b.procs.has(id)))continue;
  if(a.row.stepId&&b.row.stepId&&a.row.stepId!==b.row.stepId)continue;
  if(Math.max(a.min,b.min)/Math.min(a.max,b.max)<=1.06){
   if(a.row.sourceId!==b.row.sourceId)add("torque","potential-duplicate-evidence","Related scalar torque candidates agree within comparison tolerance; retain both original sources and verify whether they describe the same operation",[location(a.row),location(b.row)]);
   continue;
  }
  add("torque","potential-value-conflict","Related scalar torque candidates differ; verify operation, tightening stage and original factory conditions before choosing a value",[location(a.row),location(b.row)]);
 }
 return {vehicleId:vehicle,corpusRevision:CORPUS_REVISION,status:"review-required",executionEnabled:false,sourceCount:references.length,findings,procedure,torque,crossSourceTorque,tools,materials,illustrations};
}
