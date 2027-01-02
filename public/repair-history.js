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
 return {id:log.id,serviceType:String(log.serviceType||"Service record"),canonicalTitle:serviceTitle(log),date:log.date||"",mileage:num(log.mileage),cost:num(log.cost),materialValue:num(log.materialConsumedValue),durationMs:num(run.elapsedMs),running:!!run.timerStartedAt,notes:String(log.notes||""),installed:arr(log.installedParts).filter(p=>num(p.quantity)>0).map(p=>({description:String(p.description||""),partNumber:String(p.partNumber||""),quantity:num(p.quantity),unit:p.unit||"",materialCost:num(p.materialCost),phaseId:p.phaseId||""})),findings:arr(run.findings).map(f=>({text:String(f.text||""),status:f.status||"unknown",resolution:String(f.resolution||"")})),workNotes:arr(run.notes).map(n=>({text:String(n.text||""),phaseId:n.phaseId||""})),torque:arr(run.torqueChecks).map(t=>({target:t.target||"",specification:t.specification||"",source:t.source||"",confirmedAt:t.confirmedAt||""})),references:arr(log.procedureReferences).map(r=>({title:r.title||"",sourceLabel:r.sourceLabel||"",sourcePath:r.sourcePath||""})),log};
}
function searchText(log){
 const e=evidence(log);
 return [e.serviceType,e.canonicalTitle,log.vehicle,log.category,log.date,e.notes,...e.installed.flatMap(p=>[p.description,p.partNumber]),...e.findings.flatMap(f=>[f.text,f.resolution,f.status]),...e.workNotes.map(n=>n.text),...e.torque.flatMap(t=>[t.target,t.specification,t.source]),...e.references.flatMap(r=>[r.title,r.sourceLabel])].filter(Boolean).join(" ");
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
  const k=words(r.canonicalTitle);if(k&&k!=="service record"){if(!repeated.has(k))repeated.set(k,{name:r.canonicalTitle,records:[]});repeated.get(k).records.push(r);}
  for(const p of r.installed){const pn=partKey(p.partNumber);if(!pn)continue;const k=JSON.stringify([pn,norm(p.unit)]);if(!parts.has(k))parts.set(k,{partNumber:p.partNumber,description:p.description,unit:p.unit,quantity:0,records:[]});const group=parts.get(k);group.quantity+=p.quantity;if(!group.records.some(x=>x.id===r.id))group.records.push(r);}
 }
 const costs=records.filter(r=>r.cost!==null),times=records.filter(r=>r.durationMs!==null&&!r.running);
 const schedule=arr(predictions).filter(p=>p.hasHistory&&["Red","Orange","Yellow"].includes(p.status)).map(p=>({id:p.id,name:p.serviceName,status:p.status,lastPerformedDate:p.lastPerformedDate||"",nextDueDate:p.nextDueDate||"",remainingMiles:p.remainingMiles}));
 return {records,filtered,repeat:[...repeated.values()].filter(g=>g.records.length>1),parts:[...parts.values()],summary:{recordCount:records.length,costCount:costs.length,costTotal:costs.reduce((n,r)=>n+r.cost,0),durationCount:times.length,durationMs:times.reduce((n,r)=>n+r.durationMs,0),installedCount:records.filter(r=>r.installed.length).length,duplicateIds:[...ids].filter(([,n])=>n>1).length},schedule};
}
// Exact conservative action vocabulary. Do not infer a replacement from inspections,
 // estimates, notes, purchases, partial jobs or unsupported/free-text phrases.
