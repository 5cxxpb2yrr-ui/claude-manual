/* Read-only demand forecast. Allocations are projections, never stock mutations. */
(function(root){
"use strict";
const active=p=>! /^(completed|cancelled|canceled|archived)$/i.test(p?.status||"");
const positive=v=>Math.max(0,Number(v)||0);
const norm=v=>String(v||"").toLowerCase().replace(/[^a-z0-9]/g,"");
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const day=(v,now)=>{if(!v)return null;const t=new Date(v).getTime();return Number.isFinite(t)?Math.max(0,Math.ceil((t-now)/86400000)):null;};
const terminal=r=>r.used||/^(used|installed|cancelled|canceled)(?:\b|$)/i.test(r.status||"");
function forecast({inventory=[],vehicles=[],projects=[],maintenancePlans=[],predictions=[],vendorOrders=[],horizon=20,now=Date.now()}={}){
 const stock=inventory.map(p=>({p,free:Math.max(0,positive(p.quantity)-positive(p.reservedQuantity)),reserved:Math.min(positive(p.quantity),positive(p.reservedQuantity)),legacy:0}));
 const liveProjects=projects.filter(active),livePlans=maintenancePlans.filter(active);
 const byVehicle=id=>vehicles.find(v=>same(v.id,id));
 const linked=p=>liveProjects.find(x=>same(x.id,p.projectId)||same(x.maintenancePlanId,p.id));
 const canonicalProject=p=>!!(linked(p)?.partRequirements||[]).length;
 // Old standalone maintenance reservations do not update reservedQuantity. Protect them before allocating.
 for(const plan of livePlans){
  if(canonicalProject(plan))continue;
  for(const r of plan.parts||[])if(r.reserved&&!terminal(r)){
   const s=stock.find(s=>same(s.p.id,r.inventoryId));if(s){const n=Math.min(s.free,positive(r.quantity));s.free-=n;s.legacy+=n;}
  }
 }
 const reqs=[],reviews=[];
 function add(r,meta){
  if(terminal(r))return;
  const quantity=Number(r.quantity);
  if(!Number.isFinite(quantity)||quantity<=0){reviews.push({...meta,key:meta.key,name:r.description||r.partNumber||"Requirement",reason:"Confirm required quantity and unit"});return;}
  reqs.push({...meta,r,name:r.description||r.partNumber||"Unnamed requirement",quantity});
 }
 for(const p of liveProjects)for(const [i,r] of (p.partRequirements||[]).entries())add(r,{key:"project:"+p.id+":"+(r.id??i),kind:"project",source:p.title||"Project",projectId:p.id,vehicleId:p.vehicleId,days:0,orders:p.purchaseOrders||[]});
 for(const plan of livePlans){
  if(canonicalProject(plan))continue; // project is the canonical source for linked work
  const pred=predictions.find(x=>same(x.vehicleId,plan.vehicleId)&&same(x.id,plan.scheduleId));
  const days=plan.status==="In Progress"?0:Math.min(day(plan.targetDate,now)??Infinity,pred?.status==="Red"?0:pred?.remainingDays??Infinity);
  if(days>horizon)continue;
  for(const [i,r] of (plan.parts||[]).entries())add(r,{key:"maintenance:"+plan.id+":"+(r.id??i),kind:"maintenance",source:plan.title||"Maintenance",vehicleId:plan.vehicleId,days:Math.max(0,days),planId:plan.id,orders:[]});
 }
 // Explicit plans take precedence over generic scheduled demand. Only known quantities are forecast.
 for(const pred of predictions){
  const days=pred.status==="Red"?0:Number(pred.remainingDays);
  if(pred.remainingDays==null&&pred.status!=="Red"||!Number.isFinite(days)||days>horizon)continue;
  const v=byVehicle(pred.vehicleId);if(!v)continue;
  const plan=livePlans.find(p=>same(p.vehicleId,pred.vehicleId)&&same(p.scheduleId,pred.id));
  if(plan&&((linked(plan)?.partRequirements||[]).length||(plan.parts||[]).length))continue;
  const meta={key:"schedule:"+v.id+":"+pred.id,kind:"schedule",source:pred.serviceName||"Scheduled maintenance",vehicleId:v.id,days:Math.max(0,days),orders:[],estimated:true};
  switch(pred.id){
   case "oil":case "subaru_oil":
    add({description:"Engine oil filter",partNumber:v.oilFilter||"",quantity:1},meta);
    reviews.push({...meta,key:meta.key+":oil",name:"Engine oil",reason:"Confirm oil specification, container units and required quantity"});break;
   case "air_filter":case "subaru_air_filter":
    add({description:"Engine air filter",quantity:1},meta);break;
   case "cabin_filter":case "subaru_cabin_filter":
    add({description:"Cabin air filter",quantity:1},meta);break;
   case "spark_plugs":case "subaru_spark_plugs":case "trans_fluid":case "subaru_brake_fluid":case "subaru_fuel_filter":
    reviews.push({...meta,name:pred.serviceName,reason:"Confirm service parts, fitment and quantities"});break;
   default:break; // inspections alone do not imply purchases
  }
 }
 const compatible=(p,v)=>!!v&&(p.vehicleCompatibility==="Universal"||p.vehicleCompatibility===v.name||same(p.vehicleId,v.id));
 function matches(s,d){
  const r=d.r,p=s.p,v=byVehicle(d.vehicleId);
  if(r.unit&&norm(r.unit)!==norm(p.unit||"each"))return false;
  if(r.inventoryId!=null&&String(r.inventoryId)!=="")return same(p.id,r.inventoryId);
  if(!compatible(p,v))return false;
  const pn=norm(r.partNumber);if(pn)return pn===norm(p.partNumber);
  return !!norm(r.description)&&norm(r.description)===norm(p.description);
 }
 // Allocate explicitly reserved stock before free stock. Prevent double counting across work.
 reqs.sort((a,b)=>Number(!!b.r.reserved)-Number(!!a.r.reserved)||a.days-b.days||Number(b.r.inventoryId!=null)-Number(a.r.inventoryId!=null)||a.key.localeCompare(b.key));
 const rows=[];
 for(const d of reqs){
  const r=d.r,qty=d.quantity,linkedLines=vendorOrders.filter(o=>/^(Ordered|Partially received|Received)$/i.test(o.status||"")).flatMap(o=>(o.lines||[]).filter(l=>l.demandKey===d.key).map(l=>({line:l,order:o}))),candidates=stock.filter(s=>matches(s,d)||linkedLines.some(({line})=>line.receivedQuantity>0&&same(s.p.id,line.inventoryId)&&compatible(s.p,byVehicle(d.vehicleId))&&(!r.unit||norm(r.unit)===norm(s.p.unit||"each")))),allocations=[];
  let reserved=0,onHand=0,incoming=0,received=0,remaining=qty;
  if(r.reserved&&r.inventoryId!=null){
   const s=candidates[0],pool=d.kind==="maintenance"?"legacy":"reserved";
   if(s){reserved=Math.min(remaining,s[pool]);s[pool]-=reserved;remaining-=reserved;if(reserved)allocations.push({itemId:s.p.id,quantity:reserved,kind:"reserved"});}
  }
  // Orders are scoped to the original requirement, not reused for unrelated jobs.
  for(const o of d.orders||[]){
   if(!/^(ordered|backordered|on order|received)$/i.test(o.status||""))continue;
   for(const line of o.lines||[])if(same(line.requirementId,r.id)){
    const n=Math.min(remaining,positive(line.quantity));
    if(/^received$/i.test(o.status)){
     if(!r.inventoryAddedAt&&!r.inventoryId){received+=n;remaining-=n;}
    }else{incoming+=n;remaining-=n;}
   }
  }
  for(const {line,order} of linkedLines){if(order.status==="Received")continue;const n=Math.min(remaining,Math.max(0,positive(line.quantity)-positive(line.receivedQuantity)));incoming+=n;remaining-=n;}
  for(const s of candidates){
   const n=Math.min(remaining,s.free);if(n){s.free-=n;onHand+=n;remaining-=n;allocations.push({itemId:s.p.id,quantity:n,kind:"available"});}
   if(remaining<=0)break;
  }
  const {r:ignored,orders:ignoredOrders,...meta}=d;
  rows.push({...meta,partNumber:r.partNumber||"",unit:r.unit||"recorded unit",requirementId:r.id??null,inventoryId:r.inventoryId??null,relationship:r.relationship||null,reserved,onHand,incoming,received,shortage:Math.max(0,remaining),allocations,candidateIds:candidates.map(s=>String(s.p.id)),needsReview:!!d.estimated||r.relationship==="candidate"||!candidates.length,reason:remaining>0?"Uncovered requirement":incoming||received?"Awaiting delivery or stock entry":"Stock match — confirm fitment"});
 }
 return {rows,reviews,shortages:rows.filter(r=>r.shortage>0),covered:rows.filter(r=>r.shortage===0),horizon};
}
function shoppingList(result={rows:[],reviews:[]},vehicles=[]){
 const groups=new Map();
 for(const row of result.rows||[]){
  const qty=positive(row.shortage);if(!qty)continue;
  const pn=String(row.partNumber||"").trim(),unit=String(row.unit||"recorded unit").trim();
  // Only consolidate identified parts within the same vehicle and unit.
  // Unknown part numbers and unknown vehicles stay separate unless linked to the same stock ID.
  const identity=row.vehicleId!=null&&pn?["number",String(row.vehicleId),norm(pn),unit.toLowerCase()]:row.vehicleId!=null&&row.inventoryId!=null?["stock",String(row.vehicleId),String(row.inventoryId),unit.toLowerCase()]:["requirement",row.key];
  const key=JSON.stringify(identity);
  let group=groups.get(key);
  if(!group){
   group={key,name:row.name,partNumber:pn,unit,vehicleId:row.vehicleId,vehicleName:vehicles.find(v=>same(v.id,row.vehicleId))?.name||"Vehicle not recorded",quantity:0,required:0,stock:0,incoming:0,received:0,days:Infinity,needsReview:false,sources:[]};
   groups.set(key,group);
  }
  group.quantity+=qty;group.required+=positive(row.quantity);group.stock+=positive(row.onHand)+positive(row.reserved);group.incoming+=positive(row.incoming);group.received+=positive(row.received);group.days=Math.min(group.days,Number.isFinite(row.days)?row.days:Infinity);
  group.needsReview=group.needsReview||!!row.needsReview||!pn||unit==="recorded unit";
  group.sources.push({key:row.key,name:row.name,source:row.source,kind:row.kind,projectId:row.projectId??null,planId:row.planId??null,requirementId:row.requirementId??null,quantity:qty,days:row.days});
 }
 const items=[...groups.values()].sort((a,b)=>a.days-b.days||a.vehicleName.localeCompare(b.vehicleName)||a.name.localeCompare(b.name));
 return {items,reviews:(result.reviews||[]).slice(),horizon:result.horizon??20};
}
// Read-only shopping projection. Stock targets are balances, not additive jobs.
// Preserve repair allocations; ambiguous overlapping stock demand is review-only.
function unifiedShoppingList(result,vehicles=[],context={}){
 const out=shoppingList(result,vehicles),inventory=context.inventory||[],reports=(context.reports||[]).filter(r=>r.status==="open"),projections=context.consumables||[],storage=context.storage||{},orders=context.orders||[];
 const rows=storage.groups?.flatMap(g=>g.items||[])||[],targets=new Map(),reportById=new Map(reports.map(r=>[String(r.id),r]));
 const review=(key,name,source,reason,extra={})=>out.reviews.push({key,name,source,reason,...extra});
 const matchingStock=r=>{const p=inventory.find(p=>same(p.id,r.inventoryId)),v=vehicles.find(v=>same(v.id,r.vehicleId));return p&&r.unit&&norm(p.unit||"each")===norm(r.unit)&&(p.vehicleCompatibility==="Universal"||r.scope==="vehicle"&&v&&p.vehicleCompatibility===v.name)?p:null;};
 const addTarget=(p,quantity,source,reportId=null)=>{
  const id=String(p.id);if(!targets.has(id))targets.set(id,{p,target:0,sources:[],reportIds:[]});
  const t=targets.get(id);t.target=Math.max(t.target,quantity);t.sources.push(source);if(reportId)t.reportIds.push(String(reportId));
 };
 for(const r of storage.reorder||[]){
  const p=inventory.find(p=>same(p.id,r.id));
  if(p&&Number.isFinite(Number(r.target))&&Number(r.target)>0)addTarget(p,Number(r.target),"Stock reorder target");
 }
 for(const r of reports){
  const c=projections.find(c=>same(c.id,r.id)),p=matchingStock(r),source=r.scope==="garage"?"Garage supply":(vehicles.find(v=>same(v.id,r.vehicleId))?.name||"Vehicle")+" consumable";
  if(r.scope==="garage"&&p&&typeof r.targetQuantity==="number"&&Number.isFinite(r.targetQuantity)&&r.targetQuantity>0){addTarget(p,r.targetQuantity,source,r.id);continue;}
  if(c&&["waiting","refill","confirm-stock"].includes(c.state))continue;
  review("consumable:"+r.id,r.name,source,p?"Confirm required amount before buying.":"Verify stock, product and quantity before buying.",{consumableId:r.id});
 }
 for(const [id,t] of targets){
  const p=t.p,row=rows.find(r=>same(r.id,id)),unit=p.unit||"each",name=p.description||"Stock item",source=t.sources.join(" + ");
  if(!row||!Number.isFinite(row.available)||row.available<0||!String(p.vehicleCompatibility||"").trim()||p.vehicleCompatibility==="Not verified"){
   review("stock:"+id,name,source,"Verify stock balance, unit and compatibility before buying.",{stockId:id});continue;
  }
  const conflicts=(result.rows||[]).some(r=>same(r.inventoryId,id)||(r.allocations||[]).some(a=>same(a.itemId,id))||((norm(p.partNumber)&&norm(r.partNumber)===norm(p.partNumber))||norm(r.name)===norm(name)));
  const vehicleUse=reports.some(r=>r.scope==="vehicle"&&(same(r.inventoryId,id)||!r.inventoryId&&norm(r.name)===norm(name)));
  const unresolvedOther=reports.some(r=>r.scope==="garage"&&(!same(r.inventoryId,id)&&norm(r.name)===norm(name)||same(r.inventoryId,id)&&!t.reportIds.includes(String(r.id))));
  if(conflicts||vehicleUse||unresolvedOther){
   if(row.available<t.target)review("stock:"+id,name,source,"Overlaps repair or other consumable demand. Review combined quantities before adding another purchase.",{stockId:id,consumableId:t.reportIds[0]});continue;
  }
  const incoming=orders.filter(o=>["Ordered","Partially received"].includes(o.status)).flatMap(o=>o.lines||[]).filter(l=>{
   if(!same(l.inventoryId,id)||l.demandKey||norm(l.unit)!==norm(unit)||l.vehicleCompatibility!==p.vehicleCompatibility||norm(p.partNumber)&&norm(l.partNumber)!==norm(p.partNumber))return false;
   if(!l.consumableReportId)return true;
   const r=reportById.get(String(l.consumableReportId));return !!r&&r.scope==="garage"&&same(r.inventoryId,id)&&t.reportIds.includes(String(r.id));
  }).reduce((sum,l)=>{const q=Number(l.quantity),received=Number(l.receivedQuantity||0);return Number.isFinite(q)&&Number.isFinite(received)&&q>=received&&received>=0?sum+q-received:sum;},0);
  const shortage=Math.max(0,t.target-row.available-incoming);
  if(!shortage)continue;
  out.items.push({key:"stock-target:"+id,name,partNumber:p.partNumber||"",unit,vehicleId:null,vehicleName:p.vehicleCompatibility==="Universal"?"Shared stock":p.vehicleCompatibility,stockId:id,vehicleCompatibility:p.vehicleCompatibility,quantity:shortage,required:t.target,stock:row.available,incoming,received:0,days:0,needsReview:!p.partNumber,sources:[{key:"stock-target:"+id,name,source,kind:"stock-target",quantity:shortage,days:0}],reportIds:t.reportIds});
 }
 // Forecasts are review prompts only, never additional order quantities.
 for(const c of context.consumption?.items||[]){
  if(!c.review||c.status!=="estimated"||targets.has(String(c.id)))continue;
  const p=inventory.find(p=>same(p.id,c.id));if(!p)continue;
  if(reports.some(r=>same(r.inventoryId,c.id)||norm(r.name)===norm(p.description)))continue;
  if((result.rows||[]).some(r=>same(r.inventoryId,c.id)||(r.allocations||[]).some(a=>same(a.itemId,c.id))||norm(r.name)===norm(p.description)||norm(p.partNumber)&&norm(r.partNumber)===norm(p.partNumber)))continue;
  if(orders.some(o=>["Ordered","Partially received"].includes(o.status)&&(o.lines||[]).some(l=>same(l.inventoryId,c.id)&&Number(l.quantity)>Number(l.receivedQuantity||0))))continue;
  review("usage-forecast:"+c.id,c.name,"Observed stock usage","Estimated "+Math.floor(c.daysRemaining)+" days available; review reorder settings and upcoming work.",{stockId:String(c.id)});
 }
 return out;
}
function shoppingText(list){
 const lines=["MotorNote — shopping list ("+list.horizon+" days + active projects)"];
 for(const item of list.items||[]){
  lines.push("- "+item.quantity+" "+item.unit+" — "+item.name+(item.partNumber?" ["+item.partNumber+"]":"")+" — "+item.vehicleName+(item.needsReview?" (verify fitment/quantity)":""));
  for(const src of item.sources)lines.push("  "+src.source+": "+src.quantity);
 }
 if(!list.items?.length)lines.push("No uncovered quantified requirements.");
 if(list.reviews?.length){lines.push("","Confirm before buying:");for(const r of list.reviews)lines.push("- "+r.name+" — "+r.source+": "+r.reason);}
 return lines.join("\n");
}

// Advisory only. No purchase, stock or reservation mutations.
function inventoryIntelligence({inventory=[],forecast={},storage={},consumption={},reports=[],orders=[],projects=[],maintenancePlans=[],integrity=null}={}){
 const rows=forecast.rows||[],review=forecast.reviews||[],contention=[],unassigned=[],replenishment=[];
 const valid=integrity&&!integrity.ledgerIssues?.length&&!integrity.issues?.length&&Array.isArray(forecast.rows)&&!storage.issues?.length;
 const assigned=new Set([...projects.filter(active).flatMap(p=>p.partRequirements||[]),...maintenancePlans.filter(active).flatMap(p=>p.parts||[])].filter(r=>!terminal(r)&&r.inventoryId!=null).map(r=>String(r.inventoryId)));
 const used=new Set((consumption.items||[]).map(p=>String(p.id))),reported=new Set(reports.filter(r=>r.status==="open"&&r.inventoryId!=null).map(r=>String(r.inventoryId)));
 const available=new Map((storage.groups||[]).flatMap(g=>g.items||[]).map(p=>[String(p.id),p.available]));
 for(const p of inventory){
  const id=String(p.id),free=available.get(id),cost=p.unitCost==null||p.unitCost===""?NaN:Number(p.unitCost);
  if(p.componentConversion||!Number.isFinite(free)||free<0)continue;
  const demand=rows.filter(r=>same(r.inventoryId,id)||(r.candidateIds||[]).includes(id)||(r.allocations||[]).some(a=>same(a.itemId,id)));
  const projects=demand.filter(r=>r.kind==="project"&&r.projectId!=null),jobs=new Set(projects.map(r=>String(r.projectId)));
  if(jobs.size>1&&projects.some(r=>Number(r.shortage)>0))contention.push({id,name:p.displayDescription||p.description,available:free,unit:p.unit||"each",projects:projects.map(r=>({key:r.key,id:r.projectId,name:r.source,shortage:r.shortage})),note:"Shared candidate stock; verify allocation and alternative parts."});
  const openOrder=orders.some(o=>/^(ordered|partially received)$/i.test(o.status||"")&&(o.lines||[]).some(l=>same(l.inventoryId,id)&&Number(l.quantity)>Number(l.receivedQuantity||0)));
  if(valid&&free>0&&Number.isFinite(cost)&&cost>=0&&!demand.length&&!review.length&&!assigned.has(id)&&!used.has(id)&&!reported.has(id)&&!openOrder&&p.reorderMinimum==null&&p.reorderTarget==null)unassigned.push({id,name:p.displayDescription||p.description,quantity:free,unit:p.unit||"each",value:free*cost});
 }
 for(const p of consumption.items||[])if(p.review&&p.status==="estimated"&&Number.isFinite(p.daysRemaining)&&!(storage.reorder||[]).some(r=>same(r.id,p.id))&&!reported.has(String(p.id)))replenishment.push(p);
 return {contention,unassigned:unassigned.sort((a,b)=>b.value-a.value||a.id.localeCompare(b.id)),unassignedValue:unassigned.reduce((n,p)=>n+p.value,0),valueAvailable:!!valid&&!review.length,replenishment};
}
function purchaseOverlap(draft,inventory=[],orders=[],storage={}){
 const selected=(draft?.lines||[]).filter(l=>!draft.receiptSelection||l.receiptIncluded===true),available=new Map((storage.groups||[]).flatMap(g=>g.items||[]).map(p=>[String(p.id),p.available]));
 const result=[];
 for(const [i,l] of selected.entries()){
  if(l.demandKey||l.replenishmentStockId||l.consumableReportId||!Number.isFinite(Number(l.quantity))||Number(l.quantity)<=0)continue;
  const pn=norm(l.partNumber),fit=l.vehicleCompatibility,unit=norm(l.unit||"each");
  if(!fit||fit==="Not verified")continue;
  const match=p=>!p.componentConversion&&p.vehicleCompatibility===fit&&norm(p.unit||"each")===unit&&(l.inventoryId?same(l.inventoryId,p.id)&&(!pn||pn===norm(p.partNumber)):!!pn&&pn===norm(p.partNumber));
  const stock=inventory.filter(match),ids=new Set(stock.map(p=>String(p.id)));
  const onHand=stock.reduce((n,p)=>n+Math.max(0,Number(available.get(String(p.id)))||0),0);
  const incoming=orders.filter(o=>/^(ordered|partially received)$/i.test(o.status||"")).flatMap(o=>o.lines||[]).filter(p=>p.vehicleCompatibility===fit&&norm(p.unit||"each")===unit&&(ids.has(String(p.inventoryId))&&(!pn||pn===norm(p.partNumber))||!!pn&&pn===norm(p.partNumber))).reduce((n,p)=>n+Math.max(0,Number(p.quantity||0)-Number(p.receivedQuantity||0)),0);
  if(onHand>0||incoming>0)result.push({line:i+1,name:l.description||l.partNumber,onHand,incoming,unit:l.unit||"each"});
 }
 return result;
}
const api={inventoryIntelligence,purchaseOverlap,forecast,shoppingList,unifiedShoppingList,shoppingText};root.MotorNoteDemandEngine=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
