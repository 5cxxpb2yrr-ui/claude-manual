import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const R=createRequire(import.meta.url)("../public/garage-reminders.js");
const vehicles=[{id:"fixture-v",name:"Synthetic vehicle",odometer:100000}];
const now="2026-01-01T12:00:00.000Z",later="2026-01-01T13:00:00.000Z",after="2026-01-01T14:00:00.000Z";
const context={today:"2026-01-01",localTime:"07:00",now};
const draft={scope:"vehicle",vehicleId:"fixture-v",title:"Inspect unusual noise",note:"Observation only",priority:"high",dueDate:"",dueTime:"",dueMileage:null};
const make=(patch={},id="r1")=>R.create([],{...draft,...patch},vehicles,id,now);
test("new observation is open, scoped, canonical, and does not mutate input or vehicle",()=>{
 const rows=[],before=JSON.stringify(vehicles),next=R.create(rows,draft,vehicles,"r1",now);
 assert.deepEqual(rows,[]);assert.equal(JSON.stringify(vehicles),before);assert.equal(next[0].status,"open");
 assert.equal(next[0].vehicleId,"fixture-v");assert.equal(R.project(next,vehicles,context)[0].due,true);
 assert.throws(()=>R.create(next,draft,vehicles,"r1",now),/identity/);
});
test("date, local time and mileage triggers are independent, with unknown mileage explicit",()=>{
 const rows=make({dueDate:"2026-01-01",dueTime:"08:00",dueMileage:100001});
 assert.equal(R.project(rows,vehicles,context)[0].due,false);
 assert.equal(R.project(rows,vehicles,{...context,localTime:"08:00"})[0].due,true);
 assert.equal(R.project(rows,[{...vehicles[0],odometer:100001}],context)[0].due,true);
 const missing=R.project(rows,[{...vehicles[0],odometer:0}],context)[0];
 assert.equal(missing.mileageUnknown,true);assert.equal(missing.due,false);
});
test("snooze hides due action until expiry, editing resumes, resolution and reopening preserve identity",()=>{
 const initial=make(),snoozed=R.snooze(initial,"r1",after,vehicles,later);
 assert.equal(R.project(snoozed,vehicles,{...context,now:later})[0].due,false);
 assert.equal(R.project(snoozed,vehicles,{...context,now:after})[0].due,true);
 const edited=R.edit(snoozed,"r1",{...draft,title:"Review observation"},vehicles,later);
 assert.equal(edited[0].snoozedUntil,null);assert.equal(edited[0].createdAt,now);
 const resolved=R.resolve(edited,"r1",vehicles,after);
 assert.deepEqual(R.project(resolved,vehicles,{...context,now:after}),[]);
 assert.equal(initial[0].status,"open");
 assert.throws(()=>R.snooze(resolved,"r1","2026-01-02T00:00:00.000Z",vehicles,after),/resolved/);
 assert.equal(R.reopen(resolved,"r1",vehicles,after)[0].status,"open");
});
test("invalid vehicle, dates, times, mileage, duplicate IDs and corrupt lifecycle fail closed",()=>{
 for(const patch of [{vehicleId:"other"},{dueDate:"2026-02-30"},{dueTime:"08:00"},{dueDate:"2026-01-01",dueTime:"25:00"},{dueMileage:-1},{dueMileage:1.5},{title:" "},{scope:"garage",vehicleId:"fixture-v"},{scope:"garage",vehicleId:null,dueMileage:1}])assert.throws(()=>make(patch));
 const row=make()[0];assert.throws(()=>R.validate([row,row],vehicles),/duplicate/);
 assert.throws(()=>R.validate([{...row,status:"resolved"}],vehicles),/resolution/);
 assert.throws(()=>R.snooze([row],"r1",now,vehicles,now),/future/);
 assert.throws(()=>R.resolve([row],"r1",vehicles,"2025-01-01T00:00:00.000Z"),/timestamp/);
});
test("shared garage reminders and due priorities rank without mixing or changing records",()=>{
 const garage=make({scope:"garage",vehicleId:null,priority:"low"},"g")[0],high=make({priority:"high"},"h")[0],future=make({dueDate:"2026-01-03"},"f")[0];
 const rows=[garage,high,future],before=JSON.stringify(rows),rank=R.project(rows,vehicles,context);
 assert.deepEqual(rank.map(x=>x.id),["h","g","f"]);assert.equal(rank[1].location,"Garage");assert.equal(JSON.stringify(rows),before);
});

