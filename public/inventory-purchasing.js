/* Local vendor-neutral order/receipt intake; no retailer account access. */
(function(root){
"use strict";
const norm=v=>String(v||"").trim().toLowerCase(),pn=v=>norm(v).replace(/[^a-z0-9]/g,""),same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const clone=v=>JSON.parse(JSON.stringify(v));
function parseRows(text){
 const rows=[];let row=[],cell="",quoted=false;
 const delimiter=String(text).includes("\t")?"\t":",";
 const raw=String(text||"").replace(/\r\n/g,"\n").trim();
 for(let i=0;i<raw.length;i++){const c=raw[i];if(c==='"'){if(quoted&&raw[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===delimiter&&!quoted){row.push(cell.trim());cell="";}else if(c==="\n"&&!quoted){row.push(cell.trim());if(row.some(Boolean))rows.push(row);row=[];cell="";}else cell+=c;}
 if(quoted)throw Error("Unclosed quoted field.");row.push(cell.trim());if(row.some(Boolean))rows.push(row);
 if(rows.length<2)throw Error("Paste a header row and at least one item.");
 const headers=rows.shift().map(h=>norm(h).replace(/[^a-z0-9]/g,""));
 const col=(r,...keys)=>{const i=headers.findIndex(h=>keys.includes(h));return i<0?"":r[i]||"";};
 if(!headers.some(h=>["description","item","product","title","name"].includes(h)))throw Error("Include a description column. Receipt layouts differ; copy the item rows into the supported format.");
 return rows.map(r=>({description:col(r,"description","item","product","title","name"),partNumber:col(r,"partnumber","mpn","partno"),quantity:col(r,"quantity","qty"),unitCost:col(r,"unitcost","unitprice","price").replace(/^\$/,""),unit:col(r,"unit")||"each",vehicleCompatibility:"",demandKey:"",inventoryId:"",barcode:col(r,"barcode","upc","ean","gtin"),receivedQuantity:0}));
}
// Bounded, plain-text document evidence for local search. Never decode binary PDFs or images.
function searchableReceiptText(value){
 return typeof value==="string"?value.slice(0,50000).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g," ").trim():"";
}
function receiptSearchText(order){
 if(!order?.receiptSource)return "";
 const recognized=searchableReceiptText(order.receiptSearchText);
 if(recognized)return recognized;
 const source=order.receiptSource;
 if(!["text/plain","text/csv","text/tab-separated-values"].includes(source.type)||typeof source.base64!=="string"||source.base64.length>280000)return "";
 try{return searchableReceiptText(new TextDecoder().decode(Uint8Array.from(root.atob(source.base64),c=>c.charCodeAt(0))));}catch{return "";}
}
// A recorded purchase survives stock removal. Only never-received orders may be removed.
function removableOrder(order){
 return !!order&&order.status==="Ordered"&&Array.isArray(order.lines)&&order.lines.length>0&&order.lines.every(l=>Number(l.receivedQuantity??0)===0)&&Array.isArray(order.receipts??[])&&!(order.receipts||[]).length;
}
function findDuplicateOrder(draft,orders=[]){
 if(!draft)return null;
 const hash=draft.receiptSource?.sha256,vendor=norm(draft.vendor),number=norm(draft.orderNumber);
 return orders.find(o=>(hash&&o.receiptSource?.sha256===hash)||(vendor&&number&&norm(o.vendor)===vendor&&norm(o.orderNumber)===number))||null;
}
// Display metadata is deliberately separate from canonical descriptions used for identity matching.
function labelFields(line,summary){
 const raw=String(line.description||""),bits=[];
 if(/\bupstream\b/i.test(raw)&&/\bdownstream\b/i.test(raw))bits.push("Upstream & downstream");
 const amp=raw.match(/\b\d{2,3}\s*A\b/i);if(/\balternator\b/i.test(raw)&&amp)bits.push(amp[0].replace(/\s/g,""));
 const fit=line.vehicleCompatibility;if(fit&&fit!=="Not verified")bits.push(fit);
 else if(summary.mentionedVehicles?.length===1)bits.push("Listing mentions "+summary.mentionedVehicles[0]+" (verify)");
 const engine=raw.match(/\b\d\.\d\s*L\b/i);if(engine)bits.push(engine[0].replace(/\s/g,"").toUpperCase());
 return {displayDescription:String(summary.title||raw).slice(0,100),subdescription:bits.join(" · ").slice(0,240)};
}
function planDescriptionRefresh(order,parsed,inventory=[],projects=[],summarize,vehicles=[]){
 if(!order||!parsed||norm(order.vendor)!==norm(parsed.vendor)||norm(order.orderNumber)!==norm(parsed.orderNumber))throw Error("Reprocessed invoice does not match the saved order.");
 const rows=[],warnings=[],source=parsed.lines||[];
 for(const line of order.lines||[]){
  const matches=source.filter(p=>norm(p.description).replace(/\s+/g," ")===norm(line.description).replace(/\s+/g," ")&&Number(p.quantity)===Number(line.quantity)&&Math.round(Number(p.unitCost)*100)===Math.round(Number(line.unitCost)*100));
  if(matches.length!==1||(order.lines||[]).filter(l=>norm(l.description).replace(/\s+/g," ")===norm(line.description).replace(/\s+/g," ")).length!==1){warnings.push("Skipped ambiguous or edited item: "+line.description);continue;}
  const fields=labelFields(line,summarize({...matches[0],vehicleCompatibility:line.vehicleCompatibility},vehicles));
  let stockId=null;const linked=line.inventoryId!=null?inventory.filter(p=>same(p.id,line.inventoryId)):[];
  if(linked.length===1){
   const p=linked[0],numberMatches=pn(line.partNumber)&&pn(line.partNumber)===pn(p.partNumber),descriptionMatches=norm(p.description)===norm(line.description);
   if((numberMatches||descriptionMatches)&&(p.vehicleCompatibility||"Not verified")===(line.vehicleCompatibility||"Not verified")&&norm(p.unit||"each")===norm(line.unit||"each")&&(!p.partNumber||!line.partNumber||numberMatches))stockId=p.id;
   else warnings.push("Linked stock identity differs; skipped stock for "+fields.displayDescription);
  }else if(line.inventoryId!=null)warnings.push("Linked stock is missing or ambiguous: "+fields.displayDescription);
  const requirements=[];
  if(stockId!=null)for(const project of projects)for(const req of project.partRequirements||[])if(same(req.inventoryId,stockId)&&(norm(req.description)===norm(line.description)||(pn(req.partNumber)&&pn(req.partNumber)===pn(line.partNumber))))requirements.push({projectId:project.id,requirementId:req.id});
  rows.push({lineId:line.id,stockId,requirements,...fields});
 }
 const conflicts=new Set(rows.filter(r=>r.stockId!=null&&rows.some(other=>other!==r&&same(other.stockId,r.stockId)&&(other.displayDescription!==r.displayDescription||other.subdescription!==r.subdescription))).map(r=>String(r.stockId)));
 for(const row of rows)if(conflicts.has(String(row.stockId))){warnings.push("Conflicting labels for shared stock; stock and project update skipped.");row.stockId=null;row.requirements=[];}
 return {rows,warnings};
}
function applyDescriptionRefresh(order,inventory,projects,plan){
 const next=clone(order),stock=clone(inventory),work=clone(projects);
 for(const row of plan.rows){
  const line=next.lines.find(l=>same(l.id,row.lineId));if(!line)throw Error("Order line changed.");
  const fields={displayDescription:row.displayDescription,subdescription:row.subdescription};Object.assign(line,fields);
  if(row.stockId!=null){const part=stock.find(p=>same(p.id,row.stockId));if(!part)throw Error("Stock link changed.");Object.assign(part,fields);}
  for(const ref of row.requirements){const req=work.find(p=>same(p.id,ref.projectId))?.partRequirements?.find(r=>same(r.id,ref.requirementId));if(!req)throw Error("Project link changed.");Object.assign(req,fields);}
 }
 return {order:next,inventory:stock,projects:work};
}
// Restore a deleted stock identity only from a documented receipt and explicit physical count.
function recoverMissingStock(order,lineId,inventory,ledger,orders,request){
 const line=order?.lines?.find(l=>same(l.id,lineId)),id=line?.inventoryId;
 if(!line||id==null||!(Number(line.receivedQuantity)>0))throw Error("No previously received stock identity.");
 if(inventory.some(p=>same(p.id,id)))throw Error("Stock already exists. Use physical count instead.");
 const proof=(order.receipts||[]).some(r=>(r.lines||[]).some(x=>same(x.lineId,line.id)&&same(x.itemId,id)&&Number(x.quantity)>0));
 if(!proof)throw Error("Original receiving link cannot be verified.");
 const references=orders.flatMap(o=>(o.lines||[]).filter(l=>same(l.inventoryId,id)).map(l=>({order:o,line:l})));
 if(references.length!==1||!same(references[0].order.id,order.id)||!same(references[0].line.id,line.id))throw Error("Stock is shared by several order lines. Resolve manually.");
 const last=ledger.filter(e=>same(e.itemId,id)).at(-1);
 if(!last||last.type!=="stock-removed"||last.present!==false||last.after?.onHand!==0||last.after?.reserved!==0)throw Error("Deleted stock ledger history cannot be verified.");
 const partNumber=String(request.partNumber||"").trim(),fit=String(request.vehicleCompatibility||"").trim();
 if(!fit||fit==="Not verified")throw Error("Confirm vehicle compatibility or Universal.");
 if(line.partNumber&&pn(line.partNumber)!==pn(partNumber))throw Error("Saved manufacturer number differs.");
 if(line.vehicleCompatibility&&line.vehicleCompatibility!=="Not verified"&&line.vehicleCompatibility!==fit)throw Error("Saved compatibility differs.");
 if(inventory.some(p=>norm(p.description)===norm(line.description)||(line.displayDescription&&norm(p.displayDescription||p.description)===norm(line.displayDescription))||(partNumber&&pn(p.partNumber)===pn(partNumber))||(line.barcode&&p.barcode===line.barcode)))throw Error("Possible existing stock match. Review inventory instead of creating a duplicate.");
 const count=Number(request.count),cost=Number(request.unitCost);
 if(request.count==null||String(request.count).trim()===""||!Number.isSafeInteger(count)||count<0||request.unitCost==null||String(request.unitCost).trim()===""||!Number.isFinite(cost)||cost<0)throw Error("Enter actual whole quantity on hand and current unit cost.");
 const record={id,description:line.description,...(line.displayDescription?{displayDescription:line.displayDescription,subdescription:line.subdescription||""}:{}),partNumber,vendor:order.vendor,quantity:count,reservedQuantity:0,unitCost:cost,unit:line.unit||"each",vehicleCompatibility:fit,...(line.barcode?{barcode:line.barcode}:{})};
 return {inventory:[...inventory,record],reference:{action:"physical-count",itemId:id,orderId:order.id,lineId:line.id,count,reason:"Restore deleted stock record from verified physical count"}};
}
function validateDraft(draft,orders=[],legacy=[]){
 const vendor=String(draft.vendor||"").trim(),orderNumber=String(draft.orderNumber||"").trim();
 if(!vendor||!orderNumber)throw Error("Enter vendor and order/receipt number to prevent duplicate imports.");
 if([...orders,...legacy].some(o=>norm(o.vendor)===norm(vendor)&&norm(o.orderNumber)===norm(orderNumber)))throw Error("This vendor order or receipt is already recorded. Open the existing order instead.");
 if(draft.receiptSource?.sha256&&orders.some(o=>o.receiptSource?.sha256===draft.receiptSource.sha256))throw Error("This exact receipt file is already recorded.");
 const historical=draft.importMode==="historical";
 const selected=(draft.lines||[]).filter(l=>!draft.receiptSelection||l.receiptIncluded===true);
 if(historical&&selected.some(l=>l.demandKey||l.consumableReportId||l.replenishmentStockId))throw Error("Historical purchases cannot cover current demand or resolve consumable reports.");
 if(!selected.length)throw Error(draft.receiptSelection?"Select at least one item belonging in MotorNote.":"Add at least one item.");
 if(draft.sourcingQuote?.sellUnit==="pack"){
 const q=draft.sourcingQuote,pack=selected[0]?.sourcingPack,job=Number(draft.sourcingJobQuantity??q.coverage);
 const alloc=pack?sourcingPackAllocations(q.quantity,q.unitsPerPack,pack.pricePerPack,job):[];
 if(!draft.sourcingDemandKey||!pack||selected.length!==alloc.length||selected.some((l,i)=>{const a=alloc[i],m=l.sourcingPack;return !m||Number(m.packCount)!==q.quantity||Number(m.unitsPerPack)!==q.unitsPerPack||Number(m.pricePerPack)!==Number(pack.pricePerPack)||Number(l.quantity)!==a.quantity||String(l.partNumber).trim().toUpperCase()!==String(q.partNumber).trim().toUpperCase()||(a.role==="job"?l.demandKey!==draft.sourcingDemandKey:!!(l.demandKey||l.inventoryId||l.consumableReportId))||((alloc.length>1||m.role!=null)&&(m.role!==a.role||Number(m.jobQuantity)!==job||Number(m.allocatedCents)!==a.allocatedCents));}))throw Error("Pack-linked draft changed. Review the exact quoted package and linked requirement, or record a separate order.");
 }
 const lines=selected.map((l,i)=>{
  const description=String(l.description||"").trim(),quantity=Number(l.quantity),unitCost=Number(l.unitCost);
  if(!description||l.quantity===""||!Number.isFinite(quantity)||quantity<=0||l.unitCost===""||l.unitCost==null||!Number.isFinite(unitCost)||unitCost<0)throw Error("Line "+(i+1)+": confirm description, positive quantity and unit cost (0 if free).");
  if(!String(l.unit||"").trim())throw Error("Line "+(i+1)+": enter the unit.");
  if(!String(l.vehicleCompatibility||"").trim())throw Error("Line "+(i+1)+": choose fitment or Not verified.");
  let sourcingPack=null;if(l.sourcingPack!=null){
   const p=l.sourcingPack,packCount=Number(p.packCount),unitsPerPack=Number(p.unitsPerPack),price=Number(p.pricePerPack);
   const allocations=sourcingPackAllocations(packCount,unitsPerPack,p.pricePerPack,p.role!=null?p.jobQuantity:packCount*unitsPerPack),a=allocations.find(x=>x.role===(p.role||"job"));
   if(!a||p.role==="surplus"&&!!(l.demandKey||l.inventoryId||l.consumableReportId)||a.quantity!==quantity||!["each","ea","piece","pieces"].includes(String(l.unit).trim().toLowerCase())||Math.abs(unitCost-a.unitCost)>1e-8||p.role!=null&&Number(p.allocatedCents)!==a.allocatedCents)throw Error("Line "+(i+1)+": reviewed package count, price and individual-unit allocation differ. Review the package controls or create a new quote.");
   sourcingPack={packCount,unitsPerPack,pricePerPack:price,...(p.role!=null?{role:p.role,jobQuantity:Number(p.jobQuantity),allocatedCents:a.allocatedCents}:{})};
  }
  return {id:"line-"+(i+1),description,...(l.displayDescription?{displayDescription:String(l.displayDescription).slice(0,100),subdescription:String(l.subdescription||"").slice(0,240)}:{}),partNumber:String(l.partNumber||"").trim(),retailerItemCode:String(l.retailerItemCode||"").trim(),quantity,unitCost,unit:String(l.unit).trim(),vehicleCompatibility:l.vehicleCompatibility,inventoryId:l.inventoryId||null,demandKey:l.demandKey||null,...(sourcingPack?{sourcingPack}:{}),...(l.consumableReportId?{consumableReportId:String(l.consumableReportId)}:{}),barcode:String(l.barcode||"").trim(),receivedQuantity:0};
 });
 const evidence={};
 if(draft.receiptSelection){evidence.receiptScope="selected-items";}
 if(draft.receiptSource){
  evidence.receiptSource=clone(draft.receiptSource);
  const recognized=searchableReceiptText(draft.receiptText);if(recognized)evidence.receiptSearchText=recognized;
  if(draft.receiptTotals){
   evidence.receiptTotals=Object.fromEntries(["subtotal","shipping","discount","tax","total",...(draft.receiptTotals.giftCard!=null?["giftCard","purchaseTotal"]:[])].map(key=>{
    const value=draft.receiptTotals[key];
    if(value==null)return [key,null];
    if(typeof value!=="number"||!Number.isFinite(value))throw Error("Invalid extracted receipt amount: "+key);
    return [key,value];
   }));
  }
 }
 return {vendor,orderNumber,orderedDate:draft.orderedDate||"",expectedDate:historical?"":draft.expectedDate||"",status:historical?"Historical":"Ordered",...(historical?{importMode:"historical"}:{}),lines,...evidence};
}
// Read-only review; canonical save validation remains authoritative.
// Read-only invoice reconciliation. All calculations in integer cents.
// Selected merchandise is not evidence of paid expenses, landed cost or allocated tax.
function reconcileInvoiceSelection(lines=[],totals=null,selected=null){
 const cents=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=1e9?Math.round(v*100):null;
 const extensions=lines.map(l=>{const q=Number(l.quantity),price=cents(l.unitCost);return l.quantity!=null&&l.quantity!==""&&Number.isFinite(q)&&q>0&&price!==null&&price>=0?Math.round(q*price):null;});
 const sum=indices=>indices.every(i=>extensions[i]!==null)?indices.reduce((n,i)=>n+extensions[i],0):null;
 const indices=lines.map((_,i)=>i),selection=selected===null?indices:indices.filter(i=>selected[i]===true);
 const itemSubtotal=lines.length?sum(indices):null,selectedSubtotal=sum(selection),printedSubtotal=cents(totals?.subtotal),invoiceTotal=cents(totals?.total);
 const shipping=cents(totals?.shipping),discount=cents(totals?.discount),tax=cents(totals?.tax);
 const merchandiseDifference=printedSubtotal!==null&&itemSubtotal!==null?printedSubtotal-itemSubtotal:null;
 const excludedSubtotal=printedSubtotal!==null&&selectedSubtotal!==null&&printedSubtotal>=selectedSubtotal?printedSubtotal-selectedSubtotal:null;
 const unallocatedDifference=printedSubtotal!==null&&invoiceTotal!==null?invoiceTotal-printedSubtotal-(shipping??0)-(discount??0)-(tax??0):null;
 const amount=n=>n===null?null:n/100;
 const status=merchandiseDifference===null?"incomplete":merchandiseDifference!==0?"review":invoiceTotal===null||tax===null?"partial":unallocatedDifference===0?"reconciled":"review";
 return {selectedCount:selection.length,lineCount:lines.length,selectedSubtotal:amount(selectedSubtotal),itemSubtotal:amount(itemSubtotal),printedSubtotal:amount(printedSubtotal),excludedSubtotal:amount(excludedSubtotal),invoiceTotal:amount(invoiceTotal),shipping:amount(shipping),discount:amount(discount),tax:amount(tax),merchandiseDifference:amount(merchandiseDifference),unallocatedDifference:amount(unallocatedDifference),status};
}
function reviewDraft(draft,orders=[],legacy=[]){
 const errors=[],warnings=[],lines=Array.isArray(draft?.lines)?draft.lines.filter(l=>!draft.receiptSelection||l.receiptIncluded===true):[];
 if(!draft)return {errors:["No purchase draft"],warnings,itemSubtotal:null};
 try{validateDraft(draft,orders,legacy);}catch(e){errors.push(e.message);}
 let itemSubtotal=0,complete=lines.length>0;
 lines.forEach((l,i)=>{
  const label="Item "+(i+1),q=Number(l.quantity),price=Number(l.unitCost);
  if(!String(l.description||"").trim()||l.quantity===""||l.quantity==null||!Number.isFinite(q)||q<=0||l.unitCost===""||l.unitCost==null||!Number.isFinite(price)||price<0){complete=false;return;}
  itemSubtotal+=Math.round(q*price*100);
  if(!String(l.partNumber||"").trim()&&!String(l.barcode||"").trim())warnings.push(label+": manufacturer number and barcode missing.");
  if(!l.vehicleCompatibility||l.vehicleCompatibility==="Not verified")warnings.push(label+": vehicle fitment not verified.");
 });
 const t=draft.receiptTotals;
 if(!complete)itemSubtotal=null;else itemSubtotal/=100;
 if(draft.importMode==="historical")warnings.push("Historical purchase only: no receiving, stock, or installation changes.");
 if(t){
  if(draft.receiptSelection){warnings.push("Selected item subtotal excludes other invoice items. Invoice discounts and tax are not allocated to MotorNote items.");if(draft.receiptQuantityWarning)warnings.push(String(draft.receiptQuantityWarning).slice(0,300));}
  else if(t.subtotal!=null&&itemSubtotal!==null&&Math.round(t.subtotal*100)!==Math.round(itemSubtotal*100))warnings.push("Edited item subtotal differs from the extracted receipt subtotal.");
  if(t.total==null||t.tax==null||t.subtotal==null)warnings.push("Printed totals or tax are incomplete.");
  else if(Math.round(t.total*100)!==["subtotal","shipping","discount","tax","giftCard"].reduce((sum,k)=>sum+Math.round((t[k]??0)*100),0))warnings.push("Extracted receipt amounts do not reconcile.");
 }
 if((draft.receiptSource||String(draft.receiptText||"").trim())&&!t)warnings.push("No reconciled receipt totals extracted; verify against the original.");
 return {errors,warnings,itemSubtotal};
}
function receive(order,inventory,amounts,now=new Date().toISOString()){
 if(!order||!["Ordered","Partially received"].includes(order.status))throw Error("Order is not open for receiving.");
 const next=clone(order),stock=clone(inventory),changed=[];
 for(const line of next.lines){
  const requested=amounts[line.id];if(requested==null||requested==="")continue;
  const n=Number(requested),remaining=Number(line.quantity)-Number(line.receivedQuantity||0);
  if(!Number.isFinite(n)||n<0||n>remaining)throw Error("Invalid receive quantity for "+line.description);
  if(!n)continue;
  let part=line.inventoryId?stock.find(p=>same(p.id,line.inventoryId)):null;
  if(line.inventoryId&&!part)throw Error("Linked stock item no longer exists: "+line.description);
  if(part?.componentConversion)throw Error("This set has been split; use a new stock record for incoming sets.");
  if(part&&(part.vehicleCompatibility||"Not verified")!==line.vehicleCompatibility)throw Error("Stock compatibility differs for "+line.description);
  if(part&&line.barcode&&part.barcode&&part.barcode!==line.barcode)throw Error("Stock barcode differs for "+line.description);
  if(part&&((pn(line.partNumber)&&pn(part.partNumber)!==pn(line.partNumber))||norm(part.unit||"each")!==norm(line.unit)))throw Error("Stock identity or unit differs for "+line.description);
  if(!part&&line.barcode){const matches=stock.filter(p=>!p.componentConversion&&p.barcode===line.barcode);if(matches.length>1)throw Error("Ambiguous stock barcode.");if(matches.length===1){part=matches[0];if((part.vehicleCompatibility||"Not verified")!==line.vehicleCompatibility||norm(part.unit||"each")!==norm(line.unit)||(pn(line.partNumber)&&pn(part.partNumber)!==pn(line.partNumber)))throw Error("Barcode match differs in fitment, unit or part number.");}}
  if(!part){
   const matches=stock.filter(p=>!p.componentConversion&&pn(line.partNumber)&&pn(p.partNumber)===pn(line.partNumber)&&p.vehicleCompatibility===line.vehicleCompatibility&&norm(p.unit||"each")===norm(line.unit));
   if(matches.length>1)throw Error("Multiple exact stock matches. Select the correct inventory record before receiving.");
   if(matches.length===1)part=matches[0];
  }
  if(!part){part={id:"receipt-"+order.id+"-"+line.id,description:line.description,...(line.displayDescription?{displayDescription:line.displayDescription,subdescription:line.subdescription||""}:{}),partNumber:line.partNumber,vendor:order.vendor,quantity:0,reservedQuantity:0,unitCost:line.unitCost,unit:line.unit,vehicleCompatibility:line.vehicleCompatibility};if(stock.some(p=>same(p.id,part.id)))throw Error("Duplicate receipt stock identity.");stock.push(part);}
  if(line.barcode){if(part.barcode&&part.barcode!==line.barcode)throw Error("Stock barcode differs.");if(stock.some(p=>p!==part&&p.barcode===line.barcode))throw Error("Barcode already assigned to other stock.");part.barcode=line.barcode;}
  const before=Number(part.quantity)||0;
  part.unitCost=(before*Number(part.unitCost||0)+n*line.unitCost)/(before+n);
  part.quantity=before+n;line.inventoryId=part.id;line.receivedQuantity=Number(line.receivedQuantity||0)+n;
  changed.push({lineId:line.id,itemId:part.id,quantity:n});
 }
 if(!changed.length)throw Error("Enter a quantity actually received.");
 next.status=next.lines.every(l=>Number(l.receivedQuantity)>=Number(l.quantity))?"Received":"Partially received";
 next.receipts=[...(next.receipts||[]),{timestamp:now,lines:changed}];
 return {order:next,inventory:stock,changed};
}
/* Read-only sourcing quotes. Numbers are observed/entered, never inferred from stock or old orders. */
function sourcingPartKey(context){return JSON.stringify([1,String(context?.vehicleId||""),String(context?.scope||""),String(context?.name||""),[...new Set((context?.numbers||[]).map(n=>String(n).trim()).filter(Boolean))].sort(),context?.required??null,String(context?.unit||"each")]);}
function sourcingMerchantUrl(raw){try{const u=new URL(String(raw||"").trim());if(u.protocol!=="https:"||u.username||u.password||u.port||u.href.length>1500||!u.hostname.includes(".")||/^\d|^\[|\.local$|\.internal$/.test(u.hostname)||/\/(?:account|login|signin|orders?|cart|checkout|admin)(?:\/|$)/i.test(u.pathname))return "";u.hash="";for(const k of [...u.searchParams.keys()])if(!["productId","partNumber","pn","pk","cc","id","sku","pid"].includes(k))u.searchParams.delete(k);return u.href;}catch{return "";}}
const sourcingMoney=value=>{if(value==null||String(value).trim()==="")return null;const v=String(value).trim();if(!/^\d{1,7}(?:\.\d{1,2})?$/.test(v))throw Error("Enter a nonnegative USD amount with up to two decimals.");return Math.round(Number(v)*100)/100;};
function amazonSourcingListing(draft,url,vendor){
 if(vendor.toLowerCase()!=="amazon"||!draft.amazonListing?.asin)return null;
 const a=draft.amazonListing,asin=String(a.asin).toUpperCase();
 if(!/^[A-Z0-9]{10}$/.test(asin)||url!=="https://www.amazon.com/dp/"+asin||a.sourceUrl!==url)throw Error("Amazon listing ASIN differs from the reviewed product link.");
 const fields=["title","titleProvenance","description","brand","manufacturer","partNumber","manufacturerPartNumber","modelNumber","oemPartNumber","position","weight","dimensions","upc","unitCount","packQuantity","numberOfPacks","numberOfItems","includedComponents","manufacturerWarranty","listingRank","listingReviews"];
 const row={asin,sourceUrl:url,provenance:a.provenance==="Owner-copied listing details — unverified"?"Owner-copied listing details — unverified":"URL wording only — unverified"};
 for(const key of fields){const value=String(a[key]??"").trim();if(!value)continue;const max=["description","oemPartNumber","manufacturerWarranty","listingRank","listingReviews"].includes(key)?1500:250;if(value.length>max)throw Error("Review listing field length: "+key);if(["packQuantity","numberOfPacks","numberOfItems"].includes(key)&&!/^([1-9]\d{0,4})$/.test(value))throw Error("Enter the copied count as a positive whole number.");row[key]=value;}
 return row;
}
function sourcingQuote(draft,context,at=new Date().toISOString()){
 const vendor=String(draft?.vendor||"").trim().slice(0,100),url=sourcingMerchantUrl(draft?.url),partNumber=String(draft?.partNumber||"").trim().slice(0,120),numbers=(context?.numbers||[]).map(n=>String(n).trim().toUpperCase()),quantity=Number(draft?.quantity),needed=context?.needed;
 if(!vendor||!url||!partNumber)throw Error("Enter the retailer, public product link and exact part number.");
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>10000)throw Error("Enter the quoted quantity (whole units).");
 if(!draft.fitmentConfirmed||!draft.unitConfirmed)throw Error("Confirm exact vehicle fitment and price per required unit before saving this quote.");
 if(numbers.length&&!numbers.includes(partNumber.toUpperCase()))throw Error("Part number differs from the current candidate/requirement. Review fitment first; do not substitute silently.");
 if(!numbers.length)throw Error("Establish the exact required part number before comparing offers.");
 
 if(draft?.sellUnit!=null&&!["each","pack"].includes(draft.sellUnit))throw Error("Review the retailer sell unit.");
 const sellUnit=draft?.sellUnit==="pack"?"pack":"each";
 const unitsPerPack=sellUnit==="pack"?Number(draft.unitsPerPack):1;
 if(sellUnit==="pack"&&(!draft.packConversionConfirmed||!Number.isSafeInteger(unitsPerPack)||unitsPerPack<2||unitsPerPack>10000||!["each","ea","piece","pieces"].includes(String(context?.unit||"each").trim().toLowerCase())))throw Error("Confirm the retailer package count and required each-unit conversion independently.");
 const coverage=quantity*unitsPerPack;
 if(!Number.isSafeInteger(coverage)||coverage>100000)throw Error("Quoted quantity conversion exceeds the supported limit.");
 if(sellUnit==="each"&&needed!=null&&quantity!==needed)throw Error("Quote must cover the current missing quantity; review the shortage first.");
 const amazonListing=amazonSourcingListing(draft,url,vendor),listingNumber=String(amazonListing?.partNumber||amazonListing?.manufacturerPartNumber||"").toUpperCase();if(listingNumber&&listingNumber!==partNumber.toUpperCase()&&!draft.listingIdentityConfirmed)throw Error("Listing identifier differs from the required part number. Confirm the exact cross-reference independently before saving.");
 const unitPrice=sourcingMoney(draft.unitPrice),shipping=sourcingMoney(draft.shipping),tax=sourcingMoney(draft.tax);

 const availability=["in-stock","limited","backorder","out-of-stock","unknown"].includes(draft.availability)?draft.availability:"unknown",method=["delivery","pickup","unknown"].includes(draft.method)?draft.method:"unknown",eta=String(draft.eta||"");
 if(eta&&(!/^\d{4}-\d{2}-\d{2}$/.test(eta)||!Number.isFinite(Date.parse(eta+"T00:00:00Z"))||new Date(eta+"T00:00:00Z").toISOString().slice(0,10)!==eta))throw Error("Enter a verified arrival or pickup date, or leave unknown.");
 const availableQuantity=String(draft.availableQuantity??"").trim()===""?null:Number(draft.availableQuantity);
 if(availableQuantity!==null&&(!Number.isSafeInteger(availableQuantity)||availableQuantity<0||availableQuantity>100000))throw Error("Enter observed available quantity, or leave unknown.");
 const subtotal=unitPrice===null?null:Math.round(quantity*unitPrice*100)/100,total=subtotal===null||shipping===null||tax===null?null:Math.round((subtotal+shipping+tax)*100)/100;
 return {id:String(draft.id||"").trim().slice(0,100)||null,key:sourcingPartKey(context),vendor,url,partNumber,quantity,unitPrice,shipping,tax,subtotal,total,availability,availableQuantity,method,eta:eta||null,observedAt:at,fitmentConfirmed:true,unitConfirmed:true,...(sellUnit==="pack"?{sellUnit,unitsPerPack,packConversionConfirmed:true,coverage,availableCoverage:availableQuantity===null?null:availableQuantity*unitsPerPack}:{}),source:draft.source==="public-product-listing"?"public-product-listing":"owner-observed-merchant-quote",...(amazonListing?{amazonListing,listingIdentityConfirmed:!!draft.listingIdentityConfirmed}: {})};
}
// Allocate a reviewed pack's exact merchandise cents between the linked need and unallocated surplus.
function sourcingPackAllocations(packCount,unitsPerPack,pricePerPack,jobQuantity){
 const n=Number(packCount),u=Number(unitsPerPack),price=Number(pricePerPack),job=Number(jobQuantity),coverage=n*u;
 if(!Number.isSafeInteger(n)||n<1||!Number.isSafeInteger(u)||u<2||!Number.isSafeInteger(coverage)||coverage>100000||!Number.isSafeInteger(job)||job<1||job>coverage||pricePerPack===""||pricePerPack==null||!Number.isFinite(price)||price<0||Math.abs(price*100-Math.round(price*100))>1e-6)throw Error("Review package count, price and actual required quantity.");
 const cents=Math.round(price*100)*n;if(!Number.isSafeInteger(cents))throw Error("Package amount exceeds supported limit.");
 const jobCents=Number((2n*BigInt(cents)*BigInt(job)+BigInt(coverage))/(2n*BigInt(coverage))),extra=coverage-job;
 return [{role:"job",quantity:job,allocatedCents:jobCents,unitCost:jobCents/(100*job)},...(extra?[{role:"surplus",quantity:extra,allocatedCents:cents-jobCents,unitCost:(cents-jobCents)/(100*extra)}]:[])];
}
function rankSourcingOffers(rows,context,now=Date.now()){
 const key=sourcingPartKey(context),needed=context?.needed,offers=[];
 for(const raw of Array.isArray(rows)?rows:[]){if(raw?.key!==key||!raw.fitmentConfirmed||!raw.unitConfirmed||!sourcingMerchantUrl(raw.url)||typeof raw.id!=="string"||!Number.isFinite(Date.parse(raw.observedAt)))continue;
  try{const row=sourcingQuote(raw,{...context,needed:null},raw.observedAt);if(!row.id)continue;const coverage=row.sellUnit==="pack"?row.coverage:row.quantity,availableCoverage=row.sellUnit==="pack"?row.availableCoverage:row.availableQuantity,quantityMatch=!!needed&&coverage===needed,fullCoverage=Number.isSafeInteger(needed)&&needed>0&&(quantityMatch||row.sellUnit==="pack"&&coverage>=needed),surplus=fullCoverage?Math.max(0,coverage-needed):0;const age=now-Date.parse(row.observedAt),fresh=age>=0&&age<=24*60*60*1000,available=["in-stock","limited"].includes(row.availability)&&row.availableQuantity!==null&&row.availableQuantity>=row.quantity;
   const validEta=row.eta&&Date.parse(row.eta+"T23:59:59Z")>=now&&row.method!=="unknown";
   offers.push({...row,coverage,availableCoverage,fresh,available,validEta:!!validEta,quantityMatch,fullCoverage,surplus,comparable:fresh&&available&&fullCoverage});
  }catch{}
 }
 const cost=offers.filter(o=>o.comparable&&o.total!==null).sort((a,b)=>a.total-b.total||a.vendor.localeCompare(b.vendor));
 const fastest=offers.filter(o=>o.comparable&&o.validEta).sort((a,b)=>a.eta.localeCompare(b.eta)||a.vendor.localeCompare(b.vendor));
 // Equal dates are tied (no invented time-of-day); both labels only among verified quotes.
 return {offers,bestCostIds:cost.length?cost.filter(o=>o.total===cost[0].total).map(o=>o.id):[],fastestIds:fastest.length?fastest.filter(o=>o.eta===fastest[0].eta).map(o=>o.id):[]};
}
const api={sourcingPartKey,sourcingMerchantUrl,sourcingQuote,rankSourcingOffers,sourcingPackAllocations,reconcileInvoiceSelection,recoverMissingStock,labelFields,planDescriptionRefresh,applyDescriptionRefresh,parseRows,validateDraft,reviewDraft,receiptSearchText,findDuplicateOrder,removableOrder,receive};root.MotorNotePurchasing=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
