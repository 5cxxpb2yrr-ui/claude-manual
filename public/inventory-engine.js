/* Inventory Engine V1: append-only balance journal, compatible with existing stock records. */
(function(root){
"use strict";
const finite=v=>Number.isFinite(Number(v))?Number(v):0;
const balance=p=>({onHand:finite(p?.quantity),reserved:finite(p?.reservedQuantity)});
const same=(a,b)=>a.onHand===b.onHand&&a.reserved===b.reserved;
const zero=()=>({onHand:0,reserved:0});
function project(ledger){
 const latest=new Map(),ids=new Set();
 for(const entry of ledger||[]){
  if(!entry||!entry.id||ids.has(entry.id)||entry.itemId==null||!entry.before||!entry.after||![entry.before.onHand,entry.before.reserved,entry.after.onHand,entry.after.reserved].every(Number.isFinite))throw Error("Invalid inventory ledger entry.");
  ids.add(entry.id);
  const key=String(entry.itemId),prior=latest.get(key);
  if(!same(prior?.after||zero(),entry.before))throw Error("Inventory ledger balance chain is inconsistent for "+key);
  latest.set(key,entry);
 }
 return latest;
}
function reconcile(ledger,inventory,options={}){
 const old=Array.isArray(ledger)?ledger:[],latest=project(old),next=old.slice(),seen=new Set(),timestamp=options.timestamp||new Date().toISOString();
 const append=(key,part,prior,after,present)=>{
  const before=prior?.after||zero(),delta={onHand:after.onHand-before.onHand,reserved:after.reserved-before.reserved};
  const oldAlloc=prior?.stockAllocations||[],newAlloc=part?.stockAllocations||[];
  if(oldAlloc.length||newAlloc.length){
   if(!present)throw Error("Return distributed stock to its primary location before deleting or merging.");
   allocationPools(part,options.context||{});
   if(JSON.stringify(oldAlloc)!==JSON.stringify(newAlloc)&&!(String(options.reference?.itemId)===key&&["consumable-allocation","consumable-use"].includes(options.reference?.action)))throw Error("Distributed stock must be changed through its allocation or usage workflow.");
  }
  const count=options.reference?.action==="physical-count"&&String(options.reference.itemId)===key&&present;
  const merge=options.reference?.action==="stock-merge"&&(String(options.reference.itemId)===key||String(options.reference.sourceId)===key);
  const split=options.reference?.action==="component-split"&&(String(options.reference.itemId)===key||(options.reference.childIds||[]).some(id=>String(id)===key));
  const storage=present&&["storage-transfer","reorder-settings","consumable-assignment","measured-fluid-use","consumable-allocation"].includes(options.reference?.action)&&String(options.reference.itemId)===key;
  if(prior&&same(before,after)&&prior.present===present&&!count&&!merge&&!storage&&!split)return;
  let type;
  if(!prior)type=old.length?"stock-added":"opening-balance";
  else if(!present)type="stock-removed";
  else if(delta.onHand<0&&delta.reserved<0)type="consumption";
  else if(!delta.onHand&&delta.reserved>0)type="reservation";
  else if(!delta.onHand&&delta.reserved<0)type="release";
  else type="stock-adjustment";
  if(count)type="physical-count";
  if(merge)type=present?"merge-in":"merge-out";
  if(split)type=String(options.reference.itemId)===key?"component-split-out":"component-split-in";
  if(storage)type=options.reference.action;
  next.push({id:"inventory-movement-"+(next.length+1),itemId:key,name:String(part?.description||prior?.name||"Inventory item"),partNumber:String(part?.partNumber||prior?.partNumber||""),timestamp,type,reason:!prior&&!old.length&&!count&&!merge&&!storage?"Existing stock at ledger initialization":String(options.reason||"Saved inventory change"),reference:options.reference||null,...(oldAlloc.length||newAlloc.length?{stockAllocations:copy(newAlloc)}:{}),before:{...before},after:{...after},delta,present});
 };
 for(const part of inventory||[]){
  if(part?.id==null)throw Error("Inventory item has no ID.");
  const key=String(part.id);if(seen.has(key))throw Error("Duplicate inventory item ID: "+key);seen.add(key);
  append(key,part,latest.get(key),balance(part),true);
 }
 for(const [key,prior] of latest)if(!seen.has(key)&&prior.present!==false)append(key,null,prior,zero(),false);
 return next;
}
function audit(ledger,inventory){
 try{
  const latest=project(ledger),stock=new Map((inventory||[]).map(p=>[String(p.id),p]));
  const issues=[];
  if(stock.size!==(inventory||[]).length)issues.push("Duplicate inventory IDs.");
  for(const [id,p] of stock){const e=latest.get(id);if(!e||e.present===false||!same(e.after,balance(p)))issues.push("Balance mismatch: "+id);if(JSON.stringify(e?.stockAllocations||[])!==JSON.stringify(p.stockAllocations||[]))issues.push("Allocation mismatch: "+id);if(p.stockAllocations?.length)allocationPools(p); }
  for(const [id,e] of latest)if(e.present!==false&&!stock.has(id))issues.push("Missing inventory item: "+id);
  return issues;
 }catch(e){return [e.message];}
}

const key=v=>String(v??"").trim().toLowerCase();
const identity=v=>key(v).replace(/[^a-z0-9]/g,"");
const idIs=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const copy=v=>JSON.parse(JSON.stringify(v));
const active=p=>! /^(completed|cancelled|canceled|archived)$/i.test(p?.status||"");
const validNumber=v=>v!==null&&v!==undefined&&String(v).trim()!==""&&Number.isFinite(Number(v))&&Number(v)>=0;
function reservationFloor(item,{projects=[],maintenancePlans=[]}={}){
 const canonical=Number(item.reservedQuantity||0);
 if(!validNumber(item.reservedQuantity??0))throw Error("Invalid reserved quantity.");
 let legacy=0;
 for(const plan of maintenancePlans.filter(active)){
  if(projects.some(p=>active(p)&&(idIs(p.id,plan.projectId)||idIs(p.maintenancePlanId,plan.id))&&(p.partRequirements||[]).length))continue;
  for(const req of plan.parts||[])if(idIs(req.inventoryId,item.id)&&req.reserved&&!req.used&&!/^(used|installed|cancelled|canceled)$/i.test(req.status||"")){
   if(!validNumber(req.quantity))throw Error("Invalid maintenance reservation.");
   legacy+=Number(req.quantity);
  }
 }
 return canonical+legacy;
}
function references(id,context={}){
 const links=[];
 function visit(value,path){
  if(!value||typeof value!=="object")return;
  if(Array.isArray(value)){value.forEach((x,i)=>visit(x,path+"["+i+"]"));return;}
  for(const [k,v] of Object.entries(value)){
   if((k==="inventoryId"||k==="itemId"||k==="stockId"||k==="partInventoryId")&&idIs(v,id))links.push(path+"."+k);
   else if((k==="inventoryIds"||k==="itemIds"||k==="stockIds")&&Array.isArray(v)&&v.some(x=>idIs(x,id)))links.push(path+"."+k);
   else if(v&&typeof v==="object")visit(v,path+"."+k);
  }
 }
 for(const name of ["projects","maintenancePlans","archivedMaintenance","vendorOrders","logs","vehicles"])visit(context[name]||[],name);
 return links;
}
function inspectInventory(inventory=[],ledger=[],context={}){
 const issues=[],groups=new Map(),counts=new Map();
 for(const item of inventory){
  const id=String(item.id),pn=identity(item.partNumber);
  counts.set(id,(counts.get(id)||0)+1);
  try{
   const floor=reservationFloor(item,context);
   if(!validNumber(item.quantity)||!validNumber(item.unitCost??0)||floor>Number(item.quantity))issues.push({id,message:(item.description||id)+": invalid balance, cost or insufficient reserved stock"});
  }catch(err){issues.push({id,message:(item.description||id)+": "+err.message});}
  if(pn){const group=JSON.stringify([pn,key(item.unit||"each"),key(item.vehicleCompatibility||"Not verified")]);if(!groups.has(group))groups.set(group,[]);groups.get(group).push(item);}
 }
 for(const [id,n] of counts)if(n>1)issues.push({id,message:"Duplicate stock ID: "+id});
 const duplicates=[...groups.values()].filter(items=>items.length>1).map(items=>({key:String(items[0].id),items}));
 const ledgerIssues=ledger.length?audit(ledger,inventory):[];
 return {issues,duplicates,ledgerIssues,initialized:ledger.length>0,items:inventory.length};
}
// Component conversion is a stock transformation, never a receipt or expense.
// Stock presentation only: group live components beneath their converted parent.

// Archive is a derived presentation state, not a physical location or stock mutation.
// Only proven project consumption with zero remaining balance qualifies.
function canArchivePart(part,projects=[],orders=[]){
 if(!part||part.componentConversion||part.quantity==null||Number(part.quantity)!==0||Number(part.reservedQuantity||0)!==0)return false;
 const sameId=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
 if(Number(part.reorderMinimum||0)>0||Number(part.reorderTarget||0)>0)return false;
 if(orders.some(o=>["Ordered","Partially received"].includes(o.status)&&(o.lines||[]).some(l=>sameId(l.inventoryId,part.id)&&Number(l.quantity)>Number(l.receivedQuantity||0))))return false;
 if(projects.some(p=>! /^(completed|cancelled|canceled|archived)$/i.test(p.status||"")&&(p.partRequirements||[]).some(r=>sameId(r.inventoryId,part.id)&&r.status!=="Used")))return false;
 return true;
}
function projectUsedArchive(part,projects=[],ledger=[],orders=[]){
 if(!canArchivePart(part,projects,orders))return [];
 const sameId=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
 const movement=ledger.filter(e=>sameId(e.itemId,part.id)&&e.present!==false&&e.reference?.action==="consume"&&sameId(e.reference.itemId,part.id)&&Number(e.delta?.onHand)<0&&Number(e.after?.onHand)===0).at(-1);
 const evidence=projects.filter(p=>(p.partRequirements||[]).some(r=>sameId(r.inventoryId,part.id)&&(Number(r.consumedQuantity||0)>0||(r.consumptionHistory||[]).some(h=>sameId(h.itemId,part.id)&&Number(h.quantity)>0)))||sameId(p.id,movement?.reference?.projectId));
 return evidence.map(p=>({id:p.id,title:p.title||"Repair project"}));
}

function groupComponentStock(inventory=[],query="",sortByValue=false,available=p=>Math.max(0,Number(p.quantity||0)-Number(p.reservedQuantity||0))){
 const q=key(query),matches=p=>!q||[p.displayDescription,p.subdescription,p.description,p.partNumber,p.vendor,p.vehicleCompatibility,p.componentSource?.parentDescription,p.productSpec?.asin,p.productSpec?.brand,p.productSpec?.manufacturer,p.productSpec?.manufacturerPartNumber,p.productSpec?.modelNumber,p.productSpec?.oemPartNumber,p.productSpec?.position,p.barcode,...(Array.isArray(p.barcodes)?p.barcodes:[]),p.storageLocation,...(Array.isArray(p.stockAllocations)?p.stockAllocations.map(a=>a.location):[]),p.brand,p.barcodeProductSpec?.brand,p.barcodeProductSpec?.barcode,...(p.publicProductSpecs||[]).flatMap(s=>[s.brand,s.manufacturer,s.partNumber,s.barcode])].some(v=>key(v).includes(q));
 const parents=new Map(inventory.filter(p=>p.componentConversion).map(p=>[String(p.id),p]));
 const children=new Map();
 for(const p of inventory){const id=p.componentSource?.parentId;if(id!=null&&parents.has(String(id))&&!p.componentConversion){const k=String(id);if(!children.has(k))children.set(k,[]);children.get(k).push(p);}}
 const value=p=>Number(p.quantity||0)*Number(p.unitCost||0),rows=[];
 for(const p of inventory){
  if(p.componentConversion){const parts=children.get(String(p.id))||[];if(!matches(p)&&!parts.some(matches))continue;
   rows.push({item:p,isSet:true,children:parts,available:parts.reduce((n,c)=>n+available(c),0),onHand:parts.reduce((n,c)=>n+Number(c.quantity||0),0),value:parts.reduce((n,c)=>n+value(c),0)});
  }else if(!(p.componentSource?.parentId!=null&&parents.has(String(p.componentSource.parentId)))&&matches(p)){
   rows.push({item:p,isSet:false,children:[],available:available(p),onHand:Number(p.quantity||0),value:value(p)});
  }
 }
 return sortByValue?rows.sort((a,b)=>b.value-a.value):rows;
}
function componentSplitDraft(parent){
 const name=String(parent.description||""),oxygen=/\b(?:oxygen|o2)\s+sensors?\b/i.test(name)&&/\bupstream\b/i.test(name)&&/\bdownstream\b/i.test(name);
 const row=description=>({description,partNumber:"",perSet:1,allocation:""});
 const partNumberHints=[...new Set(name.match(/\b[A-Z0-9]{3,8}-[A-Z0-9]{3,10}\b/gi)||[])].filter(x=>/\d/.test(x)).slice(0,20);
 return {id:parent.id,expectedQuantity:Number(parent.quantity),expectedUnitCost:Number(parent.unitCost),name:parent.displayDescription||name,partNumberHints,rows:oxygen?[row("Upstream air/fuel ratio sensor"),row("Downstream oxygen sensor")]:[row(""),row("")],reason:"",verified:false};
}
function equalComponentAllocation(totalCents,rows){
 if(!Number.isSafeInteger(totalCents)||totalCents<0||!rows.length||rows.some(r=>!Number.isSafeInteger(Number(r.perSet))||Number(r.perSet)<1))throw Error("Enter valid component counts first.");
 const count=rows.reduce((n,r)=>n+Number(r.perSet),0);
 if(!Number.isSafeInteger(count)||count>10000)throw Error("Component count exceeds limit.");
 const allocations=rows.map(r=>Math.floor(totalCents*Number(r.perSet)/count));
 let remaining=totalCents-allocations.reduce((n,v)=>n+v,0);
 const ranked=rows.map((r,i)=>({i,remainder:totalCents*Number(r.perSet)%count})).sort((a,b)=>b.remainder-a.remainder||a.i-b.i);
 for(const r of ranked){if(remaining<=0)break;allocations[r.i]++;remaining--;}
 return allocations;
}
function splitComponents(inventory,ledger,request,context={}){
 const matches=inventory.filter(p=>idIs(p.id,request.id)),parent=matches[0];
 if(matches.length!==1||!parent||parent.componentConversion)throw Error("Set is missing, ambiguous or already split.");
 if(parent.componentSource)throw Error("Nested component conversion is not supported.");
 if(!Number.isSafeInteger(Number(parent.quantity))||Number(parent.quantity)<1||Number(parent.quantity)!==Number(request.expectedQuantity)||!validNumber(parent.unitCost)||Number(parent.unitCost)!==Number(request.expectedUnitCost))throw Error("Set quantity or cost changed; reopen the conversion.");
 if(reservationFloor(parent,context)>0)throw Error("Release set reservations before splitting.");
 // Preserve completed receipt links, but do not reinterpret outstanding demand or active repair links.
 const liveContext={...context,projects:(context.projects||[]).filter(active),maintenancePlans:(context.maintenancePlans||[]).filter(active),archivedMaintenance:[],logs:[],vehicles:context.vehicles||[],vendorOrders:(context.vendorOrders||[]).filter(o=>!["Received","Cancelled","Canceled"].includes(o.status))};
 if(references(parent.id,liveContext).length)throw Error("Set is linked to active work, incoming orders or vehicle records. Resolve those links before splitting.");
 if(!request.verified)throw Error("Confirm physical contents and compatibility.");
 const reason=String(request.reason||"").trim();if(!reason||reason.length>300)throw Error("Enter a conversion reason.");
 const fit=String(parent.vehicleCompatibility||"").trim();if(!fit||fit==="Not verified")throw Error("Verify the set vehicle compatibility before splitting.");
 const n=Number(parent.quantity),totalCents=Math.round(n*Number(parent.unitCost)*100);
 if(!Number.isSafeInteger(totalCents)||totalCents<0||totalCents>1000000000)throw Error("Set value exceeds supported range.");
 const rows=request.rows;if(!Array.isArray(rows)||!rows.length||rows.length>50)throw Error("Enter 1–50 component types.");
 const usedIds=new Set([...inventory.map(p=>String(p.id)),...ledger.map(e=>String(e.itemId))]),labels=new Set(),numbers=new Set(),children=[];
 let allocated=0,perSetCount=0;
 for(const [i,r] of rows.entries()){
  const description=String(r.description||"").trim(),partNumber=String(r.partNumber||"").trim(),perSet=Number(r.perSet),amount=Number(r.allocation);
  if(!description||description.length>160||partNumber.length>120||!Number.isSafeInteger(perSet)||perSet<1||perSet>10000||!validNumber(r.allocation)||!Number.isSafeInteger(Math.round(amount*100))||Math.abs(amount*100-Math.round(amount*100))>1e-6)throw Error("Confirm component "+(i+1)+" name, whole units per set and allocated amount in cents.");
  if(labels.has(key(description))||(partNumber&&numbers.has(identity(partNumber))))throw Error("Combine duplicate component types in one row.");
  labels.add(key(description));if(partNumber)numbers.add(identity(partNumber));
  const quantity=n*perSet,cents=Math.round(amount*100),id="component-"+String(parent.id)+"-"+(i+1);
  if(!Number.isSafeInteger(quantity)||quantity>1000000||usedIds.has(id))throw Error("Component stock identity or quantity is invalid.");
  if(inventory.some(p=>!idIs(p.id,parent.id)&&!p.componentConversion&&key(p.vehicleCompatibility)===key(fit)&&(partNumber?identity(p.partNumber)===identity(partNumber):key(p.description)===key(description))))throw Error("Possible existing component stock: "+description+". Review before splitting.");
  usedIds.add(id);allocated+=cents;perSetCount+=perSet;
  children.push({id,description,displayDescription:description,subdescription:fit+" · From "+String(parent.displayDescription||parent.description).slice(0,120),partNumber,vendor:parent.vendor||"",quantity,reservedQuantity:0,unitCost:cents/100/quantity,unit:"each",vehicleCompatibility:fit,storageLocation:parent.storageLocation||"",componentSource:{parentId:parent.id,parentDescription:parent.description,sets:n,unitsPerSet:perSet,allocatedCents:cents}});
 }
 if(perSetCount<2)throw Error("A set must contain at least two physical components.");
 if(allocated!==totalCents)throw Error("Allocated component costs must equal the full set stock value.");
 const converted={...parent,quantity:0,reservedQuantity:0,reorderMinimum:null,reorderTarget:null,componentConversion:{sets:n,originalUnitCost:Number(parent.unitCost),totalCents,childIds:children.map(p=>p.id),reason}};
 return {inventory:inventory.map(p=>idIs(p.id,parent.id)?converted:p).concat(children),reference:{action:"component-split",itemId:parent.id,childIds:children.map(p=>p.id),sets:n,totalCents,components:children.map(p=>({id:p.id,quantity:p.quantity,allocatedCents:p.componentSource.allocatedCents})),reason}};
}
function physicalCount(inventory,request,context={}){
 const item=inventory.find(p=>idIs(p.id,request.id));
 if(!item||inventory.filter(p=>idIs(p.id,request.id)).length!==1)throw Error("Stock record changed or is ambiguous.");
 if(item.componentConversion)throw Error("This set was split. Count the individual components instead.");
 if(!validNumber(item.quantity)||Number(item.quantity)!==Number(request.expected))throw Error("Stock changed since count began. Start a fresh count.");
 const reason=String(request.reason||"").trim(),n=Number(request.count);
 if(!reason||reason.length>300)throw Error("Enter a count reason (up to 300 characters).");
 if(!validNumber(request.count))throw Error("Enter a nonnegative physical count.");
 const floor=reservationFloor(item,context);
 if(n<floor)throw Error("Count is below reserved stock ("+floor+"). Resolve reservations first.");
 return {inventory:inventory.map(p=>idIs(p.id,item.id)?{...p,quantity:n}:p),reference:{action:"physical-count",itemId:item.id,expected:Number(item.quantity),count:n,reservationFloor:floor,reason}};
}
function mergeStock(inventory,request,context={}){
 const target=inventory.find(p=>idIs(p.id,request.targetId)),source=inventory.find(p=>idIs(p.id,request.sourceId));
 if(!target||!source||idIs(target.id,source.id)||inventory.filter(p=>idIs(p.id,target.id)||idIs(p.id,source.id)).length!==2)throw Error("Choose two distinct, unambiguous records.");
 if(target.componentConversion||source.componentConversion||target.componentSource||source.componentSource)throw Error("Component provenance must be preserved; these records cannot be merged.");
 if(target.stockAllocations?.length||source.stockAllocations?.length)throw Error("Return distributed stock to the primary location before merging.");
 if(locationCode(target.storageLocation)!==locationCode(source.storageLocation))throw Error("Move both records to the same storage location before merging.");
 if((target.reorderMinimum??null)!==(source.reorderMinimum??null)||(target.reorderTarget??null)!==(source.reorderTarget??null))throw Error("Reorder settings differ; review before merging.");
 const reason=String(request.reason||"").trim();
 if(!reason||reason.length>300)throw Error("Enter a merge reason (up to 300 characters).");
 if(!identity(target.partNumber)||identity(target.partNumber)!==identity(source.partNumber)||key(target.unit||"each")!==key(source.unit||"each")||key(target.vehicleCompatibility)!==key(source.vehicleCompatibility)||!key(target.vehicleCompatibility)||key(target.vehicleCompatibility)==="not verified")throw Error("Merge requires matching manufacturer number, unit and verified fitment.");
 if(reservationFloor(target,context)||reservationFloor(source,context)||references(target.id,context).length||references(source.id,context).length||target.projectId||source.projectId||target.purchaseOrderId||source.purchaseOrderId)throw Error("Referenced or reserved records cannot be merged. Preserve the original links.");
 if(![target.quantity,source.quantity,target.unitCost,source.unitCost].every(validNumber))throw Error("Invalid stock balance or cost.");
 if(Number(target.quantity)!==Number(request.expectedTarget)||Number(source.quantity)!==Number(request.expectedSource))throw Error("Stock changed. Review both records again.");
 const barcodes=p=>[p.barcode,...(Array.isArray(p.barcodes)?p.barcodes:[])].filter(x=>String(x??"").trim()).map(x=>String(x).trim());
 const t=new Set(barcodes(target)),s=new Set(barcodes(source));
 if(t.size&&s.size&&![...t].some(x=>s.has(x)))throw Error("Different barcodes; verify packaging and identity before merging.");
 const all=[...new Set([...t,...s])];
 if(inventory.some(p=>!idIs(p.id,target.id)&&!idIs(p.id,source.id)&&barcodes(p).some(x=>all.includes(x))))throw Error("Barcode also belongs to another record.");
 const quantity=Number(target.quantity)+Number(source.quantity),value=Number(target.quantity)*Number(target.unitCost)+Number(source.quantity)*Number(source.unitCost);
 const merged={...target,quantity,unitCost:quantity?value/quantity:Number(target.unitCost),reservedQuantity:0,...(all.length?{barcode:target.barcode||all[0],barcodes:all}:{})};
 return {inventory:inventory.filter(p=>!idIs(p.id,source.id)).map(p=>idIs(p.id,target.id)?merged:p),reference:{action:"stock-merge",itemId:target.id,sourceId:source.id,targetBefore:copy(target),sourceBefore:copy(source),reason}};
}


function locationCode(value){
 const raw=String(value??"").trim().toUpperCase();
 if(!raw)return "";
 if(!/^[A-Z0-9][A-Z0-9 ._/-]{0,79}$/.test(raw))throw Error("Location code must be 1–80 letters, numbers, spaces or . _ / -.");
 return raw;
}
function storageSummary(inventory=[],context={}){
 const groups=new Map(),reorder=[],issues=[];
 for(const p of inventory){
  let code="",floor=0;
  try{code=locationCode(p.storageLocation);floor=reservationFloor(p,context);if(!validNumber(p.quantity))throw Error("Invalid stock quantity.");}catch(err){issues.push({id:p.id,message:(p.description||p.id)+": "+err.message});continue;}
  const available=Math.max(0,Number(p.quantity)-floor),row={id:p.id,description:p.description,partNumber:p.partNumber||"",quantity:Number(p.quantity),available,unit:p.unit||"each",location:code,minimum:p.reorderMinimum??null,target:p.reorderTarget??null};
  if(!groups.has(code))groups.set(code,{code,label:code||"Unassigned",items:[]});
  groups.get(code).items.push(row);
  if(row.minimum===null&&row.target===null)continue;
  if(!validNumber(row.minimum)||!validNumber(row.target)||Number(row.target)<=Number(row.minimum)){issues.push({id:p.id,message:(p.description||p.id)+": invalid reorder settings"});continue;}
  if(available<=Number(row.minimum)){
   // Only credit incoming order lines explicitly linked to this stock record.
   const incoming=(context.vendorOrders||[]).filter(o=>["Ordered","Partially received"].includes(o.status)).flatMap(o=>o.lines||[]).filter(l=>idIs(l.inventoryId,p.id)&&key(l.unit||"each")===key(p.unit||"each")&&key(l.vehicleCompatibility||"Not verified")===key(p.vehicleCompatibility||"Not verified")&&(!identity(p.partNumber)||identity(l.partNumber)===identity(p.partNumber))).reduce((sum,l)=>sum+Math.max(0,Number(l.quantity||0)-Number(l.receivedQuantity||0)),0);
   const suggested=Math.max(0,Number(row.target)-available-incoming);
   reorder.push({...row,incoming,suggested});
  }
 }
 return {groups:[...groups.values()].sort((a,b)=>a.code.localeCompare(b.code)),reorder,issues};
}
// Distributed quantities are a partition of one canonical stock record, never extra stock.
const allocationKey=(vehicleId,location)=>JSON.stringify([String(vehicleId||""),locationCode(location)]);
const roundAllocation=n=>Math.round(n*1e6)/1e6;
const packageStock=p=>["each","container","jug","bottle","can","pack","case"].includes(key(p.unit||"each"));
function allocationPools(p,context={}){
 if(!p||p.inventoryClass!=="consumable"||p.componentConversion||p.componentSource||!validNumber(p.quantity))throw Error("Select valid consumable stock.");
 const primaryKey=allocationKey(p.assignedVehicleId,p.storageLocation),rows=p.stockAllocations??[];
 if(!Array.isArray(rows)||rows.length>100)throw Error("Invalid distributed stock.");
 const seen=new Set([primaryKey]),pools=[];let sum=0;
 for(const row of rows){
  const id=allocationKey(row.vehicleId,row.location),q=Number(row.quantity);
  if(seen.has(id)||!validNumber(row.quantity)||q<=0||roundAllocation(q)!==q||(packageStock(p)&&!Number.isSafeInteger(q)))throw Error("Invalid or duplicate stock allocation.");
  seen.add(id);sum+=q;pools.push({key:id,vehicleId:String(row.vehicleId||""),location:locationCode(row.location),quantity:q,available:q});
 }
 const remaining=roundAllocation(Number(p.quantity)-sum),held=reservationFloor(p,context);
 if(remaining<0||held>remaining+1e-8||(rows.length&&packageStock(p)&&!Number.isSafeInteger(remaining)))throw Error("Distributed stock exceeds on-hand stock or leaves insufficient primary stock for reservations.");
 return [{key:primaryKey,primary:true,vehicleId:String(p.assignedVehicleId||""),location:locationCode(p.storageLocation),quantity:remaining,available:Math.max(0,roundAllocation(remaining-held))},...pools];
}
function transferConsumable(inventory,request,context={}){
 const matches=inventory.filter(p=>idIs(p.id,request.id)),p=matches[0];
 if(matches.length!==1||p.manualArchive)throw Error("Select a valid consumable.");
 const pools=allocationPools(p,context),from=pools.find(x=>x.key===request.fromKey),vehicleId=String(request.vehicleId||""),location=locationCode(request.location),toKey=allocationKey(vehicleId,location),qty=Number(request.quantity);
 if(JSON.stringify(pools)!==JSON.stringify(request.expectedPools)||key(p.unit||"each")!==key(request.unit))throw Error("Stock allocation changed. Reopen transfer.");
 if(vehicleId&&!(context.vehicles||[]).some(v=>idIs(v.id,vehicleId)))throw Error("Select an existing vehicle.");
 if(!from||from.key===toKey||!validNumber(request.quantity)||qty<=0||roundAllocation(qty)!==qty||qty>from.available||(packageStock(p)&&!Number.isSafeInteger(qty)))throw Error("Choose a different destination and a valid available quantity (whole units for packages).");
 // A measured open container cannot be treated as a full package at another location.
 if(p.volumeObservation&&p.volumeObservation.fullCount!==Number(p.quantity))throw Error("Resolve opened-container measurements before distributing package stock.");
 const primary=pools[0],rows=pools.slice(1).map(({vehicleId,location,quantity})=>({vehicleId,location,quantity}));
 const change=(k,delta)=>{if(k===primary.key)return;const i=rows.findIndex(x=>allocationKey(x.vehicleId,x.location)===k);if(i<0){rows.push({vehicleId,location,quantity:delta});return;}rows[i].quantity=roundAllocation(rows[i].quantity+delta);};
 change(from.key,-qty);change(toKey,qty);
 const record={...p,stockAllocations:rows.filter(x=>x.quantity>0)};allocationPools(record,context);
 return {inventory:inventory.map(x=>idIs(x.id,p.id)?record:x),reference:{action:"consumable-allocation",itemId:p.id,quantity:qty,unit:p.unit||"each",fromVehicleId:from.vehicleId,from:from.location,vehicleId,to:location}};
}
// Assignment is descriptive custody/intended use, not reservation or verified fitment.
function assignConsumable(inventory,request,context={}){
 const matches=inventory.filter(p=>idIs(p.id,request.id)),p=matches[0];
 if(matches.length!==1||p.inventoryClass!=="consumable"||p.componentConversion||p.componentSource)throw Error("Select a valid consumable stock record.");
 if(p.stockAllocations?.length)throw Error("Return distributed quantities to primary stock before changing the primary assignment.");
 const before=String(p.assignedVehicleId||""),after=String(request.vehicleId||""),from=locationCode(p.storageLocation),to=locationCode(request.location);
 if(before!==String(request.expectedVehicleId||"")||from!==locationCode(request.expectedLocation)||!validNumber(p.quantity)||!validNumber(request.expectedQuantity)||Number(p.quantity)!==Number(request.expectedQuantity))throw Error("Stock or assignment changed; reopen the record.");
 if(after&&!(context.vehicles||[]).some(v=>idIs(v.id,after)))throw Error("Select an existing vehicle.");
 if(before===after&&from===to)throw Error("No assignment or location changed.");
 return {inventory:inventory.map(x=>idIs(x.id,p.id)?{...x,assignedVehicleId:after,storageLocation:to}:x),reference:{action:"consumable-assignment",itemId:p.id,vehicleIdBefore:before,vehicleId:after,from,to,reason:"Consumable assignment updated"}};
}
// Explicit consumption is distinct from stock corrections and reservations.
function recordConsumption(inventory,request,context={}){
 const matches=inventory.filter(p=>idIs(p.id,request.id)),p=matches[0];
 if(matches.length!==1)throw Error("Stock record is missing or ambiguous.");
 const quantity=Number(request.quantity),reason=String(request.reason||"").trim();
 if(!validNumber(request.quantity)||quantity<=0||!reason||reason.length>300)throw Error("Enter actual positive usage and a reason (up to 300 characters).");
 if(!validNumber(p.quantity)||!validNumber(request.expectedQuantity)||Number(p.quantity)!==Number(request.expectedQuantity)||key(p.unit||"each")!==key(request.unit))throw Error("Stock or unit changed; reopen the record.");
 const floor=reservationFloor(p,context);
 if(quantity>Number(p.quantity)-floor)throw Error("Usage exceeds unreserved stock.");
 const vehicleId=String(request.vehicleId||""),vehicle=vehicleId?(context.vehicles||[]).find(v=>idIs(v.id,vehicleId)):null;
 if(vehicleId&&(!vehicle||p.inventoryClass!=="consumable"||p.componentConversion||p.componentSource||request.vehicleConfirmed!==true))throw Error("Confirm the actual vehicle and consumable suitability before recording use.");
 let allocations=p.stockAllocations,source=null;
 if(allocations?.length){
  const pools=allocationPools(p,context);if(JSON.stringify(pools)!==JSON.stringify(request.expectedPools))throw Error("Distributed stock changed. Reopen usage.");
  source=pools.find(x=>x.key===request.allocationKey);if(!source||quantity>source.available||roundAllocation(quantity)!==quantity||(packageStock(p)&&!Number.isSafeInteger(quantity)))throw Error("Select the actual source location with enough available stock; package usage requires whole units.");
  if(source.vehicleId&&source.vehicleId!==vehicleId)throw Error("Select the assigned vehicle or transfer stock first.");
  if(!source.primary)allocations=allocations.map(x=>allocationKey(x.vehicleId,x.location)===source.key?{...x,quantity:roundAllocation(Number(x.quantity)-quantity)}:x).filter(x=>x.quantity>0);
 }else if(vehicleId&&p.assignedVehicleId&&String(p.assignedVehicleId)!==vehicleId)throw Error("This consumable is assigned to another vehicle. Change its assignment first.");
 const updated={...p,quantity:Number(p.quantity)-quantity,...(p.stockAllocations?.length?{stockAllocations:allocations}:{})};if(p.stockAllocations?.length)allocationPools(updated,context);
 return {inventory:inventory.map(x=>idIs(x.id,p.id)?updated:x),reference:{action:"consumable-use",itemId:p.id,quantity,unit:p.unit||"each",reason,...(source?{sourceLocation:source.location,sourceVehicleId:source.vehicleId}:{}),...(vehicle?{vehicleId,vehicleName:vehicle.name||""}:{})}};
}
// A volume-only movement still gets a ledger row; volume is not a package unit.
function recordMeasuredFluidUse(inventory,ledger,request,context={},capture=root.MotorNoteCapture){
 const matches=inventory.filter(p=>idIs(p.id,request.id)),p=matches[0];
 if(matches.length!==1||!capture||p.componentSource||p.componentConversion||p.manualArchive)throw Error("Select a valid measured consumable.");
 if(!validNumber(request.expectedQuantity)||Number(p.quantity)!==Number(request.expectedQuantity)||key(p.unit||"each")!==key(request.unit))throw Error("Stock or unit changed; reopen the record.");
 const reason=String(request.reason||"").trim(),vehicleId=String(request.vehicleId||""),vehicle=(context.vehicles||[]).find(v=>idIs(v.id,vehicleId));
 if(!reason||reason.length>300||!vehicle||request.vehicleConfirmed!==true)throw Error("Confirm actual vehicle, suitability and usage reason.");
 if(p.assignedVehicleId&&String(p.assignedVehicleId)!==vehicleId)throw Error("This consumable is assigned to another vehicle. Change its assignment first.");
 if(p.stockAllocations?.length)throw Error("Measured fluid use requires stock in one location. Return distributed stock to primary first.");
 const held=reservationFloor(p,context),used=capture.measuredFluidUse(p,ledger,held,request.fluid);
 const reference={action:"measured-fluid-use",itemId:p.id,vehicleId,vehicleName:vehicle.name||"",reason,quantity:used.emptiedCount,unit:p.unit||"each",volumeUsed:used.usedVolume,volumeUnit:used.unit,remainingVolume:used.remainingVolume};
 let next=inventory.map(x=>idIs(x.id,p.id)?{...x,quantity:used.quantity}:x);
 // Reconcile predicts the same deterministic movement ID used by the queued save.
 const nextLedger=reconcile(ledger,next,{reason:"Measured fluid used",reference});
 const target=next.find(x=>idIs(x.id,p.id));
 const basis=capture.volumeObservationBasis(target,nextLedger,0);
 if(!basis)throw Error("Unable to establish remaining volume basis.");
 const observation=capture.measureRemainingVolume(target,nextLedger,0,{basis,fullCount:used.fullCount,openVolume:used.openVolume,unit:used.unit,confirmed:true},used.observedAt);
 next=next.map(x=>idIs(x.id,p.id)?{...x,volumeObservation:observation}:x);
 return {inventory:next,reference};
}
// Forecast is advisory only. Count verified, unit-matched physical consumption;
// never infer use from purchases, corrections, merges, reservation or removal.
function consumptionForecast(inventory=[],ledger=[],context={},now=new Date().toISOString()){
 const end=Date.parse(now),day=86400000,windowDays=90,reviewDays=14,coverageDays=30;
 if(!Number.isFinite(end))throw Error("Invalid forecast date.");
 if(!ledger.length)return {items:[],issues:[],windowDays,reviewDays,coverageDays};
 const issues=audit(ledger,inventory);if(issues.length)return {items:[],issues,windowDays,reviewDays,coverageDays};
 const items=[];
 for(const p of inventory){
  const unit=p.unit||"each",movements=ledger.filter(e=>idIs(e.itemId,p.id));let start=end-windowDays*day;
  // A merge or record removal/recreation ends the comparable observation window.
  for(const e of movements)if(["merge-in","merge-out","stock-removed","opening-balance","stock-added"].includes(e.type)&&Number.isFinite(Date.parse(e.timestamp)))start=Math.max(start,Date.parse(e.timestamp));
  const events=movements.filter(e=>{
   const t=Date.parse(e.timestamp),reference=e.reference||{},maintenance=reference.action==="predictive-maintenance-use"&&e.reason==="Predictive maintenance completed"&&!!reference.serviceLogId,ref=maintenance?(Array.isArray(reference.items)?reference.items.find(row=>idIs(row.itemId,p.id))||{}:{}):reference,q=Number(ref.quantity);
   const explicit=maintenance||ref.action==="consumable-use"&&e.reason==="Consumable stock used"||e.reason==="Consumable replenishment confirmed"&&!!ref.reportId;
   return explicit&&e.present!==false&&idIs(ref.itemId,p.id)&&key(ref.unit)===key(unit)&&key(e.name)===key(p.description)&&identity(e.partNumber)===identity(p.partNumber)&&Number.isFinite(q)&&q>0&&Math.abs(e.delta.onHand+q)<1e-8&&e.delta.reserved===0&&Number.isFinite(t)&&t>=start&&t<=end;
  }).sort((a,b)=>Date.parse(a.timestamp)-Date.parse(b.timestamp));
  if(!events.length)continue;
  let available;try{const floor=reservationFloor(p,context);if(!validNumber(p.quantity)||floor>Number(p.quantity))throw Error("Invalid available balance");available=Number(p.quantity)-floor;}catch(e){continue;}
  const first=Date.parse(events[0].timestamp),last=Date.parse(events.at(-1).timestamp),span=(last-first)/day,distinct=new Set(events.map(e=>new Date(e.timestamp).toISOString().slice(0,10))).size,total=events.reduce((n,e)=>n-e.delta.onHand,0);
  const enough=distinct>=3&&span>=14&&(end-last)/day<=30;
  const base={id:String(p.id),name:p.description||"Stock item",unit,events:events.length,distinctDays:distinct,observedDays:span,consumed:total,available,lastUsed:events.at(-1).timestamp};
  if(!enough){items.push({...base,status:"insufficient-history",rate:null,daysRemaining:null,suggestedTarget:null,review:false});continue;}
  // First event establishes the observation anchor; only subsequent events
  // contribute to the rate. Include elapsed time since last usage.
  const rate=(total+events[0].delta.onHand)/((end-first)/day);
  if(!Number.isFinite(rate)||rate<=0)continue;
  const daysRemaining=available/rate,suggestedTarget=Math.ceil(rate*coverageDays);
  items.push({...base,status:"estimated",rate,daysRemaining,suggestedTarget,review:daysRemaining<=reviewDays});
 }
 return {items:items.sort((a,b)=>Number(b.review)-Number(a.review)||(a.daysRemaining??Infinity)-(b.daysRemaining??Infinity)||a.name.localeCompare(b.name)),issues,windowDays,reviewDays,coverageDays};
}
function updateStorage(inventory,request){
 const p=inventory.find(x=>idIs(x.id,request.id));
 if(!p||inventory.filter(x=>idIs(x.id,request.id)).length!==1)throw Error("Stock record is missing or ambiguous.");
 if(p.stockAllocations?.length&&locationCode(p.storageLocation)!==locationCode(request.location))throw Error("Move distributed stock from Consumable inventory.");
 const before=locationCode(p.storageLocation),after=locationCode(request.location),reason=String(request.reason||"").trim();
 if(!validNumber(p.quantity)||!validNumber(request.expectedQuantity)||Number(p.quantity)!==Number(request.expectedQuantity)||before!==locationCode(request.expectedLocation)||(p.reorderMinimum??null)!==(request.expectedMinimum??null)||(p.reorderTarget??null)!==(request.expectedTarget??null))throw Error("Stock or settings changed; reopen the record.");
 if(!reason||reason.length>300)throw Error("Enter a reason (up to 300 characters).");
 const blank=v=>v==null||String(v).trim()==="";
 let minimum=null,target=null;
 if(!blank(request.minimum)||!blank(request.target)){
  if(!validNumber(request.minimum)||!validNumber(request.target)||Number(request.target)<=Number(request.minimum))throw Error("Enter a nonnegative minimum and a target greater than the minimum, or leave both blank.");
  minimum=Number(request.minimum);target=Number(request.target);
 }
 if(before===after&&minimum===(p.reorderMinimum??null)&&target===(p.reorderTarget??null))throw Error("No storage or reorder settings changed.");
 return {inventory:inventory.map(x=>idIs(x.id,p.id)?{...x,storageLocation:after,reorderMinimum:minimum,reorderTarget:target}:x),reference:{action:before===after?"reorder-settings":"storage-transfer",itemId:p.id,quantity:Number(p.quantity),from:before,to:after,minimumBefore:p.reorderMinimum??null,targetBefore:p.reorderTarget??null,minimumAfter:minimum,targetAfter:target,reason}};
}

const api={canArchivePart,projectUsedArchive,groupComponentStock,componentSplitDraft,equalComponentAllocation,splitComponents,balance,project,reconcile,audit,inspectInventory,physicalCount,mergeStock,reservationFloor,locationCode,storageSummary,updateStorage,allocationPools,transferConsumable,assignConsumable,recordConsumption,recordMeasuredFluidUse,consumptionForecast};root.MotorNoteInventoryEngine=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