test("versioned storage preserves vehicle and garage scopes, legacy records and other extensions",()=>{
 const base=[{...vehicles[0],motorNoteConsumablesV1:[],ownerNote:"unchanged"},{id:"a-car",name:"Second car"}];
 const initial=JSON.stringify(base),rows=[make()[0],make({scope:"garage",vehicleId:null},"g")[0]];
 assert.deepEqual(R.readVehicles(base),[]);
 const stored=R.writeVehicles(base,rows);
 assert.equal(JSON.stringify(base),initial);
 assert.deepEqual(stored[0].motorNoteConsumablesV1,[]);
 assert.equal(stored[0].ownerNote,"unchanged");
 assert.equal(stored[0].motorNoteRemindersV1[0].vehicleId,"fixture-v");
 assert.equal(stored[1].motorNoteRemindersV1[0].vehicleId,null);
 assert.deepEqual(R.readVehicles(JSON.parse(JSON.stringify(stored))),rows);
 const detached=R.readVehicles(stored);detached[0].title="changed";assert.equal(stored[0].motorNoteRemindersV1[0].title,rows[0].title);
 const empty=R.writeVehicles(stored,[]);assert.ok(empty.every(v=>!Object.hasOwn(v,"motorNoteRemindersV1")));
});
test("storage rejects corrupt collections, cross-vehicle records and duplicate reminder IDs",()=>{
 const row=make()[0];
 assert.throws(()=>R.readVehicles([{...vehicles[0],motorNoteRemindersV1:null}]),/collection/);
 assert.throws(()=>R.readVehicles([...vehicles,{id:"other",motorNoteRemindersV1:[row]}]),/scope/);
 assert.throws(()=>R.readVehicles([{...vehicles[0],motorNoteRemindersV1:[row,row]}]),/duplicate/);
 assert.throws(()=>R.writeVehicles(vehicles,[{...row,vehicleId:"other"}]),/known vehicle/);
});

test("explicit conversion preserves original observation and creates only an unconfirmed inspection project",()=>{
 const rows=make({dueMileage:101000}),before=JSON.stringify(rows);
 const p=R.createProject(rows,[],vehicles,"r1","project-fixture",later);
 assert.equal(p.status,"Planned");assert.equal(p.reminderOrigin.reminderId,"r1");
 assert.equal(p.reminderOrigin.note,draft.note);assert.equal(p.reminderOrigin.dueMileage,101000);
 assert.deepEqual(p.partRequirements,[]);assert.deepEqual(p.procedures,[]);
 assert.equal(p.tasks[0].done,false);assert.equal(JSON.stringify(rows),before);
 assert.equal(R.linkedProject([p],"r1"),p);
 assert.throws(()=>R.createProject(rows,[p],vehicles,"r1","other",after),/already exists/);
 assert.throws(()=>R.linkedProject([p,{...p,id:"other"}],"r1"),/Multiple/);
 assert.throws(()=>R.createProject(make({scope:"garage",vehicleId:null}),[],vehicles,"r1","p",later),/open vehicle/);
 assert.throws(()=>R.createProject(R.resolve(rows,"r1",vehicles,later),[],vehicles,"r1","p",after),/open vehicle/);
});

