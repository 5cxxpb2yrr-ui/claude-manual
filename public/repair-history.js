/* Read-only personal service history. No diagnosis, fitment or factory specifications inferred. */
(function(root){
"use strict";
const norm=v=>String(v??"").trim().toLowerCase();
const words=v=>norm(v).replace(/[^a-z0-9]+/g," ").trim();
const partKey=v=>norm(v).replace(/[^a-z0-9]/g,"");
const num=v=>v!=null&&String(v).trim()!==""&&Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
const arr=v=>Array.isArray(v)?v:[];
function matchesVehicle(log,vehicle,vehicles){
 if(!vehicle)return false;
 const id=norm(vehicle.id),name=norm(vehicle.name),lid=norm(log.vehicleId),lname=norm(log.vehicle);
 // Explicit known identity wins; inconsistent ID/name remains outside the history view.
 const byName=arr(vehicles).filter(v=>lname&&[v.name,v.id].some(x=>norm(x)===lname));
 if(lid){if(lid!==id)return false;return !byName.length||byName.length===1&&norm(byName[0].id)===id;}
 return !!lname&&(byName.length===1?norm(byName[0].id)===id:!byName.length&&lname===name);
}
function evidence(log){
 const run=log.guidedExecution||{};
 return {id:log.id,serviceType:String(log.serviceType||"Service record"),date:log.date||"",mileage:num(log.mileage),cost:num(log.cost),materialValue:num(log.materialConsumedValue),durationMs:num(run.elapsedMs),running:!!run.timerStartedAt,notes:String(log.notes||""),installed:arr(log.installedParts).filter(p=>num(p.quantity)>0).map(p=>({description:String(p.description||""),partNumber:String(p.partNumber||""),quantity:num(p.quantity),unit:p.unit||"",materialCost:num(p.materialCost),phaseId:p.phaseId||""})),findings:arr(run.findings).map(f=>({text:String(f.text||""),status:f.status||"unknown",resolution:String(f.resolution||"")})),workNotes:arr(run.notes).map(n=>({text:String(n.text||""),phaseId:n.phaseId||""})),torque:arr(run.torqueChecks).map(t=>({target:t.target||"",specification:t.specification||"",source:t.source||"",confirmedAt:t.confirmedAt||""})),references:arr(log.procedureReferences).map(r=>({title:r.title||"",sourceLabel:r.sourceLabel||"",sourcePath:r.sourcePath||""})),log};
}
function searchText(log){
 const e=evidence(log);
 return [e.serviceType,log.vehicle,log.category,log.date,e.notes,...e.installed.flatMap(p=>[p.description,p.partNumber]),...e.findings.flatMap(f=>[f.text,f.resolution,f.status]),...e.workNotes.map(n=>n.text),...e.torque.flatMap(t=>[t.target,t.specification,t.source]),...e.references.flatMap(r=>[r.title,r.sourceLabel])].filter(Boolean).join(" ");
}
function history({logs=[],vehicle,vehicles=[],query="",predictions=[]}={}){
 const records=[],seen=new Set(),terms=norm(query).split(/\s+/).filter(Boolean);
 const ids=new Map();for(const log of logs){if(log?.id==null)continue;const k=String(log.id);ids.set(k,(ids.get(k)||0)+1);}
 for(const log of logs){
  if(!log||log.id==null||!matchesVehicle(log,vehicle,vehicles))continue;
  const id=String(log.id);if(ids.get(id)!==1||seen.has(id))continue;seen.add(id);records.push(evidence(log));
 }
 records.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 const filtered=records.filter(r=>{const text=norm(searchText(r.log)),codes=r.installed.map(p=>partKey(p.partNumber)).filter(Boolean);return terms.every(t=>text.includes(t)||!!partKey(t)&&codes.includes(partKey(t)));});
 const repeated=new Map(),parts=new Map();
 for(const r of records){
  const k=words(r.serviceType);if(k&&k!=="service record"){if(!repeated.has(k))repeated.set(k,{name:r.serviceType,records:[]});repeated.get(k).records.push(r);}
  for(const p of r.installed){const pn=partKey(p.partNumber);if(!pn)continue;const k=JSON.stringify([pn,norm(p.unit)]);if(!parts.has(k))parts.set(k,{partNumber:p.partNumber,description:p.description,unit:p.unit,quantity:0,records:[]});const group=parts.get(k);group.quantity+=p.quantity;if(!group.records.some(x=>x.id===r.id))group.records.push(r);}
 }
 const costs=records.filter(r=>r.cost!==null),times=records.filter(r=>r.durationMs!==null&&!r.running);
 const schedule=arr(predictions).filter(p=>p.hasHistory&&["Red","Orange","Yellow"].includes(p.status)).map(p=>({id:p.id,name:p.serviceName,status:p.status,lastPerformedDate:p.lastPerformedDate||"",nextDueDate:p.nextDueDate||"",remainingMiles:p.remainingMiles}));
 return {records,filtered,repeat:[...repeated.values()].filter(g=>g.records.length>1),parts:[...parts.values()],summary:{recordCount:records.length,costCount:costs.length,costTotal:costs.reduce((n,r)=>n+r.cost,0),durationCount:times.length,durationMs:times.reduce((n,r)=>n+r.durationMs,0),installedCount:records.filter(r=>r.installed.length).length,duplicateIds:[...ids].filter(([,n])=>n>1).length},schedule};
}
// Evidence is limited to explicit service actions, never notes or generic inspections.
function maintenanceEvidence(schedule, log){
 // A generated completion record has an explicit schedule identity; wording is secondary.
 // Imported text, purchase receipts and unverified records cannot establish this identity.
 if(log?.scheduleId!=null&&/^(?:predictive-service-|maintenance-service-|project-service-)/.test(String(log.id||""))&&!log.importedHistory){return String(log.scheduleId)===String(schedule.id)?"complete":"none";}
 const actions=String(log?.serviceType||"").toLowerCase().replace(/\(s\)/g,"s").replace(/(\d),(?=\d{3}\b)/g,"$1").split(/[,;\n]+/).map(words);
 const done=re=>actions.some(x=>re.test(x)&&!/\b(?:not|declined|recommended|due|needs?|pending|planned)\b/.test(x));
 const oil=done(/^(?:(?:synthetic|engine|motor) )?oil(?: and filter| filter)? (?:changed|change|replacement|replaced)$|^(?:synthetic )?oil change$/);
 const tire=done(/^(?:tires? rotated|tire rotation)(?: and (?:brake|tire) inspection)?$/);
 const brake=done(/^(?:brakes? checked|brake inspection|tire rotation and brake inspection)$/);
 const tireInspect=done(/^(?:tire condition and pressure checked|tire inspection|tires? checked|tire rotation and inspection|tire rotation and tire inspection)$/);
 let full=false,partial=false;
 switch(schedule.id){
 case "oil":case "subaru_oil":full=oil||done(/^(?:engine |synthetic )?oil and filter (?:change|changed|replacement|replaced)$/);break;
 case "tires":full=tire&&brake;partial=tire||brake;break;
 case "subaru_tires":full=tire&&tireInspect;partial=tire||tireInspect;break;
 case "air_filter":case "subaru_air_filter":full=done(/^(?:(?:engine )?air (?:filter|cleaner element) (?:replaced|replacement|changed|change)|(?:replaced|changed) (?:engine )?air (?:filter|cleaner element))$/);break;
 case "cabin_filter":case "subaru_cabin_filter":full=done(/^cabin (?:air |a c )?filter (?:replaced|replacement|changed|change)$/);break;
 case "spark_plugs":case "subaru_spark_plugs":full=done(/^spark plugs? (?:replaced|replacement|changed|change)$/);break;
 case "trans_fluid":full=done(/^transmission fluid (?:flush|flushed|flushed changed|changed|change|replacement|replaced)$/);break;
 case "subaru_brake_fluid":full=done(/^brake fluid (?:flushed changed|flush|flushed|changed|change|replacement|replaced)$/);break;
 case "subaru_fuel_filter":full=done(/^fuel filter (?:replaced|replacement|changed|change)$/);break;
 case "subaru_annual_inspection":full=done(/^annual brake axle and chassis inspection$|^annual brake axle chassis inspection$/);partial=brake;break;
 case "subaru_30k_inspection":full=done(/^30000 mile inspection$|^30k inspection$/)||/^30000 mile drive belt fuel cooling and wheel bearing inspection$/.test(words(String(log?.serviceType||"").replace(/(\d),(?=\d{3}\b)/g,"$1")));break;
 case "subaru_cvt_inspection":full=done(/^(?:tr580 )?cvt fluid (?:inspection|checked|inspected|changed|replaced|replacement)$/);break;
 case "subaru_front_diff_inspection":full=done(/^front differential (?:gear oil |fluid )?(?:inspection|checked|inspected|changed|replaced|replacement)$/);break;
 case "subaru_rear_diff_inspection":full=done(/^rear differential (?:gear oil |fluid )?(?:inspection|checked|inspected|changed|replaced|replacement)$/);break;
 default:full=done(new RegExp("^"+words(schedule.serviceName)+"$"));break;
 }
 return full?"complete":partial?"partial":"none";
}
function knownSample(log){
 // Exact shipped sample fingerprints; no user records are deleted or rewritten.
 return [
 [101,"2026-05-04",212000,"Synthetic Oil & Filter Change","Changed with Mobil 1 5W-30 High Mileage and OEM Toyota filter. Torqued drain plug to 28 ft-lbs."],
 [102,"2026-02-12",210450,"Front Brake Pads & Rotors Replacement","Installed Akebono Ceramic Pads & Brembo rotors. Greased slide pins."],
 [103,"2026-03-20",65000,"Synthetic Oil & Filter Change","Subaru OEM 0W-20 Synthetic oil change."]
 ].some(([id,date,mileage,service,notes])=>String(log.id)===String(id)&&log.date===date&&Number(log.mileage)===mileage&&log.serviceType===service&&log.notes===notes);
}
function reconcileMaintenance(schedule,logs,vehicle,vehicles,asOf){
 const matching=arr(logs).filter(l=>l&&matchesVehicle(l,vehicle,vehicles)&&!knownSample(l)&&maintenanceEvidence(schedule,l)!=="none");
 const valid=l=>{const date=String(l.date||"");return /^\d{4}-\d{2}-\d{2}$/.test(date)&&date<=asOf&&Number.isFinite(Date.parse(date))&&new Date(date+"T00:00:00Z").toISOString().slice(0,10)===date;};
 const usable=l=>valid(l)&&!l.importReviewRequired&&num(l.mileage)!==null&&num(l.mileage)<=num(vehicle.odometer);
 const sort=(a,b)=>String(b.date).localeCompare(String(a.date))||Number(b.mileage||0)-Number(a.mileage||0);
 const completed=matching.filter(l=>usable(l)&&maintenanceEvidence(schedule,l)==="complete").sort(sort);
 const partial=matching.filter(l=>usable(l)&&maintenanceEvidence(schedule,l)==="partial").sort(sort);
 const review=matching.filter(l=>!usable(l)).sort(sort);
 return {completed,partial,review,last:completed[0]||null};
}
// Owner-selected forward-only reminder epoch; historical records remain untouched.
const reminderStart="2026-08-01";
function reminderBaseline(logs,vehicle,vehicles,asOf){
 const start=asOf<reminderStart?asOf:reminderStart;
 const readings=arr(logs).filter(l=>l&&matchesVehicle(l,vehicle,vehicles)&&!knownSample(l)&&!l.importReviewRequired&&num(l.mileage)!==null&&num(l.mileage)<=num(vehicle.odometer)&&/^\d{4}-\d{2}-\d{2}$/.test(String(l.date||""))&&l.date>=start&&l.date<=asOf&&Number.isFinite(Date.parse(l.date))&&new Date(l.date+"T00:00:00Z").toISOString().slice(0,10)===l.date).sort((a,b)=>String(a.date).localeCompare(String(b.date))||Number(a.mileage)-Number(b.mileage));
 return {start,mileage:readings.length?Number(readings[0].mileage):null,mileageDate:readings[0]?.date??null};
}
const api={history,evidence,searchText,matchesVehicle,maintenanceEvidence,knownSample,reconcileMaintenance,reminderStart,reminderBaseline};root.MotorNoteHistory=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
