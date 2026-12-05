/* V23 reminders: pure local record lifecycle. No diagnosis, repair, inventory or notification side effects. */
(function(root){
"use strict";
const requireThat=(value,message)=>{if(!value)throw Error(message);};
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const text=(value,max,label,required=false)=>{
 requireThat(typeof value==="string",label+" must be text.");
 const out=value.trim();requireThat(out.length<=max&&(!required||out.length>0),label+" is invalid.");return out;
};
const day=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
const time=v=>typeof v==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const instant=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const identifier=v=>typeof v==="string"&&v.trim()===v&&v.length>0&&v.length<=160;
function fields(d,vehicles){
 requireThat(d&&typeof d==="object"&&Array.isArray(vehicles),"Invalid reminder context.");
 requireThat(["vehicle","garage"].includes(d.scope),"Select a reminder scope.");
 const vehicleId=d.scope==="vehicle"?String(d.vehicleId??""):null;
 requireThat(d.scope==="garage"?(d.vehicleId==null||d.vehicleId===""):vehicleId&&vehicles.some(v=>same(v.id,vehicleId)),"Select a known vehicle.");
 requireThat(["low","normal","high"].includes(d.priority),"Invalid reminder priority.");
 const dueDate=d.dueDate??"",dueTime=d.dueTime??"",dueMileage=d.dueMileage??null;
 requireThat(dueDate===""||day(dueDate),"Invalid reminder date.");
 requireThat(dueTime===""||(day(dueDate)&&time(dueTime)),"A reminder time requires a valid date.");
 requireThat(dueMileage===null||(d.scope==="vehicle"&&Number.isSafeInteger(dueMileage)&&dueMileage>=0),"Mileage requires a vehicle and a nonnegative whole number.");
 const repeatKind=d.repeatKind??"",repeatEvery=d.repeatEvery??null;
 requireThat(["","days","miles"].includes(repeatKind),"Invalid recurrence type.");
 if(repeatKind==="")requireThat(repeatEvery===null,"Repeat interval requires a recurrence type.");
 else{
  requireThat(Number.isSafeInteger(repeatEvery)&&repeatEvery>=1&&repeatEvery<=(repeatKind==="days"?3650:1000000),"Invalid repeat interval.");
  requireThat(repeatKind==="days"?!!dueDate&&dueMileage===null:d.scope==="vehicle"&&dueMileage!==null&&!dueDate,"Choose a single matching first due date or mileage for recurrence.");
 }
 return {scope:d.scope,vehicleId,title:text(d.title,160,"Title",true),note:text(d.note??"",4000,"Note"),priority:d.priority,dueDate,dueTime,dueMileage,...(repeatKind?{repeatKind,repeatEvery}:{})};
}
function validate(rows,vehicles){
 requireThat(Array.isArray(rows),"Invalid reminder collection.");
 const ids=new Set(),successors=new Set();
 for(const r of rows){
  requireThat(r&&identifier(r.id)&&!ids.has(r.id),"Missing or duplicate reminder identity.");ids.add(r.id);
  const f=fields(r,vehicles);
  requireThat(Object.keys(f).every(k=>r[k]===f[k]),"Noncanonical reminder fields.");
  requireThat(instant(r.createdAt)&&instant(r.updatedAt)&&r.updatedAt>=r.createdAt,"Invalid reminder timestamps.");
  requireThat(["open","snoozed","resolved"].includes(r.status),"Invalid reminder state.");
  requireThat(r.status==="snoozed"?instant(r.snoozedUntil)&&r.snoozedUntil>r.updatedAt:r.snoozedUntil===null,"Invalid snooze state.");
  requireThat(r.status==="resolved"?instant(r.resolvedAt)&&r.resolvedAt===r.updatedAt:r.resolvedAt===null,"Invalid resolution state.");
  if(r.previousOccurrenceId!==undefined){
   requireThat(identifier(r.previousOccurrenceId)&&r.previousOccurrenceId!==r.id&&!successors.has(r.previousOccurrenceId),"Invalid or duplicate recurring successor.");
   successors.add(r.previousOccurrenceId);
  }
 }
 const byId=new Map(rows.map(r=>[r.id,r]));
 for(const r of rows)if(r.previousOccurrenceId!==undefined){
  const prev=byId.get(r.previousOccurrenceId);
  requireThat(prev?.status==="resolved"&&!!prev.repeatKind&&prev.resolvedAt===r.createdAt&&prev.createdAt<r.createdAt,"Invalid recurring history link.");
 }
 return rows;
}
function create(rows,draft,vehicles,id,now){
 validate(rows,vehicles);requireThat(identifier(id)&&!rows.some(r=>r.id===id)&&instant(now),"Invalid new reminder identity or timestamp.");
 return [...rows,{...fields(draft,vehicles),id,status:"open",createdAt:now,updatedAt:now,snoozedUntil:null,resolvedAt:null}];
}
function change(rows,id,vehicles,now,fn){
 validate(rows,vehicles);const r=rows.find(x=>x.id===id);
 requireThat(r&&instant(now)&&now>=r.updatedAt,"Reminder not found or invalid change timestamp.");
 const next=rows.map(x=>x===r?{...fn(r),updatedAt:now}:x);validate(next,vehicles);return next;
}
function edit(rows,id,draft,vehicles,now){
 return change(rows,id,vehicles,now,r=>{
  requireThat(r.status!=="resolved","Reopen the reminder before editing.");
  // Editing explicitly resumes the reminder, clearing any old snooze.
  const {repeatKind,repeatEvery,...rest}=r;
  const updated=fields(draft,vehicles);
  // A new occurrence may change its schedule, but cannot silently move its history to another vehicle or scope.
  if(r.previousOccurrenceId!==undefined)requireThat(updated.scope===r.scope&&updated.vehicleId===r.vehicleId,"Recurring history belongs to its original scope and vehicle. Create a separate reminder instead.");
  return {...rest,...updated,status:"open",snoozedUntil:null};
 });
}
function snooze(rows,id,until,vehicles,now){
 requireThat(instant(until)&&instant(now)&&until>now,"Choose a future snooze time.");
 return change(rows,id,vehicles,now,r=>{requireThat(r.status!=="resolved","Cannot snooze a resolved reminder.");return {...r,status:"snoozed",snoozedUntil:until};});
}
function resolve(rows,id,vehicles,now){
 return change(rows,id,vehicles,now,r=>{requireThat(r.status!=="resolved","Reminder is already resolved.");requireThat(!r.repeatKind,"Use recurring completion to schedule the next occurrence.");return {...r,status:"resolved",resolvedAt:now,snoozedUntil:null};});
}
function completeOccurrence(rows,id,vehicles,nextId,now,today){
 validate(rows,vehicles);
 const source=rows.find(r=>r.id===id);
 requireThat(source&&source.repeatKind&&source.status!=="resolved","An open recurring reminder is required.");
 requireThat(instant(now)&&now>source.createdAt&&now>=source.updatedAt&&day(today)&&identifier(nextId)&&!rows.some(r=>r.id===nextId),"Invalid recurrence completion context.");
 let nextDate="",nextMileage=null;
 if(source.repeatKind==="days"){
  const date=new Date(today+"T00:00:00Z");date.setUTCDate(date.getUTCDate()+source.repeatEvery);
  nextDate=date.toISOString().slice(0,10);requireThat(day(nextDate),"Next due date exceeds supported range.");
 }else{
  const odo=vehicles.find(v=>same(v.id,source.vehicleId))?.odometer;
  requireThat(Number.isSafeInteger(odo)&&odo>0,"Record a known current odometer before completing a mileage reminder.");
  nextMileage=odo+source.repeatEvery;requireThat(Number.isSafeInteger(nextMileage),"Next mileage exceeds supported range.");
 }
 const done={...source,status:"resolved",resolvedAt:now,updatedAt:now,snoozedUntil:null};
 const successor={...fields({...source,dueDate:nextDate,dueMileage:nextMileage},vehicles),id:nextId,status:"open",createdAt:now,updatedAt:now,snoozedUntil:null,resolvedAt:null,previousOccurrenceId:id};
 const next=[...rows.map(r=>r.id===id?done:r),successor];validate(next,vehicles);return next;
}
function reopen(rows,id,vehicles,now){
 requireThat(!rows.some(r=>r.previousOccurrenceId===id),"This completed occurrence has a successor; edit the current occurrence instead.");
 return change(rows,id,vehicles,now,r=>{requireThat(r.status==="resolved","Reminder is not resolved.");return {...r,status:"open",resolvedAt:null};});
}
function project(rows,vehicles,{today,localTime,now}={}){
 validate(rows,vehicles);requireThat(day(today)&&time(localTime)&&instant(now),"Valid local date, time and timestamp required.");
 return rows.filter(r=>r.status!=="resolved").map(r=>{
  const vehicle=vehicles.find(v=>same(v.id,r.vehicleId)),odo=vehicle?.odometer;
  const mileageKnown=typeof odo==="number"&&Number.isSafeInteger(odo)&&odo>0;
  const dateDue=!!r.dueDate&&(r.dueDate<today||r.dueDate===today&&(!r.dueTime||r.dueTime<=localTime));
  const mileageDue=r.dueMileage!==null&&mileageKnown&&odo>=r.dueMileage;
  const snoozed=r.status==="snoozed"&&r.snoozedUntil>now;
  const unscheduled=!r.dueDate&&r.dueMileage===null;
  const due=!snoozed&&(dateDue||mileageDue||unscheduled);
  const daysRemaining=r.dueDate?Math.round((Date.parse(r.dueDate)-Date.parse(today))/86400000):null;
  const milesRemaining=r.dueMileage!==null&&mileageKnown?r.dueMileage-odo:null;
  const overdue=(daysRemaining!==null&&(daysRemaining<0||daysRemaining===0&&!!r.dueTime&&r.dueTime<localTime))||(milesRemaining!==null&&milesRemaining<0);
  const mileageUnknown=r.dueMileage!==null&&!mileageKnown;
  const dueToday=dateDue&&!overdue;
  const upcoming=!due&&(daysRemaining!==null&&daysRemaining<=7||milesRemaining!==null&&milesRemaining<=250);
  const scheduleState=snoozed?"snoozed":overdue?"overdue":dueToday?"due-today":mileageDue?"mileage-due":unscheduled?"unscheduled":upcoming?"upcoming":mileageUnknown?"unknown-mileage":"scheduled";
  const rank=snoozed?0:due?Math.min(94,({high:94,normal:77,low:55})[r.priority]+(overdue?5:0)):({high:48,normal:34,low:20})[r.priority]+(upcoming?5:0);
  return {...r,location:r.scope==="garage"?"Garage":vehicle.name,snoozed,due,dateDue,mileageDue,mileageUnknown,rank,scheduleState,daysRemaining,milesRemaining};
 }).sort((a,b)=>b.rank-a.rank||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
}
// Use a versioned extension within the existing portable vehicle collection.
// A garage-wide record has no vehicle identity; the carrier is storage only.
const storageField="motorNoteRemindersV1";
function readVehicles(vehicles){
 requireThat(Array.isArray(vehicles),"Invalid reminder vehicle collection.");
 const rows=[];
 for(const v of vehicles){
  if(!Object.hasOwn(v,storageField))continue;
  const ext=v[storageField];
  requireThat(Array.isArray(ext),"Invalid stored reminder collection.");
  for(const r of ext){
   requireThat(r&&((r.scope==="vehicle"&&same(r.vehicleId,v.id))||(r.scope==="garage"&&r.vehicleId===null)),"Reminder storage scope mismatch.");
   rows.push(r);
  }
 }
 validate(rows,vehicles);
 return JSON.parse(JSON.stringify(rows));
}
function writeVehicles(vehicles,rows){
 requireThat(Array.isArray(vehicles)&&vehicles.length>0,"At least one vehicle is required for reminder storage.");
 readVehicles(vehicles);validate(rows,vehicles);
 const ids=vehicles.map(v=>String(v.id??""));
 requireThat(ids.every(Boolean)&&new Set(ids).size===ids.length,"Invalid vehicle identities.");
 const carrier=[...ids].sort()[0];
 const next=vehicles.map(v=>{
  const n={...v},assigned=rows.filter(r=>r.scope==="garage"?String(v.id)===carrier:same(v.id,r.vehicleId));
  if(assigned.length)n[storageField]=JSON.parse(JSON.stringify(assigned));else delete n[storageField];
  return n;
 });
 requireThat(readVehicles(next).length===rows.length,"Reminder storage lost a record.");
 return next;
}
function linkedProject(projects,id){
 requireThat(Array.isArray(projects),"Invalid project collection.");
 const matches=projects.filter(p=>p.reminderOrigin?.reminderId===id);
 requireThat(matches.length<=1,"Multiple projects reference this reminder; review existing links.");
 return matches[0]||null;
}
function createProject(rows,projects,vehicles,id,projectId,now){
 validate(rows,vehicles);
 const source=rows.find(r=>r.id===id);
 requireThat(source&&source.scope==="vehicle"&&source.status!=="resolved","Select an open vehicle reminder before creating a repair project.");
 requireThat(!linkedProject(projects,id),"A project already exists for this reminder.");
 requireThat(identifier(projectId)&&instant(now)&&now>=source.updatedAt&&!projects.some(p=>same(p.id,projectId)),"Invalid project identity or timestamp.");
 const vehicle=vehicles.find(v=>same(v.id,source.vehicleId));
 const origin={reminderId:source.id,vehicleId:source.vehicleId,title:source.title,note:source.note,priority:source.priority,dueDate:source.dueDate,dueTime:source.dueTime,dueMileage:source.dueMileage,observedAt:source.createdAt,sourceUpdatedAt:source.updatedAt,linkedAt:now};
 return {id:projectId,vehicleId:vehicle.id,title:source.title,category:"Inspection / diagnosis",description:[source.note,"Created from an observation. Confirm the symptom, diagnosis and applicable factory procedure before planning repairs."].filter(Boolean).join("\n\n"),budget:0,actualCost:0,status:"Planned",priority:{high:"High",normal:"Medium",low:"Low"}[source.priority],dueDate:source.dueDate,completion:0,tasks:[{id:projectId+"-inspect",name:"Inspect the reported condition and verify diagnosis",done:false}],milestones:[],procedures:[],partRequirements:[],repairPlan:null,purchaseOrders:[],costEntries:[],attachments:[],createdAt:now,updatedAt:now,reminderOrigin:origin};
}
// Read-only reconciliation: an observation and a repair have independent lifecycles.
function reconcile(rows,projects,vehicles){
 validate(rows,vehicles);requireThat(Array.isArray(projects),"Invalid project collection.");
 const byId=new Map(rows.map(r=>[r.id,r])),groups=new Map(),issues=[],links=[];
 for(const p of projects){
  if(!p.reminderOrigin)continue;
  const id=p.reminderOrigin.reminderId;
  if(!identifier(id)){issues.push({kind:"invalid-origin",projectId:p.id});continue;}
  if(!groups.has(id))groups.set(id,[]);groups.get(id).push(p);
 }
 for(const [id,ps] of groups){
  const source=byId.get(id);
  if(ps.length!==1){issues.push({kind:"duplicate-link",reminderId:id,projectIds:ps.map(p=>p.id)});continue;}
  const p=ps[0];
  if(!source){issues.push({kind:"missing-reminder",projectId:p.id,reminderId:id});continue;}
  if(source.scope!=="vehicle"||!same(source.vehicleId,p.vehicleId)||!same(source.vehicleId,p.reminderOrigin.vehicleId)){
   issues.push({kind:"vehicle-mismatch",projectId:p.id,reminderId:id});continue;
  }
  links.push({reminderId:id,projectId:p.id,projectStatus:String(p.status||"Not recorded"),reminderStatus:source.status,
   observationChanged:source.title!==p.reminderOrigin.title||source.note!==p.reminderOrigin.note,
   reviewNeeded:source.status!=="resolved"&&/^completed$/i.test(p.status||"")});
 }
 return {links,issues};
}
// A reminder-derived plan is not a predictive schedule or service record.
function createMaintenancePlan(rows,plans,projects,vehicles,id,planId,now){
 validate(rows,vehicles);requireThat(Array.isArray(plans)&&Array.isArray(projects),"Invalid work collections.");
 const source=rows.find(r=>r.id===id);
 requireThat(source&&source.scope==="vehicle"&&source.status!=="resolved","Select an open vehicle reminder before planning maintenance.");
 requireThat(!linkedProject(projects,id)&&!plans.some(p=>p.reminderOrigin?.reminderId===id),"Work already linked to this reminder.");
 requireThat(identifier(planId)&&instant(now)&&now>=source.updatedAt&&!plans.some(p=>same(p.id,planId)),"Invalid maintenance plan identity or timestamp.");
 const vehicle=vehicles.find(v=>same(v.id,source.vehicleId));
 const origin={reminderId:source.id,vehicleId:source.vehicleId,title:source.title,note:source.note,priority:source.priority,dueDate:source.dueDate,dueTime:source.dueTime,dueMileage:source.dueMileage,observedAt:source.createdAt,sourceUpdatedAt:source.updatedAt,linkedAt:now};
 return {id:planId,vehicleId:vehicle.id,scheduleId:null,title:source.title,priority:{high:"High",normal:"Medium",low:"Low"}[source.priority],targetMileage:source.dueMileage,targetDate:source.dueDate,estimatedMin:0,estimatedMax:0,actualCost:0,status:"Planned",notes:source.note,createdAt:now,startedAt:null,completedAt:null,tasks:[{name:"Review the original observation and confirm applicable maintenance requirements",done:false},{name:"Perform the confirmed maintenance or inspection",done:false},{name:"Verify and record actual completed work",done:false}],parts:[],reminderOrigin:origin};
}
// Cross-collection review: never infer completion or choose between conflicting links.
function reconcileWork(rows,projects,plans,vehicles){
 const projectResult=reconcile(rows,projects,vehicles),planResult=reconcile(rows,plans,vehicles);
 const issues=[...projectResult.issues.map(i=>({...i,workKind:"project"})),...planResult.issues.map(i=>({...i,workKind:"maintenance"}))];
 const projectIds=new Set(projects.filter(p=>p.reminderOrigin).map(p=>p.reminderOrigin.reminderId));
 const conflicts=new Set(plans.filter(p=>p.reminderOrigin&&projectIds.has(p.reminderOrigin.reminderId)).map(p=>p.reminderOrigin.reminderId));
 for(const reminderId of conflicts)issues.push({kind:"cross-work-conflict",reminderId});
 const links=[...projectResult.links.map(l=>({...l,workKind:"project"})),...planResult.links.map(l=>({...l,workKind:"maintenance"}))].filter(l=>!conflicts.has(l.reminderId));
 return {links,issues};
}
const api={fields,validate,create,edit,snooze,resolve,reopen,project,readVehicles,writeVehicles,linkedProject,createProject,completeOccurrence,reconcile,reconcileWork,createMaintenancePlan};root.MotorNoteReminders=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