test("recurring calendar completion preserves resolved history, leap day and local due time",()=>{
 const rows=make({dueDate:"2026-01-01",dueTime:"08:00",repeatKind:"days",repeatEvery:1});
 const next=R.completeOccurrence(rows,"r1",vehicles,"r2",later,"2028-02-28");
 assert.equal(next[0].status,"resolved");assert.equal(next[1].dueDate,"2028-02-29");assert.equal(next[1].dueTime,"08:00");assert.equal(next[1].previousOccurrenceId,"r1");assert.equal(rows[0].status,"open");
 assert.throws(()=>R.reopen(next,"r1",vehicles,after),/successor/);
 assert.throws(()=>R.completeOccurrence(next,"r1",vehicles,"r3",after,"2028-02-29"),/open recurring/);
 assert.throws(()=>R.resolve(rows,"r1",vehicles,later),/recurring completion/);
 assert.deepEqual(R.readVehicles(R.writeVehicles(vehicles,next)),next);
 const stop=R.edit(next,"r2",{...draft,dueDate:"2028-02-29"},vehicles,after);
 assert.equal(stop[1].repeatKind,undefined);assert.equal(R.resolve(stop,"r2",vehicles,after)[1].status,"resolved");
});
test("mileage recurrence starts from known actual odometer, rejects bad intervals and missing history",()=>{
 const rows=make({dueMileage:90000,repeatKind:"miles",repeatEvery:500});
 const next=R.completeOccurrence(rows,"r1",vehicles,"r2",later,"2026-01-01");
 assert.equal(next[1].dueMileage,100500);
 assert.throws(()=>R.completeOccurrence(rows,"r1",[{...vehicles[0],odometer:0}],"r2",later,"2026-01-01"),/known current odometer/);
 assert.throws(()=>R.validate([next[1]],vehicles),/history link/);
 for(const patch of [{repeatKind:"days",repeatEvery:1},{repeatKind:"miles",repeatEvery:0,dueMileage:100000},{repeatKind:"days",repeatEvery:7,dueDate:"2026-01-01",dueMileage:100000},{repeatKind:"days",repeatEvery:1.5,dueDate:"2026-01-01"}])assert.throws(()=>make(patch));
});

test("reminder scheduling states and countdowns project without mutating history",()=>{
 const project=(patch,ctx=context,vs=vehicles)=>R.project(make(patch),vs,ctx)[0];
 assert.equal(project({dueDate:"2025-12-30"}).scheduleState,"overdue");
 assert.equal(project({dueDate:"2025-12-30"}).daysRemaining,-2);
 assert.equal(project({dueDate:"2026-01-01"}).scheduleState,"due-today");
 assert.equal(project({dueDate:"2026-01-01",dueTime:"06:59"}).scheduleState,"overdue");
 assert.equal(project({dueDate:"2026-01-01",dueTime:"08:00"}).scheduleState,"upcoming");
 assert.equal(project({dueDate:"2026-01-08"}).scheduleState,"upcoming");
 assert.equal(project({dueDate:"2026-01-09"}).scheduleState,"scheduled");
 assert.equal(project({dueMileage:100250}).scheduleState,"upcoming");
 assert.equal(project({dueMileage:100250}).milesRemaining,250);
 assert.equal(project({dueMileage:100251}).scheduleState,"scheduled");
 assert.equal(project({dueMileage:100000}).scheduleState,"mileage-due");
 assert.equal(project({dueMileage:99999}).scheduleState,"overdue");
 assert.equal(project({dueMileage:100250},context,[{...vehicles[0],odometer:0}]).scheduleState,"unknown-mileage");
 assert.equal(project({}).scheduleState,"unscheduled");
 const rows=R.snooze(make({dueDate:"2025-12-30"}),"r1",after,vehicles,later);
 const p=R.project(rows,vehicles,{...context,now:later})[0];
 assert.equal(p.scheduleState,"snoozed");assert.equal(p.rank,0);assert.equal(p.due,false);
 assert.equal(R.project(rows,vehicles,{...context,now:after})[0].scheduleState,"overdue");
});
test("Mission Control displays countdowns, keeps upcoming reminders nonactionable and opens the original record",()=>{
 const M=createRequire(import.meta.url)("../public/garage-mission.js");
 const rows=R.create(make({dueDate:"2025-12-30"}),{...draft,dueMileage:100250},vehicles,"r2",now);
 const reminders=R.project(rows,vehicles,context);
 const mission=M.build({today:context.today,reminders});
 assert.equal(mission.next.id,"reminder:r1");
 assert.match(mission.next.detail,/Overdue.*2 days overdue/);
 assert.deepEqual(mission.next.target,{reminderId:"r1"});
 const waiting=mission.groups.find(g=>g.name==="Waiting").rows.find(r=>r.id==="reminder:r2");
 assert.match(waiting.detail,/Due soon.*250 mi remaining/);
 assert.equal(waiting.actionable,false);
 assert.equal(mission.actionCount,1);
});