const serviceActions=[
 ["oilFilterOnly","Oil Filter Replacement",/^oil filter (?:changed|replacement|replaced)$/],
 ["oilAndFilter","Engine Oil & Filter Change",/^(?:(?:synthetic|engine|motor) )?oil and filter (?:changed|change|replacement|replaced)$/],
 ["oil","Engine Oil Change",/^(?:(?:synthetic|engine|motor) )?oil (?:changed|change|replacement|replaced)$/],
 ["tireRotation","Tire Rotation",/^(?:tires? rotated|tire rotation)$/],
 ["rotationBrake","Tire Rotation & Brake Inspection",/^(?:tires? rotated|tire rotation) and (?:brakes? checked|brake inspection)$/],
 ["rotationTire","Tire Rotation & Inspection",/^(?:tires? rotated|tire rotation) and (?:tire inspection|inspection)$/],
 ["brakeInspect","Brake Inspection",/^(?:brakes? checked|brake inspection)$/],
 ["tireInspect","Tire Inspection",/^(?:tire condition and pressure checked|tire inspection|tires? checked)$/],
 ["airFilter","Engine Air Filter Replacement",/^(?:(?:engine )?air (?:filter|cleaner element) (?:replaced|replacement|changed|change)|(?:replaced|changed) (?:engine )?air (?:filter|cleaner element))$/],
 ["cabinFilter","Cabin Air Filter Replacement",/^(?:cabin (?:air |a c )?filter (?:replaced|replacement|changed|change)|(?:replaced|changed) cabin (?:air |a c )?filter)$/],
 ["plugs","Spark Plug Replacement",/^(?:spark plugs? (?:replaced|replacement|changed|change)|(?:replaced|changed) spark plugs?)$/],
 ["transFluid","Transmission Fluid Service",/^(?:transmission fluid (?:flush|flushed|flushed changed|changed|change|replacement|replaced)|transmission flush)$/],
 ["brakeFluid","Brake Fluid Replacement",/^brake fluid (?:flushed changed|flush|flushed|changed|change|replacement|replaced)$/],
 ["fuelFilter","Fuel Filter Replacement",/^(?:fuel filter (?:replaced|replacement|changed|change)|(?:replaced|changed) fuel filter)$/],
 ["annualInspect","Annual Brake, Axle & Chassis Inspection",/^annual brake axle (?:and )?chassis inspection$/],
 ["30kInspect","30,000-Mile Drive Belt, Fuel, Cooling & Wheel-Bearing Inspection",/^(?:30000 mile inspection|30k inspection|30000 mile drive belt fuel cooling and wheel bearing inspection)$/],
 ["cvtInspect","TR580 CVT Fluid Inspection",/^(?:tr580 )?cvt fluid (?:inspection|checked|inspected)$/],
 ["cvtChange","CVT Fluid Replacement",/^(?:tr580 )?cvt fluid (?:changed|replaced|replacement|change)$/],
 ["frontDiffInspect","Front Differential Gear Oil Inspection",/^front differential (?:gear oil |fluid )?(?:inspection|checked|inspected)$/],
 ["frontDiffChange","Front Differential Gear Oil Replacement",/^front differential (?:gear oil |fluid )?(?:changed|replaced|replacement|change)$/],
 ["rearDiffInspect","Rear Differential Gear Oil Inspection",/^rear differential (?:gear oil |fluid )?(?:inspection|checked|inspected)$/],
 ["rearDiffChange","Rear Differential Gear Oil Replacement",/^rear differential (?:gear oil |fluid )?(?:changed|replaced|replacement|change)$/]
];
const actionWords=value=>words(String(value??"").replace(/\(s\)/gi,"s").replace(/(\d),(?=\d{3}\b)/g,"$1").replace(/&/g," and "));
const actionMatch=value=>{const key=actionWords(value);return !/\b(?:not|declined|recommended|due|needs?|pending|planned)\b/.test(key)?serviceActions.find(([id,,re])=>re.test(key)):null;};
function serviceActionParts(value){
 const raw=String(value??"").trim();if(!raw)return [];
 const whole=actionMatch(raw);if(whole)return [{raw,match:whole}];
 // Some official schedule titles contain commas; try the exact whole title first.
 return raw.replace(/(\d),(?=\d{3}\b)/g,"$1").split(/[,;\n]+/).map(raw=>({raw:raw.trim(),match:actionMatch(raw)})).filter(x=>x.raw);
}
function serviceTitle(log){
 const raw=String(log?.serviceType||"Service record");
 const parts=serviceActionParts(raw);
 if(!parts.length||!parts.some(p=>p.match)||parts.some(p=>!p.match))return raw;
 return [...new Set(parts.map(p=>p.match[1]))].join(" · ");
}
function maintenanceEvidence(schedule, log){
 if(/^(?:purchase|receipt|observation|reminder|estimate|quote)$/i.test(String(log?.category||"").trim())||/^(?:planned|cancelled|canceled|skipped|pending|in progress|quoted)$/i.test(String(log?.status||"").trim()))return "none";
 // Generated completion records with explicit schedule identity are strongest.
 if(log?.scheduleId!=null&&/^(?:predictive-service-|maintenance-service-|project-service-)/.test(String(log.id||""))&&!log.importedHistory){return String(log.scheduleId)===String(schedule.id)?"complete":"none";}
 const actions=serviceActionParts(log?.serviceType),keys=new Set(actions.filter(p=>p.match).map(p=>p.match[0]));
 const has=(...ids)=>ids.some(id=>keys.has(id));
 const tire=has("tireRotation","rotationBrake","rotationTire"),brake=has("brakeInspect","rotationBrake"),tireInspect=has("tireInspect","rotationTire");
 let full=false,partial=false;
 switch(schedule.id){
 case "oil":case "subaru_oil":full=has("oil","oilAndFilter");partial=has("oilFilterOnly");break;
 case "tires":full=tire&&brake;partial=tire||brake;break;
 case "subaru_tires":full=tire&&tireInspect;partial=tire||tireInspect;break;
 case "air_filter":case "subaru_air_filter":full=has("airFilter");break;
 case "cabin_filter":case "subaru_cabin_filter":full=has("cabinFilter");break;
 case "spark_plugs":case "subaru_spark_plugs":full=has("plugs");break;
 case "trans_fluid":full=has("transFluid");break;
 case "subaru_brake_fluid":full=has("brakeFluid");break;
 case "subaru_fuel_filter":full=has("fuelFilter");break;
 case "subaru_annual_inspection":full=has("annualInspect");partial=brake;break;
 case "subaru_30k_inspection":full=has("30kInspect");break;
 case "subaru_cvt_inspection":full=has("cvtInspect","cvtChange");break;
 case "subaru_front_diff_inspection":full=has("frontDiffInspect","frontDiffChange");break;
 case "subaru_rear_diff_inspection":full=has("rearDiffInspect","rearDiffChange");break;
 default:full=!!schedule.serviceName&&actions.some(p=>actionWords(p.raw)===actionWords(schedule.serviceName)&&!/\b(?:not|declined|recommended|due|needs?|pending|planned)\b/.test(actionWords(p.raw)));break;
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
const validDate=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
function reconcileMaintenance(schedule,logs,vehicle,vehicles,asOf){
 const counts=new Map();for(const l of arr(logs))if(l?.id!=null)counts.set(String(l.id),(counts.get(String(l.id))||0)+1);
 const matching=arr(logs).filter(l=>l&&matchesVehicle(l,vehicle,vehicles)&&!knownSample(l)&&maintenanceEvidence(schedule,l)!=="none");
 const usable=l=>l.id!=null&&counts.get(String(l.id))===1&&validDate(l.date)&&l.date<=asOf&&!l.importReviewRequired&&(l.mileage==null||String(l.mileage).trim()===""||num(l.mileage)!==null&&(num(vehicle.odometer)===null||num(l.mileage)<=num(vehicle.odometer)));
 const sort=(a,b)=>String(b.date).localeCompare(String(a.date))||(num(b.mileage)??-1)-(num(a.mileage)??-1)||String(a.id).localeCompare(String(b.id));
 const completed=matching.filter(l=>usable(l)&&maintenanceEvidence(schedule,l)==="complete").sort(sort);
 const partial=matching.filter(l=>usable(l)&&maintenanceEvidence(schedule,l)==="partial").sort(sort);
 const review=matching.filter(l=>!usable(l)).sort(sort);
 return {completed,partial,review,last:completed[0]||null};
}
// Owner reviews are planning decisions, stored on their vehicle, not completed
// services. Existing service history and stock are never modified by review.
const reviewField="motorNoteMaintenanceReviewsV1";
const evidenceKey=log=>log?JSON.stringify([String(log.id??""),String(log.date??""),num(log.mileage),String(log.serviceType??"")]):null;
const validReview=(row,vehicle,asOf)=>row&&typeof row.id==="string"&&row.id&&typeof row.scheduleId==="string"&&row.scheduleId&&validDate(row.reviewDate)&&row.reviewDate<=asOf&&(row.evidenceKey===null||typeof row.evidenceKey==="string")&&(
 row.kind==="reopen"||(row.kind==="skip"&&validDate(row.anchorDate)&&row.anchorDate<=row.reviewDate&&Number.isSafeInteger(row.anchorMileage)&&row.anchorMileage>=0&&num(vehicle.odometer)!==null&&row.anchorMileage<=num(vehicle.odometer)&&["completed-without-record","defer-historical-occurrence"].includes(row.reason)));
function reviewRows(vehicle){return arr(vehicle?.[reviewField]);}
function activeReview(schedule,vehicle,last,asOf){
 const row=reviewRows(vehicle).filter(r=>String(r?.scheduleId)===String(schedule.id)).at(-1);
 return validReview(row,vehicle,asOf)&&row.kind==="skip"&&row.evidenceKey===evidenceKey(last)?row:null;
}
function createReview({id,schedule,vehicle,last,asOf,kind="skip",anchorDate,anchorMileage,reason,confirmed}={}){
 if(!schedule||!vehicle||!confirmed||typeof id!=="string"||!id||!validDate(asOf)||!["skip","reopen"].includes(kind))throw Error("Confirm the specific service-history decision.");
 if(vehicle[reviewField]!==undefined&&!Array.isArray(vehicle[reviewField]))throw Error("Saved reviews need verification before editing.");
 const row={id,scheduleId:String(schedule.id),kind,reviewDate:asOf,evidenceKey:evidenceKey(last)};
 if(kind==="skip")Object.assign(row,{anchorDate,anchorMileage,reason});
 if(!validReview(row,vehicle,asOf)||reviewRows(vehicle).some(r=>r?.id===id))throw Error("Choose a real planning date, verified mileage and reason; no completion will be recorded.");
 if(kind==="skip"&&(!Number.isSafeInteger(schedule.intervalMiles)||schedule.intervalMiles<=0||!Number.isSafeInteger(schedule.intervalDays)||schedule.intervalDays<=0||row.anchorMileage+schedule.intervalMiles<=num(vehicle.odometer)||Date.parse(row.anchorDate)+schedule.intervalDays*86400000<=Date.parse(asOf)))throw Error("Choose an anchor whose planned mileage and calendar thresholds are still ahead, or plan the actual overdue work.");
 if(kind==="reopen"&&!activeReview(schedule,vehicle,last,asOf))throw Error("The previous skip decision no longer applies.");
 return row;
}
function projectMaintenance(schedule,vehicle,last,asOf,dailyMiles=28,matchedCount=0){
 const reviewed=activeReview(schedule,vehicle,last,asOf),anchor=reviewed?{date:reviewed.anchorDate,mileage:reviewed.anchorMileage}:last;
 const hasHistory=!!last,hasReviewedSkip=!!reviewed;
 const base={hasHistory,hasReviewedSkip,review:reviewed,lastPerformedMileage:last?num(last.mileage):null,lastPerformedDate:last?.date??null,lastLogId:last?.id??null,matchedCount,intervalMiles:schedule.intervalMiles,intervalDays:schedule.intervalDays};
 if(!anchor||!validDate(anchor.date)||anchor.date>asOf||!validDate(asOf))return {...base,status:"Review",basis:"unconfirmed",confidence:"Unknown",nextDueMileage:null,nextDueDate:"Not established",dueDateISO:null,remainingMiles:null,remainingDays:null,remainingDaysByDate:null,urgencyScore:0,mileageBaselineKnown:false};
 const odometer=num(vehicle.odometer),anchorMiles=num(anchor.mileage),mileageBaselineKnown=anchorMiles!==null&&odometer!==null&&anchorMiles<=odometer;
 const nextDueMileage=anchorMiles===null?null:anchorMiles+schedule.intervalMiles,remainingMiles=mileageBaselineKnown?nextDueMileage-odometer:null;
 const day=86400000,today=Date.parse(asOf),calendarDate=Date.parse(anchor.date)+schedule.intervalDays*day,remainingDaysByDate=Math.round((calendarDate-today)/day);
 dailyMiles=Math.max(5,Math.min(150,Number(dailyMiles)||28));
 const daysToMileage=mileageBaselineKnown?Math.ceil(remainingMiles/dailyMiles):Infinity;
 const dueByMileage=mileageBaselineKnown&&remainingMiles<=0,dueByDate=remainingDaysByDate<=0;
 const dueSoonMileage=mileageBaselineKnown&&remainingMiles>0&&remainingMiles<=Math.max(500,dailyMiles*30),dueSoonDate=remainingDaysByDate>0&&remainingDaysByDate<=30;
 const mileageProgress=mileageBaselineKnown?Math.max(0,Math.min(1,1-remainingMiles/schedule.intervalMiles)):0,dateProgress=Math.max(0,Math.min(1,1-remainingDaysByDate/schedule.intervalDays));
 const urgencyScore=Math.round(Math.max(mileageProgress,dateProgress)*100);
 let status="Green";if(dueByMileage||dueByDate)status="Red";else if(dueSoonMileage||dueSoonDate)status="Orange";else if((mileageBaselineKnown&&remainingMiles<=1500)||remainingDaysByDate<=90)status="Yellow";
 // Calendar and actual mileage thresholds remain authoritative. A past mileage
 // crossing cannot be dated from an average: today's date is only an estimate.
 const useMileage=dueByMileage||(!dueByDate&&daysToMileage<=remainingDaysByDate),projectedDate=useMileage?Math.min(calendarDate,today+Math.max(0,daysToMileage)*day):calendarDate;
 return {...base,anchorDate:anchor.date,anchorMileage:anchorMiles, nextDueMileage,remainingMiles,remainingDays:Math.min(daysToMileage,remainingDaysByDate),remainingDaysByDate,urgencyScore,status,nextDueDate:new Date(projectedDate).toLocaleDateString(undefined,{timeZone:"UTC"}),dueDateISO:new Date(projectedDate).toISOString().slice(0,10),dailyMiles:Math.round(dailyMiles*10)/10,confidence:hasReviewedSkip?"Planning estimate":matchedCount>=2?"High":"Medium",basis:useMileage?"mileage":"time",mileageBaselineKnown};
}
const api={history,evidence,searchText,matchesVehicle,maintenanceEvidence,knownSample,reconcileMaintenance,serviceTitle,reviewField,reviewRows,evidenceKey,activeReview,createReview,projectMaintenance};root.MotorNoteHistory=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
