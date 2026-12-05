// Factory intelligence v1: source-backed reference data, never an execution authorization.
const hex=/^[a-f0-9]{40}$/;
const text=v=>typeof v==="string"&&v.trim().length>0;
const positive=v=>Number.isFinite(v)&&v>0;
const safePath=p=>text(p)&&!p.startsWith("/")&&!p.includes("\\")&&!/[?#:]/.test(p)&&p.split("/").every(x=>x&&x!=="."&&x!=="..");
const kinds=new Set(["torque","measurement","tool","part","consumable","precaution"]);
const units={"N·m":1,"kgf·cm":0.0980665,"kgf·m":9.80665,"ft·lbf":1.355817948,"in·lbf":0.112984829};
const keys=["conditions","sources","components","procedures","records","diagrams","phases"];
export function validateModule(m){
 const errors=[],bad=x=>errors.push(x),maps={};
 if(!m||typeof m!=="object")return {valid:false,errors:["Missing module"]};
 if(m.schemaVersion!==1||!text(m.id)||!text(m.vehicleId)||!Number.isInteger(m.revision)||m.revision<1)bad("Invalid module identity");
 if(!hex.test(m.corpus?.revision||"")||!text(m.corpus?.repository))bad("Missing pinned corpus");
 if(m.executionEnabled!==false||m.status!=="review-required")bad("Phase 1 modules must remain reference-only");
 if(!Array.isArray(m.blockers)||!m.blockers.length||m.blockers.some(x=>!text(x)))bad("Missing review blockers");
 for(const k of keys){const map=maps[k]=new Map();if(!Array.isArray(m[k])||!m[k].length){bad("Missing "+k);continue;}for(const row of m[k]){if(!row||!text(row.id)||map.has(row.id)){bad("Duplicate/invalid "+k+" ID");continue;}map.set(row.id,row);}}
 const has=(k,id)=>maps[k].has(id);
 const refs=(r,k,list,required=true)=>{if(!Array.isArray(list)||(required&&!list.length)||list.some(id=>!has(k,id))||new Set(list).size!==list.length)bad(r.id+": invalid "+k+" links");};
 const evidence=r=>{if(!Array.isArray(r.evidence)||!r.evidence.length||r.evidence.some(e=>!e||!has("sources",e.sourceId)||!text(e.anchor)))bad(r.id+": unresolved evidence");};
 const condition=r=>{if(!has("conditions",r.conditionId))bad(r.id+": unknown condition");};
 for(const s of maps.sources.values()){if(!text(s.title)||!text(s.role)||!hex.test(s.blobSha||"")||!safePath(s.path)||!Number.isInteger(s.page)||s.page<1||!s.path.endsWith("/pages/"+s.page+".html")||!/^\/v\/\d+\/\d+\/\d+$/.test(s.viewerRoute||"")||Number(s.viewerRoute.split("/").at(-1))!==s.page)bad(s.id+": invalid source identity");}
 for(const c of maps.conditions.values())if(!text(c.description))bad(c.id+": missing condition");
 for(const c of maps.components.values()){evidence(c);if(!text(c.label))bad(c.id+": missing label");}
 for(const p of maps.procedures.values()){evidence(p);condition(p);refs(p,"components",p.componentIds);if(!text(p.label)||!text(p.operation))bad(p.id+": invalid procedure");}
 for(const r of maps.records.values()){
  evidence(r);condition(r);refs(r,"components",r.componentIds);refs(r,"procedures",r.procedureIds,false);
  if(!kinds.has(r.kind)||!text(r.label))bad(r.id+": invalid record kind or label");
  if(r.kind==="torque"){
   if(!text(r.fastener)||!positive(r.value)||r.unit!=="N·m"||!r.procedureIds?.length||!text(r.applicability))bad(r.id+": torque needs explicit fastener, operation and applicability");
   for(const alt of Array.isArray(r.alternateUnits)?r.alternateUnits:[]){const converted=alt.value*units[alt.unit];if(!positive(alt.value)||!Number.isFinite(converted)||Math.abs(converted-r.value)/r.value>0.06)bad(r.id+": inconsistent alternate units");}
  }
  if(r.kind==="measurement"&&(!text(r.unit)||!positive(r.value)||!text(r.meaning)))bad(r.id+": invalid measurement");
 }
 for(const d of maps.diagrams.values()){evidence(d);refs(d,"components",d.componentIds);if(!safePath(d.assetPath)||!text(d.label))bad(d.id+": invalid diagram reference");}
 for(const p of maps.phases.values()){refs(p,"sources",p.sourceIds);refs(p,"procedures",p.procedureIds,false);if(!text(p.label))bad(p.id+": missing phase label");}
 return {valid:!errors.length,errors};
}
export function getReferenceModule(m,vehicleId){
 const result=validateModule(m);if(!result.valid)throw Error(result.errors.join("; "));
 if(m.vehicleId!==vehicleId)throw Error("Vehicle mismatch");
 return JSON.parse(JSON.stringify(m));
}
export function relatedRecords(m,componentId){
 const valid=getReferenceModule(m,m.vehicleId);
 if(!valid.components.some(c=>c.id===componentId))return [];
 return valid.records.filter(r=>r.componentIds.includes(componentId));
}
export function phaseReferences(m,phaseId){
 const valid=getReferenceModule(m,m.vehicleId),p=valid.phases.find(x=>x.id===phaseId);
 return p?valid.sources.filter(s=>p.sourceIds.includes(s.id)):[];
}