test("reconciliation preserves independent lifecycles and original observation evidence",()=>{
 const rows=make(),p=R.createProject(rows,[],vehicles,"r1","p1",later),projects=[{...p,status:"Completed"}],edited=R.edit(rows,"r1",{...draft,note:"Changed observation"},vehicles,after),before=JSON.stringify([edited,projects]);
 const result=R.reconcile(edited,projects,vehicles);assert.equal(result.links.length,1);assert.equal(result.links[0].reviewNeeded,true);assert.equal(result.links[0].observationChanged,true);assert.equal(JSON.stringify([edited,projects]),before);
 assert.equal(R.reconcile(R.resolve(edited,"r1",vehicles,after),projects,vehicles).links[0].reviewNeeded,false);
 assert.equal(R.reconcile(rows,[p,{...p,id:"p2"}],vehicles).issues[0].kind,"duplicate-link");
 assert.equal(R.reconcile([],projects,vehicles).issues[0].kind,"missing-reminder");
 assert.equal(R.reconcile(rows,[{...p,vehicleId:"other"}],vehicles).issues[0].kind,"vehicle-mismatch");
});


test("reminder maintenance conversion preserves evidence and creates a standalone unstarted plan without recording service",()=>{
 const rows=make({dueMileage:101000}),before=JSON.stringify(rows),p=R.createMaintenancePlan(rows,[],[],vehicles,"r1","maint-fixture",later);
 assert.equal(p.status,"Planned");assert.equal(p.scheduleId,null);assert.equal(p.targetMileage,101000);assert.equal(p.targetDate,"");assert.equal(p.reminderOrigin.note,draft.note);assert.equal(p.completedAt,null);assert.deepEqual(p.parts,[]);assert.ok(p.tasks.every(t=>!t.done));assert.equal(JSON.stringify(rows),before);
 assert.equal(R.reconcile(rows,[p],vehicles).links[0].projectId,p.id);
 assert.throws(()=>R.createMaintenancePlan(rows,[p],[],vehicles,"r1","other",after),/already linked/);
 assert.throws(()=>R.createMaintenancePlan(rows,[],[R.createProject(rows,[],vehicles,"r1","p",later)],vehicles,"r1","other",after),/already linked/);
 assert.throws(()=>R.createMaintenancePlan(make({scope:"garage",vehicleId:null}),[],[],vehicles,"r1","p",later),/open vehicle/);
 assert.throws(()=>R.createMaintenancePlan(R.resolve(rows,"r1",vehicles,later),[],[],vehicles,"r1","p",after),/open vehicle/);
 assert.equal(R.createMaintenancePlan(make(),[],[],vehicles,"r1","p",later).targetMileage,null);
});

test("cross-work reconciliation identifies conflicting links without mutating either collection",()=>{
 const rows=make(),p=R.createProject(rows,[],vehicles,"r1","p1",later),plan=R.createMaintenancePlan(rows,[],[],vehicles,"r1","m1",later);
 const before=JSON.stringify([rows,p,plan]);
 assert.equal(R.reconcileWork(rows,[p],[],vehicles).links[0].workKind,"project");
 assert.equal(R.reconcileWork(rows,[],[plan],vehicles).links[0].workKind,"maintenance");
 const conflict=R.reconcileWork(rows,[p],[plan],vehicles);
 assert.equal(conflict.links.length,0);assert.ok(conflict.issues.some(i=>i.kind==="cross-work-conflict"));
 assert.equal(R.reconcileWork(rows,[],[{...plan,vehicleId:"other"}],vehicles).issues[0].workKind,"maintenance");
 assert.equal(JSON.stringify([rows,p,plan]),before);
});
test("Mission Control consolidates actionable linked project but preserves separately actionable changed and completed observations",()=>{
 const M=createRequire(import.meta.url)("../public/garage-mission.js");
 const rows=make(),p=R.createProject(rows,[],vehicles,"r1","p1",later);
 const build=(rs,ps,plans=[])=>M.build({today:context.today,projects:ps,reminders:R.project(rs,vehicles,context),reminderLinks:R.reconcileWork(rs,ps,plans,vehicles)});
 const mission=build(rows,[p]);
 assert.equal(mission.actionCount,1);assert.equal(mission.next.id,"project:p1");assert.equal(mission.next.rank,94);
 assert.match(mission.next.detail,/Reminder: Inspect unusual noise/);
 const retained=mission.groups.find(g=>g.name==="Waiting").rows.find(x=>x.id==="reminder:r1");
 assert.equal(retained.actionable,false);assert.deepEqual(retained.target,{reminderId:"r1"});
 const changed=R.edit(rows,"r1",{...draft,note:"Different observation"},vehicles,after);
 assert.equal(build(changed,[p]).groups.find(g=>g.name==="Review").rows.find(x=>x.id==="reminder:r1").actionable,true);
 assert.equal(build(rows,[{...p,status:"Completed"}]).next.id,"reminder:r1");
 assert.equal(build(rows,[{...p,status:"Waiting for parts"}]).next.id,"reminder:r1");
 const plan=R.createMaintenancePlan(rows,[],[],vehicles,"r1","m1",later);
 assert.match(build(rows,[],[plan]).next.detail,/Linked maintenance plan/);
 const conflict=build(rows,[p],[plan]);
 assert.equal(conflict.next.id,"reminder-link-review");
 assert.ok(conflict.groups.flatMap(g=>g.rows).find(x=>x.id==="reminder:r1").actionable);
});

test("recurring occurrence edits preserve historical scope while allowing schedule changes",()=>{
 const vs=[...vehicles,{id:"other",name:"Other vehicle",odometer:10000}];
 const initial=make({dueDate:"2026-01-01",repeatKind:"days",repeatEvery:7});
 const rows=R.completeOccurrence(initial,"r1",vs,"r2",later,"2026-01-01");
 const before=JSON.stringify(rows),draft2={...rows[1],dueDate:"2026-01-10"};
 assert.throws(()=>R.edit(rows,"r2",{...draft2,vehicleId:"other"},vs,after),/original scope and vehicle/);
 assert.throws(()=>R.edit(rows,"r2",{...draft2,scope:"garage",vehicleId:null},vs,after),/original scope and vehicle/);
 assert.equal(JSON.stringify(rows),before);
 const changed=R.edit(rows,"r2",draft2,vs,after);
 assert.equal(changed[1].dueDate,"2026-01-10");assert.deepEqual(changed[0],rows[0]);
 const completed=R.completeOccurrence(changed,"r2",vs,"r3","2026-01-10T13:00:00.000Z","2026-01-10");
 const restored=R.readVehicles(JSON.parse(JSON.stringify(R.writeVehicles(vs,completed))));
 assert.deepEqual(restored,completed);assert.equal(restored[2].previousOccurrenceId,"r2");
 assert.throws(()=>R.reopen(restored,"r1",vs,"2026-01-11T13:00:00.000Z"),/successor/);
 assert.throws(()=>R.validate([restored[1],restored[2]],vs),/history link/);
 assert.throws(()=>R.validate([...restored,{...restored[2],id:"r4"}],vs),/duplicate recurring successor/);
});

test("observation suggestions are derived from the individual record and remain optional prompts",()=>{
 const r={title:"Alternator squealing",note:"Noise on cold start with battery light"};
 const result=R.suggestions(r);
 assert.ok(result.some(x=>x.id==="sound-conditions"));
 assert.ok(result.some(x=>x.id==="electrical-evidence"));
 assert.ok(result.every(x=>x.optional===true&&x.source==="Recorded title and notes"));
 assert.equal(JSON.stringify(r),JSON.stringify({title:"Alternator squealing",note:"Noise on cold start with battery light"}));
});
test("suggestions stay general when an observation has no recognized symptom and never invent a diagnosis",()=>{
 const result=R.suggestions({title:"Something feels different",note:"Not sure when it happens"});
 assert.equal(result.length,1);
 assert.equal(result[0].id,"observation-detail");
 assert.match(result[0].prompt,/what happened, when and under what conditions/i);
 assert.ok(!/replace|failed component|diagnosed/i.test(result.map(x=>x.title+" "+x.reason+" "+x.prompt).join(" ")));
});
test("safety-sensitive observation suggestions include safe handling boundaries",()=>{
 const hot=R.suggestions({title:"Overheating",note:"Steam near coolant cap"});
 assert.match(hot.find(x=>x.id==="temperature-event").prompt,/never open a hot cooling system/i);
 const code=R.suggestions({title:"Check engine light P0420",note:"Code stored"});
 assert.match(code.find(x=>x.id==="warning-code").prompt,/Avoid clearing codes/i);
});
