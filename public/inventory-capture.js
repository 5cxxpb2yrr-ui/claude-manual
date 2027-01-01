/* Local receipt and barcode intake. No remote uploads or automatic stock changes. */
(function(root){
"use strict";
function barcode(value){
 const s=String(value??"").trim();
 if(!s||s.length>128||/[\x00-\x1f\x7f]/.test(s))throw Error("Enter a valid barcode value.");
 return s;
}
function validGTIN(value){
 const s=String(value??"").trim();
 if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(s))return false;
 let sum=0;for(let i=s.length-2,j=0;i>=0;i--,j++)sum+=Number(s[i])*(j%2===0?3:1);
 return (10-sum%10)%10===Number(s.at(-1));
}
function barcodeKey(value){const s=String(value??"").trim();return validGTIN(s)?s.padStart(14,"0"):s;}
function itemBarcodes(p){return [p.barcode,...(Array.isArray(p.barcodes)?p.barcodes:[])].map(barcodeKey).filter(Boolean);}
function matches(value,inventory=[]){const code=barcodeKey(barcode(value));return inventory.filter(p=>itemBarcodes(p).includes(code));}
// Conservative classification of product titles, not vehicle fitment or quantity.
function classifyProduct(product={}){
 const title=String(product.title||product.description||"").toLowerCase(),category=String(product.category||"").toLowerCase(),s=title+" "+category;
 const rules=[
 ["washer-fluid",/\b(?:windshield |windscreen )?washer fluid\b/],
 ["engine-oil",/\b(?:motor oil|engine oil)\b/],
 ["brake-fluid",/\bbrake fluid\b/],
 ["coolant",/\b(?:antifreeze|engine coolant|radiator coolant)\b/],
 ["transmission-fluid",/\b(?:automatic |manual )?transmission fluid\b|\bcvt fluid\b/],
 ["gear-oil",/\b(?:gear oil|differential fluid)\b/],
 ["power-steering-fluid",/\bpower steering fluid\b/],
 ["shop-rags",/\b(?:shop towels?|shop rags?|mechanic.s wipes)\b/],
 ["cleaner",/\b(?:brake cleaner|parts cleaner|degreaser)\b/],
 ["grease",/\b(?:lubricating grease|bearing grease|silicone grease|lithium grease)\b/]
 ];
 // Tools, replacement parts, additives and kits do not establish bulk consumables.
 const excluded=/\b(?:filter|pump|reservoir|cap|sensor|tester|funnel|dispenser|wrench|additive|treatment|kit|hose|nozzle|motor assembly)\b/;
 const rule=!excluded.test(title)?rules.find(([,re])=>re.test(s)):null;
 return {inventoryClass:rule?"consumable":"unclassified",consumableCategory:rule?.[0]||"",packageSizeLabel:String(product.size||product.packageSizeLabel||"").trim().slice(0,120)};
}
const productIdentityText=s=>String(s??"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const identityNumber=s=>String(s??"").toUpperCase().replace(/[^A-Z0-9]/g,"");
function variantKey(s){return [...String(s||"").toUpperCase().matchAll(/\b(?:\d{1,2}W\s*[- ]?\s*\d{2}|DOT\s*[345](?:\.1)?|DEXRON\s*[IVX]+|ATF\s*[- ]?\s*WS)\b/g)].map(m=>m[0].replace(/[^A-Z0-9]/g,"")).sort().join("|");}
// Package measurements are reference metadata. No stock or ledger unit conversion.
const volumeMl={ml:1,l:1000,"fl oz":29.5735295625,qt:946.352946,gal:3785.411784};
function parsePackageMeasure(value){
 const s=String(value??"").trim().toLowerCase();
 if(!s||s.length>160||/\b(?:imperial|uk|case|pack|bundle|set|each|per|multipack)\b|[×*]|\d\s*x\s*\d/i.test(s))return null;
 const matches=[...s.matchAll(/(?:^|[^\w.])(\d+(?:\.\d+)?)\s*(?:us\s*)?(fl\.?\s*oz\.?|fluid ounces?|quarts?|qts?\.?|gallons?|gal\.?|lit(?:er|re)s?|l|ml)\b/g)];
 if(!matches.length)return null;
 const measures=matches.map(m=>{const raw=m[2],unit=/^fl|^fluid/.test(raw)?"fl oz":/^q/.test(raw)?"qt":/^gal/.test(raw)?"gal":raw==="ml"?"ml":"l";return {amount:Number(m[1]),unit};});
 if(measures.some(m=>!Number.isFinite(m.amount)||m.amount<=0||m.amount*volumeMl[m.unit]>1e7))return null;
 const first=measures[0],ml=first.amount*volumeMl[first.unit];
 if(measures.some(m=>Math.abs(m.amount*volumeMl[m.unit]-ml)/ml>0.03))return null;
 return measures.find(m=>["qt","gal","fl oz"].includes(m.unit))||first;
}
function validatePackageMeasure(amount,unit){
 const n=Number(amount);if(amount==null||String(amount).trim()===""||!Object.hasOwn(volumeMl,unit)||!Number.isFinite(n)||n<=0||n*volumeMl[unit]>1e7)throw Error("Enter a positive package volume and supported unit.");
 return {amount:n,unit,basis:"one-stock-unit",confirmed:true};
}
function nominalPackageVolume(part,available=part?.quantity,unit="qt"){
 const m=part?.packageMeasure;
 if(!m||m.confirmed!==true||m.basis!=="one-stock-unit"||!Object.hasOwn(volumeMl,unit)||part.componentConversion||part.manualArchive)return null;
 if(!["each","container","jug","bottle","can","pack","case"].includes(String(part.unit||"each").toLowerCase()))return null;
 if(available==null||String(available).trim()===""||!Number.isFinite(Number(available))||Number(available)<0)return null;
 try{const v=validatePackageMeasure(m.amount,m.unit);return {amount:Math.round(Number(available)*v.amount*volumeMl[v.unit]/volumeMl[unit]*1000)/1000,unit};}catch{return null;}
}
// A measured stocktake is evidence, not a consumption transaction. Tie it to
// the stock balance, package identity and most recent canonical ledger entry.
function volumeObservationBasis(part,ledger=[],reserved=part?.reservedQuantity??0){
 const capacity=nominalPackageVolume(part,1,"ml"),count=Number(part?.quantity),held=Number(reserved);
 if(!capacity||part.inventoryClass!=="consumable"||part.id==null||!Number.isSafeInteger(count)||count<0||!Number.isFinite(held)||held<0||held>count)return null;
 const m=part.packageMeasure;
 const entries=ledger.filter(e=>String(e.itemId)===String(part.id));
 const last=entries[entries.length-1];
 return {itemId:String(part.id),count,reserved:held,capacityMl:m.amount*volumeMl[m.unit],stockUnit:String(part.unit||"each").toLowerCase(),partNumber:String(part.partNumber||""),description:String(part.description||""),barcode:String(part.barcode||""),ledgerId:last?.id??null};
}
function measureRemainingVolume(part,ledger,reserved,input,now=new Date().toISOString()){
 const basis=volumeObservationBasis(part,ledger,reserved);
 if(!basis||!input||JSON.stringify(input.basis)!==JSON.stringify(basis))throw Error("Stock, reservation or package details changed. Reopen the volume count.");
 if(input.confirmed!==true||!Object.hasOwn(volumeMl,input.unit))throw Error("Confirm the measured remaining volume and unit.");
 const full=Number(input.fullCount),partial=Number(input.openVolume),open=basis.count-full;
 if(input.fullCount==null||String(input.fullCount).trim()===""||input.openVolume==null||String(input.openVolume).trim()===""||!Number.isSafeInteger(full)||full<0||full>basis.count||!Number.isFinite(partial)||partial<0)throw Error("Enter a valid full-package count and measured open-package volume.");
 const openMl=partial*volumeMl[input.unit];
 if(openMl>open*basis.capacityMl+1e-6)throw Error("Measured open volume exceeds the capacity of the remaining packages.");
 if(!Number.isFinite(Date.parse(now)))throw Error("Invalid observation timestamp.");
 return {basis,fullCount:full,openVolume:partial,unit:input.unit,observedAt:now};
}
function measuredVolumeStatus(part,ledger=[],reserved=part?.reservedQuantity??0,unit="qt"){
 const observation=part?.volumeObservation;if(!observation)return {status:"unmeasured"};
 const basis=volumeObservationBasis(part,ledger,reserved);
 if(!basis||JSON.stringify(basis)!==JSON.stringify(observation.basis)||!Object.hasOwn(volumeMl,unit))return {status:"stale",observedAt:observation.observedAt};
 try{
  measureRemainingVolume(part,ledger,reserved,{...observation,confirmed:true},observation.observedAt);
  const total=observation.fullCount*basis.capacityMl+observation.openVolume*volumeMl[observation.unit];
  // Without container-level reservation assignments, subtract full capacity
  // for every held package. This is a lower bound, not an exact allocation.
  const available=Math.max(0,total-basis.reserved*basis.capacityMl);
  const convert=v=>Math.round(v/volumeMl[unit]*1000)/1000;
  return {status:"measured",observedAt:observation.observedAt,total:convert(total),unreservedMinimum:convert(available),unit,fullCount:observation.fullCount,openCount:basis.count-observation.fullCount};
 }catch{return {status:"stale",observedAt:observation.observedAt};}
}
// Measured use keeps whole-package stock counts separate from actual remaining fluid.
function measuredFluidUse(part,ledger,reserved,input,now=new Date().toISOString()){
 const basis=volumeObservationBasis(part,ledger,reserved),obs=part?.volumeObservation;
 if(!basis||!obs||JSON.stringify(basis)!==JSON.stringify(obs.basis)||JSON.stringify(basis)!==JSON.stringify(input?.basis)||JSON.stringify(obs)!==JSON.stringify(input?.observation))throw Error("Measured stock changed. Record a fresh fluid stocktake.");
 if(basis.reserved!==0)throw Error("Resolve all reservations before measured fluid use.");
 measureRemainingVolume(part,ledger,reserved,{...obs,confirmed:true},obs.observedAt);
 if(input.confirmed!==true||!Object.hasOwn(volumeMl,input.unit)||!Number.isFinite(Date.parse(now)))throw Error("Confirm actual usage and volume unit.");
 const nonblank=v=>v!=null&&String(v).trim()!=="";
 const used=Number(input.quantity),empty=Number(input.emptiedCount),full=Number(input.fullCount),count=basis.count-empty;
 if(![input.quantity,input.emptiedCount,input.fullCount].every(nonblank)||!Number.isFinite(used)||used<=0||!Number.isSafeInteger(empty)||empty<0||empty>basis.count||!Number.isSafeInteger(full)||full<0||full>count||full>obs.fullCount)throw Error("Enter actual volume, emptied stock units and remaining full stock units.");
 const total=obs.fullCount*basis.capacityMl+obs.openVolume*volumeMl[obs.unit],usedMl=used*volumeMl[input.unit],remaining=total-usedMl,openCount=count-full,openMl=remaining-full*basis.capacityMl,tolerance=1e-6;
 if(remaining< -tolerance||openMl< -tolerance||openMl>openCount*basis.capacityMl+tolerance||(!openCount&&Math.abs(openMl)>tolerance)||(openCount>0&&openMl<=tolerance))throw Error("Remaining volume does not agree with the reported full and emptied stock units.");
 // Do not infer volume from empty containers. The physical count changes only when explicitly removed.
 return {quantity:count,fullCount:full,openVolume:Math.max(0,openMl)/volumeMl[input.unit],unit:input.unit,observedAt:now,usedVolume:used,emptiedCount:empty,remainingVolume:Math.max(0,remaining)/volumeMl[input.unit]};
}
function packageVolume(s){
 const m=String(s||"").toLowerCase().match(/(?:^|\s)(\d+(?:\.\d+)?)\s*(us\s*)?(fl\.?\s*oz|fluid ounces?|quarts?|qts?|gallons?|gal|lit(?:er|re)s?|l|ml)\b/);
 if(!m)return null;const n=Number(m[1]),u=m[3];return n*(/^fl|^fluid/.test(u)?0.0295735296:/^q/.test(u)?0.946352946:/^gal/.test(u)?3.785411784:u==="ml"?0.001:1);
}
function legacyBarcodeCandidates(code,product,inventory=[]){
 const key=barcodeKey(barcode(code)),mpn=identityNumber(product.model||product.partNumber||product.manufacturerPartNumber),brand=identityNumber(product.brand||product.manufacturer);
 const title=productIdentityText(product.title||product.description),classify=classifyProduct(product),pv=variantKey(product.title||product.description),volume=packageVolume(product.size||product.packageSizeLabel)||packageVolume(product.title||product.description);
 const tokens=new Set(title.split(" ").filter(t=>t.length>2&&!["the","and","for","with"].includes(t)));
 const out=[];
 for(const p of inventory){
  if(!p||p.id==null||p.componentConversion||p.componentSource||p.manualArchive)continue;
  const barcodes=itemBarcodes(p),pn=identityNumber(p.partNumber),pb=identityNumber(p.brand||p.productSpec?.brand||p.barcodeProductSpec?.brand||p.manufacturer||p.productSpec?.manufacturer),desc=productIdentityText(p.description);
  const numberMatch=!!mpn&&mpn===pn,brandMatch=!!brand&&brand===pb,descriptionMatch=!!title&&title===desc;
  const words=new Set(desc.split(" ").filter(t=>t.length>2&&!["the","and","for","with"].includes(t)));
  const overlap=[...tokens].filter(t=>words.has(t)).length,similarity=overlap/Math.max(tokens.size,words.size,1);
  if(!numberMatch&&!descriptionMatch&&!(overlap>=3&&similarity>=0.55))continue;
  const conflicts=[];
  if(barcodes.length&&!barcodes.includes(key))conflicts.push("Different recorded barcode");
  if(mpn&&pn&&mpn!==pn)conflicts.push("Different manufacturer number");
  if(brand&&pb&&brand!==pb)conflicts.push("Different brand");
  const iv=variantKey(p.description),ivol=packageVolume(p.packageSizeLabel||p.barcodeProductSpec?.size)||packageVolume(p.description);
  if(pv&&iv&&pv!==iv)conflicts.push("Different product specification");
  if(volume&&ivol&&Math.abs(volume-ivol)/Math.max(volume,ivol)>0.03)conflicts.push("Different package size");
  if(classify.inventoryClass==="consumable"&&p.inventoryClass&&p.inventoryClass!=="unclassified"&&p.inventoryClass!=="consumable")conflicts.push("Different inventory classification");
  const evidence=numberMatch?(brandMatch?"Manufacturer number + brand":"Manufacturer number; brand unconfirmed"):descriptionMatch?"Exact description; verify packaging":"Similar description; verify identity";
  out.push({id:String(p.id),description:p.description||"Inventory item",partNumber:p.partNumber||"",quantity:Number(p.quantity)||0,unit:p.unit||"each",vehicleCompatibility:p.vehicleCompatibility||"Not verified",evidence,conflicts,eligible:!conflicts.length,rank:numberMatch?(brandMatch?4:3):descriptionMatch?2:1});
 }
 return out.sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.rank-a.rank||a.description.localeCompare(b.description)).slice(0,12);
}
// Parse only explicitly labeled owner-copied product fields; never infer identity from arbitrary numbers.
function copiedBarcodeFields(text){
 const fields={},aliases={"upc":"code","upc code":"code","barcode":"code","gtin":"code","ean":"code","product name":"title","product title":"title","title":"title","brand":"brand","brand name":"brand","manufacturer":"brand","model":"model","model number":"model","manufacturer part number":"model","mpn":"model","size":"size","package size":"size","quantity":"size","description":"description"};
 for(const line of String(text||"").slice(0,20000).split(/\r?\n/)){const match=/^\s*([^:\t]{1,50})\s*[:\t]\s*(.+)$/.exec(line);if(!match)continue;const key=aliases[match[1].trim().toLowerCase()];if(key&&!fields[key])fields[key]=match[2].trim().slice(0,key==="description"?1000:250);}
 return fields;
}
function reviewedCopiedBarcodeCandidate(code,draft){
 const clean=(v,n=250)=>String(v||"").replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,n),actual=clean(draft?.code,20);
 if(!validGTIN(code)||!validGTIN(actual)||String(code).padStart(14,"0")!==actual.padStart(14,"0"))throw Error("The copied or label barcode must match the detected UPC/GTIN exactly.");
 if(!draft?.confirmed)throw Error("Confirm the source lists this exact barcode and matches the physical package.");
 const title=clean(draft.title);if(!title)throw Error("Enter the product name from the source.");
 let sourceUrl="";if(draft.url){try{const u=new URL(String(draft.url).trim());if(u.protocol!=="https:"||u.username||u.password||u.port||!u.hostname.includes(".")||/^\d|^\[|\.local$|\.internal$/i.test(u.hostname))throw Error();u.hash="";sourceUrl=u.href.slice(0,2000);}catch{throw Error("Enter a public HTTPS product source link, or leave blank for a physical label.");}}
 return {title,brand:clean(draft.brand,100),model:validGTIN(String(draft.model||"").trim())?"":clean(draft.model,100),size:clean(draft.size,120),description:clean(draft.description,1000),category:"",color:"",imageUrl:"",sourceUrl};
}
function reviewedBarcodeSpec(code,product,source){
 const clipped=(s,n)=>String(s??"").trim().slice(0,n);
 const httpsUrl=(value,photo=false)=>{if(typeof value!=="string"||value.length>2000)return "";try{const u=new URL(value),host=u.hostname.toLowerCase();if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash)return "";if(photo&&(!["m.media-amazon.com","images-na.ssl-images-amazon.com","images.costco-static.com","costco.scene7.com","i5.walmartimages.com","i.ebayimg.com","images.upcitemdb.com","images.barcodelookup.com","images.openfoodfacts.org","accesoriosmolina.com.mx"].includes(host)||(!/\.(?:jpe?g|png|webp|avif)$/i.test(u.pathname)&&host!=="costco.scene7.com")))return "";return u.href;}catch{return "";}};
 return {barcode:barcode(code),title:clipped(product.title,250),brand:clipped(product.brand,100),model:clipped(product.model,100),size:clipped(product.size,120),category:clipped(product.category,150),source:clipped(source,150),reviewedAt:new Date().toISOString(),description:clipped(product.description,4000),color:clipped(product.color,120),manufacturer:clipped(product.manufacturer,150),imageUrl:httpsUrl(product.imageUrl,true),sourceUrl:httpsUrl(product.sourceUrl)};
}
function linkLegacyBarcode(inventory,id,code,product,source,{classification=false}={}){
 if(!validGTIN(code))throw Error("Invalid public product barcode.");
 const all=matches(code,inventory);
 if(all.some(p=>String(p.id)!==String(id)))throw Error("Barcode already belongs to another record.");
 const candidate=legacyBarcodeCandidates(code,product,inventory).find(c=>c.id===String(id));
 if(!candidate||!candidate.eligible)throw Error("Product identity conflicts or inventory match changed. Review again.");
 const current=inventory.find(p=>String(p.id)===String(id));
 if(!current)throw Error("Inventory record no longer exists.");
 const classificationFields=classifyProduct(product);
 const classified=classification&&classificationFields.inventoryClass==="consumable"?{inventoryClass:current.inventoryClass&&current.inventoryClass!=="unclassified"?current.inventoryClass:classificationFields.inventoryClass,consumableCategory:current.consumableCategory||classificationFields.consumableCategory,packageSizeLabel:current.packageSizeLabel||classificationFields.packageSizeLabel}:{};
 return inventory.map(p=>p===current?{...p,...classified,barcode:p.barcode||barcode(code),barcodeProductSpec:reviewedBarcodeSpec(code,product,source)}:p);
}

function applyBarcode(value,line,inventory=[]){
 const code=barcode(value),found=matches(code,inventory);
 if(found.length>1)throw Error("Barcode matches multiple stock records. Resolve the duplicate before linking.");
 if(!found.length)return {...line,barcode:code,inventoryId:""};
 const p=found[0];return {...line,barcode:code,inventoryId:String(p.id),description:p.description||line.description,partNumber:p.partNumber||"",unit:p.unit||"each",vehicleCompatibility:p.vehicleCompatibility||"Not verified"};
}
async function receiptFile(file,{maxBytes=2*1024*1024}={}){
 if(!file||!Number.isFinite(file.size)||file.size<=0)throw Error("The selected file is empty or unreadable. Choose it again.");
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>15*1024*1024)throw Error("Invalid document size limit.");
 if(file.size>maxBytes)throw Error("Selected file is "+(file.size/1048576).toFixed(1)+" MB; limit is "+(maxBytes/1048576)+" MB. Split the PDF or choose a smaller file.");
 const allowed=["application/pdf","image/jpeg","image/png","image/webp","image/heic","image/heif","text/plain","text/csv","text/tab-separated-values"];
 const ext={pdf:"application/pdf",jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",webp:"image/webp",heic:"image/heic",heif:"image/heif",txt:"text/plain",csv:"text/csv",tsv:"text/tab-separated-values"};
 const type=file.type&&file.type!=="application/octet-stream"?file.type:ext[String(file.name).split(".").pop().toLowerCase()];
 if(!allowed.includes(type))throw Error("Unsupported receipt format.");
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(bytes.length!==file.size)throw Error("Receipt file could not be read completely.");
 if(!root.crypto?.subtle)throw Error("Secure receipt hashing is unavailable in this browser.");
 const hash=Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {name:String(file.name||"receipt"),type,size:bytes.length,sha256:hash,base64:root.btoa(binary)};
}
function duplicateReceipt(receipt,orders=[]){return !!receipt?.sha256&&orders.some(o=>o.receiptSource?.sha256===receipt.sha256);}
// Product photos often contain a small retail code near an edge or a corner.
// Overlapping scans preserve quiet zones and keep memory bounded on mobile Safari.
function barcodePhotoRegions(){
 return [[.43,.43,.57,.57],[0,.43,.57,.57],[.43,0,.57,.57],[0,0,.57,.57],[.18,.18,.64,.64],[0,.30,1,.70],[0,0,1,1]];
}
async function scanImage(file,{preferGTIN=false}={}){
 if(!file||file.size<=0||file.size>15*1048576||!String(file.type||"").startsWith("image/"))throw Error("Choose a readable barcode photo up to 15 MB.");
 const native=typeof root.BarcodeDetector==="function"?(()=>{try{return new root.BarcodeDetector();}catch{return null;}})():null;
 const z=root.ZXing,values=new Map();
 const add=code=>{if(!code)return;const v=barcode(code),key=barcodeKey(v);if(!values.has(key))values.set(key,preferGTIN&&validGTIN(v)&&v.length===13&&v.startsWith("0")?v.slice(1):v);};
 const pick=(final=false)=>{
  const all=[...values.values()],gtins=all.filter(validGTIN),eligible=preferGTIN&&gtins.length?gtins:all;
  if(eligible.length>1&&(final||!preferGTIN||gtins.length>1))throw Error("Multiple barcodes found. Capture a single label.");
  if(eligible.length===1&&(final||!preferGTIN||gtins.length))return eligible[0];
  return null;
 };
 const detect=async source=>{if(!native)return;let results=[];try{results=await native.detect(source);}catch{}for(const r of results||[])add(r.rawValue);};
 const url=root.URL.createObjectURL(file);let canvas,reader;
 try{
  const image=await new Promise((resolve,reject)=>{const img=new root.Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error("Photo could not be decoded. Try JPEG or PNG."));img.src=url;});
  const w=image.naturalWidth,h=image.naturalHeight;
  if(!w||!h||w*h>40e6)throw Error("Photo is too large. Retake a closer barcode photo.");
  await detect(image);let code=pick();if(code)return code;
  if(typeof z?.BrowserMultiFormatReader==="function"){
   reader=new z.BrowserMultiFormatReader();
   const result=await reader.decodeFromImageElement(image).catch(()=>null);if(result)add(result.getText());code=pick();if(code)return code;
  }
  if(!native&&typeof z?.MultiFormatReader!=="function")throw Error("Local barcode decoder unavailable. Enter the barcode manually.");
  canvas=root.document.createElement("canvas");
  const hints=new Map();
  if(z?.DecodeHintType)hints.set(z.DecodeHintType.TRY_HARDER,true);
  if(preferGTIN&&z?.DecodeHintType&&z?.BarcodeFormat)hints.set(z.DecodeHintType.POSSIBLE_FORMATS,[z.BarcodeFormat.UPC_A,z.BarcodeFormat.UPC_E,z.BarcodeFormat.EAN_13,z.BarcodeFormat.EAN_8]);
  const local=typeof z?.MultiFormatReader==="function"?new z.MultiFormatReader():null;
  // Overlapping regional passes enlarge small labels without exceeding the canvas budget.
  for(const [x,y,bw,bh] of barcodePhotoRegions()){
   const sw=w*bw,sh=h*bh,scale=Math.min(2,1600/Math.max(sw,sh),Math.sqrt(2400000/(sw*sh)));
   const cw=Math.max(1,Math.round(sw*scale)),ch=Math.max(1,Math.round(sh*scale));
   canvas.width=cw;canvas.height=ch;
   const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.fillStyle="#fff";ctx.fillRect(0,0,cw,ch);ctx.drawImage(image,w*x,h*y,sw,sh,0,0,cw,ch);
   await detect(canvas);
   if(local){try{add(decodeBarcodeFrame(canvas,local,hints));}catch{/* Try the next region if this decoder cannot read it. */}}
   // Inspect every region to guard against choosing one of several distinct retail barcodes.
   pick();
  }
  code=pick(true);if(code)return code;
  throw Error("No barcode found after checking the full photo and label areas. Enter the printed barcode number or try a closer photo.");
 }finally{if(canvas){canvas.width=0;canvas.height=0;}reader?.reset();root.URL.revokeObjectURL(url);}
}

// Live camera frames are decoded locally. No photos are taken or uploaded.
function decodeBarcodeFrame(canvas,reader,hints){
 const z=root.ZXing;if(!z?.RGBLuminanceSource||!z?.HybridBinarizer||!z?.BinaryBitmap)throw Error("Local barcode decoder unavailable.");
 const w=canvas.width,h=canvas.height,data=canvas.getContext("2d",{willReadFrequently:true}).getImageData(0,0,w,h).data;
 const gray=new Uint8ClampedArray(w*h);
 for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(data[j]+2*data[j+1]+data[j+2])>>2;
 try{return barcode(reader.decode(new z.BinaryBitmap(new z.HybridBinarizer(new z.RGBLuminanceSource(gray,w,h))),hints).getText());}
 catch(e){if(["NotFoundException","ChecksumException","FormatException"].some(k=>typeof z[k]==="function"&&e instanceof z[k]))return null;throw e;}
 finally{reader.reset();}
}
function startLiveBarcode(video,{onResult=()=>{},onError=()=>{},onReady=()=>{},requestStream=constraints=>root.navigator.mediaDevices.getUserMedia(constraints),decodeFrame=null}={}){
 let closed=false,stream=null,timer=null,deadline=null,track=null;
 const stop=()=>{if(closed)return;closed=true;root.clearTimeout(timer);root.clearTimeout(deadline);root.removeEventListener?.("pagehide",hidden);root.document?.removeEventListener("visibilitychange",visibility);track?.removeEventListener?.("ended",ended);if(stream)stream.getTracks().forEach(t=>t.stop());try{video.pause();video.srcObject=null;}catch{}};
 const fail=message=>{if(closed)return;stop();onError(message);};
 const hidden=()=>fail("Scanner stopped when leaving the page. Reopen it to continue.");
 const visibility=()=>{if(root.document.hidden)hidden();};
 const ended=()=>fail("Camera disconnected. Reopen the scanner or enter the barcode manually.");
 root.addEventListener?.("pagehide",hidden);root.document?.addEventListener("visibilitychange",visibility);
 deadline=root.setTimeout(()=>fail("No barcode detected within 60 seconds. Try again or use a photo."),60000);
 (async()=>{
  try{
   if(!root.ZXing?.MultiFormatReader&&!decodeFrame)throw Error("Local barcode decoder unavailable. Reload MotorNote or enter the number manually.");
   const next=await requestStream({audio:false,video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:720}}});
   if(closed){next.getTracks().forEach(t=>t.stop());return;}
   stream=next;track=stream.getVideoTracks()[0];track?.addEventListener?.("ended",ended);video.muted=true;video.playsInline=true;video.srcObject=stream;await video.play();if(closed)return;
   onReady();const canvas=root.document.createElement("canvas"),reader=decodeFrame?null:new root.ZXing.MultiFormatReader();
   const tick=()=>{
    if(closed)return;
    try{
     if(video.readyState>=2&&video.videoWidth&&video.videoHeight){
      const scale=Math.min(1,1280/video.videoWidth,960/video.videoHeight);
      canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
      let code;if(decodeFrame)code=decodeFrame(video,canvas);else{canvas.getContext("2d",{willReadFrequently:true}).drawImage(video,0,0,canvas.width,canvas.height);code=decodeBarcodeFrame(canvas,reader);}
      if(code){const value=barcode(code);stop();onResult(value);return;}
     }
     timer=root.setTimeout(tick,180);
    }catch(e){fail(e.message||"Barcode scanning failed. Try again.");}
   };
   tick();
  }catch(e){const message=e.name==="NotAllowedError"||e.name==="SecurityError"?"Camera permission denied. Allow camera access for MotorNote in Safari or use a photo.":e.name==="NotFoundError"?"No camera available. Use a photo or enter the barcode.":e.message||"Camera could not start.";fail(message);}
 })();
 return stop;
}

function parseAmazonPrintOrder(text){
 const raw=String(text||"").slice(0,50000),flat=raw.replace(/\s+/g," ").trim();
 if(!/Return or replace items:/i.test(flat)&&!(/\bOrder Summary\b/i.test(flat)&&/Sold by:/i.test(flat)&&/Supplied by:/i.test(flat)))return null;
 const order=flat.match(/Order\s*#\s*(\d{3}-\d{7}-\d{7})/i),placed=flat.match(/Order placed\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/i);
 if(!order||!placed)throw Error("Amazon order number or date missing.");
 const date=new Date(placed[1]+" UTC");if(!Number.isFinite(date.getTime()))throw Error("Check order date.");
 const cents=s=>Math.round(Number(s.replace(/[$,]/g,""))*100);
 const money=label=>{const m=flat.match(new RegExp(label+"\\s*:?\\s*(\\$[\\d,]+\\.\\d{2})","i"));return m?cents(m[1]):null;};
 const subtotal=money("Item\\(s\\) Subtotal"),shipping=money("Shipping & Handling"),tax=money("Estimated tax to be collected"),total=money("Grand Total"),beforeTax=money("Total before tax");
 const discounts=[...flat.matchAll(/(?:Your Coupon Savings|Subscribe & Save|Promotion Applied)\s*:?\s*(-\$[\d,]+\.\d{2})/gi)].map(m=>cents(m[1]));
 const discount=discounts.length?discounts.reduce((n,v)=>n+v,0):null;
 const giftMatch=flat.match(/Gift Card Amount\s*:?\s*(-\$[\d,]+\.\d{2})/i),giftCard=giftMatch?cents(giftMatch[1]):null;
 if(subtotal===null||tax===null||total===null||subtotal+(shipping??0)+(discount??0)+tax+(giftCard??0)!==total||(beforeTax!==null&&subtotal+(shipping??0)+(discount??0)!==beforeTax))throw Error("Amazon printed totals do not reconcile.");
 // Each print card terminates at its displayed price, even when several products share a shipment.
 const body=flat.slice(flat.search(/Grand Total\s*:?\s*\$[\d,]+\.\d{2}/i)).replace(/^Grand Total\s*:?\s*\$[\d,]+\.\d{2}\s*/i,"")
  // Print footers can split the URL, equals sign, and clock punctuation into separate text items.
  .replace(/https?:\/\/(?:www\.)?amazon\.com\/gp\/css\/summary\/print\.html[^\n]{0,650}?Page\s+\d+\s+of\s+\d+\s*/gi," ");
 const cards=[...body.matchAll(/(.{1,2500}?)\s+Sold by:\s*([^$]{1,400}?)\s*(?:(?:Return or replace items|Supplied by):\s*[^$]{1,180}?)\s+(\$[\d,]+\.\d{2})/gi)];
 if(!cards.length||cards.length>100||cards.length!==(body.match(/Sold by:/gi)||[]).length)throw Error("Amazon item cards could not all be identified.");
 const lines=cards.map(m=>{
  let name=m[1].trim();
  name=name.replace(/^Delivered\s+[A-Za-z]+\s+\d{1,2}\s*/i,"").replace(/^(?:Your package was left near the front door or porch\.?|Package was left in a secure location\.?)\s*/i,"");
  const qty=name.match(/^(\d{1,3})\s+(?=[A-Za-z])/);
  // The small quantity badge may appear between the seller and return text in PDF extraction.
  const tailQty=m[2].match(/\s+(\d{1,3})\s*$/);
  if(qty&&tailQty&&qty[1]!==tailQty[1])throw Error("Conflicting Amazon quantity badges.");
  const quantity=Number(qty?.[1]||tailQty?.[1]||1);
  if(qty)name=name.slice(qty[0].length).trim();
  if(!name||quantity<1||name.length>600)throw Error("Check Amazon product description or quantity.");
  const mpn=name.match(/\bWIX\s+(\d{4,}[A-Z0-9]*)\b/i);
  return {description:name,partNumber:mpn?.[1]||"",quantity,unitCost:cents(m[3])/100,unit:"each",vehicleCompatibility:"Not verified",inventoryId:"",demandKey:"",barcode:"",receiptIncluded:false,receiptQuantityExplicit:!!(qty||tailQty)};
 });
 const sum=()=>lines.reduce((n,l)=>n+Math.round(l.unitCost*100)*l.quantity,0);
 let quantityWarning="";
 if(sum()!==subtotal){
  const difference=subtotal-sum();
  const candidates=lines.filter(l=>!l.receiptQuantityExplicit&&Math.round(l.unitCost*100)>0&&difference>0&&difference%Math.round(l.unitCost*100)===0&&l.quantity+difference/Math.round(l.unitCost*100)<=99);
  if(candidates.length===1){const line=candidates[0];line.quantity+=difference/Math.round(line.unitCost*100);line.receiptQuantityInferred=true;quantityWarning="One quantity was inferred from the printed subtotal; verify it against the invoice.";}
  else quantityWarning="Item quantities do not fully reconcile. Review the printed quantity badges before selecting items.";
 }
 const receiptQuantityWarning=quantityWarning;
 return {vendor:"Amazon",orderNumber:order[1],orderedDate:date.toISOString().slice(0,10),lines,receiptSelection:true,receiptQuantityWarning,receiptTotals:{subtotal:subtotal/100,shipping:shipping===null?null:shipping/100,discount:discount===null?null:discount/100,tax:tax/100,total:total/100,...(giftCard!==null?{giftCard:giftCard/100,purchaseTotal:(total-giftCard)/100}:{})},notice:[quantityWarning,giftCard!==null?"Gift card is payment, not an item discount. Printed payable balance is separate from purchase value.":"","Select only items belonging in MotorNote. Full invoice totals are source evidence; discounts and tax are not allocated to selected items. Verify quantities, part numbers and fitment."].filter(Boolean).join(" ")};
}
// Historical Amazon print summaries omit return and tax details. Do not infer tax,
// quantities or fitment from the product title. Reconcile every displayed item.
function parseAmazonHistoricalPrintOrder(text){
 const flat=String(text||"").slice(0,50000).replace(/\s+/g," ").trim();
 const retention=/Due to data retention policies,\s*Tax information is not shown for orders older than 10 years\./i;
 if(!retention.test(flat))return null;
 const order=flat.match(/Order\s*#\s*(\d{3}-\d{7}-\d{7})/i),placed=flat.match(/Order placed\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/i);
 if(!order||!placed)throw Error("Historical Amazon order identity missing.");
 const date=new Date(placed[1]+" UTC");if(!Number.isFinite(date.getTime()))throw Error("Check historical order date.");
 const cents=s=>Math.round(Number(s.replace(/[$,]/g,""))*100);
 const money=label=>{const m=flat.match(new RegExp(label+"\\s*:?\\s*(\\$[\\d,]+\\.\\d{2})","i"));return m?cents(m[1]):null;};
 const subtotal=money("Item\\(s\\) Subtotal"),shipping=money("Shipping & Handling"),beforeTax=money("Total before tax"),total=money("Grand Total");
 if([subtotal,shipping,beforeTax,total].some(n=>!Number.isSafeInteger(n))||subtotal+shipping!==beforeTax||total<beforeTax||/Your Coupon Savings|Subscribe & Save|Promotion Applied|Estimated tax to be collected/i.test(flat))throw Error("Historical Amazon totals require manual review.");
 let body=flat.slice(flat.search(retention)).replace(retention,"").trim()
 .replace(/https?:\/\/(?:www\.)?amazon\.com\/gp\/css\/summary\/print\.html[^\n]{0,650}?Page\s+\d+\s+of\s+\d+\s*/gi," ")
 .split(/Customer Service About Amazon/i)[0].trim();
 const lines=[];let offset=0;
 const card=/(.{1,600}?)\s+(?:Sold by:\s*([^$]{1,200}?)\s+)?Supplied by:\s*([^$]{1,200}?)\s+(\$[\d,]+\.\d{2})(?=\s|$)/y;
 while(offset<body.length){
  card.lastIndex=offset;const m=card.exec(body);if(!m)throw Error("Historical Amazon item boundary requires manual review.");
  const description=m[1].trim();if(!description||/Sold by:|Supplied by:|https?:\/\/|\$[\d,]+\.\d{2}/i.test(description)||/Sold by:|Supplied by:/i.test(m[2]||"")||/Sold by:|Supplied by:/i.test(m[3]))throw Error("Ambiguous historical Amazon item.");
  const mpn=description.match(/\b(?:Autospecialty\s+(KOE\d+)|ACDelco\s+(\d+E\d+)|Wagner\s+(?:QuickStop\s+)?(Z\d+)|Raybestos\s+(H\d+)|WIX\s+(\d{4,}[A-Z0-9]*))\b/i);
  lines.push({description,partNumber:mpn?.slice(1).find(Boolean)?.toUpperCase()||"",quantity:1,unitCost:cents(m[4])/100,unit:"each",vehicleCompatibility:"Not verified",inventoryId:"",demandKey:"",barcode:"",receiptIncluded:false,receiptQuantityExplicit:false});
  offset=card.lastIndex;while(/\s/.test(body[offset]||"")&&offset<body.length)offset++;
  if(lines.length>100)throw Error("Too many historical Amazon items.");
 }
 if(!lines.length||lines.reduce((n,l)=>n+Math.round(l.unitCost*100),0)!==subtotal)throw Error("Historical Amazon item prices do not reconcile with printed subtotal; review quantities manually.");
 const receiptQuantityWarning="Displayed prices reconcile with one per row; quantities and part numbers are unverified. This historical order does not establish current stock or completed service.";
 return {vendor:"Amazon",orderNumber:order[1],orderedDate:date.toISOString().slice(0,10),lines,receiptSelection:true,receiptQuantityWarning,receiptTotals:{subtotal:subtotal/100,shipping:shipping/100,discount:null,tax:null,total:total/100},notice:receiptQuantityWarning+" Tax not shown by Amazon. Select only relevant items; invoice totals are source evidence."};
}

function parseAmazonText(text){
 const historical=parseAmazonHistoricalPrintOrder(text);if(historical)return historical;
 const printed=parseAmazonPrintOrder(text);if(printed)return printed;
 const raw=String(text||""),flat=raw.replace(/\s+/g," ").trim();
 const order=flat.match(/Order\s*#\s*(\d{3}-\d{7}-\d{7})/i),placed=flat.match(/Order placed\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/i);
 if(!order||!placed)throw Error("Receipt format not recognized. Enter reviewed item details manually.");
 const d=new Date(placed[1]+" UTC");if(!Number.isFinite(d.getTime()))throw Error("Check order date.");
 const money=label=>{const m=flat.match(new RegExp(label+"\\s*:?\\s*(-?\\$[\\d,]+\\.\\d{2})","i"));return m?Number(m[1].replace(/[$,]/g,"")):null;};
 const subtotal=money("Item\\(s\\) Subtotal"),shipping=money("Shipping & Handling"),discount=money("Subscribe & Save"),tax=money("Estimated tax to be collected"),total=money("Grand Total");
 const matches=[...flat.matchAll(/\b(?:Arriving\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|tomorrow|today)|Delivered\s+[A-Za-z]+\s+\d{1,2})\s+(.{3,500}?)\s+Sold by:\s*([^$]{1,200}?)\s*(\$[\d,]+\.\d{2})/gi)];
 if(matches.length!==1||(flat.match(/Sold by:/gi)||[]).length!==1)throw Error("Order recognized; item layout requires manual review.");
 const m=matches[0],name=m[1].trim(),price=Number(m[3].replace(/[$,]/g,""));
 if(subtotal===null||Math.abs(price-subtotal)>.005)throw Error("Item price and subtotal do not reconcile. Enter reviewed quantities.");
 const mpn=name.match(/\bWIX\s+(\d{4,}[A-Z0-9]*)\b/i);
 return {vendor:"Amazon",orderNumber:order[1],orderedDate:d.toISOString().slice(0,10),lines:[{description:name,partNumber:mpn?.[1]||"",quantity:1,unitCost:price,unit:"each",vehicleCompatibility:"Not verified",inventoryId:"",demandKey:"",barcode:""}],receiptTotals:{subtotal,shipping,discount,tax,total},notice:"Review inferred quantity of one, fitment, discounts and totals. Order is not received."};
}

function detectReceiptVendor(text){
 const header=String(text||"").split(/\r?\n/).slice(0,12).join(" ");
 const vendors=[["AutoZone",/\bauto\s*zone\b/i],["O'Reilly Auto Parts",/\bo[’']?\s*reilly(?:\s+auto\s+parts)?\b/i],["Advance Auto Parts",/\badvance\s+auto\s+parts\b/i],["NAPA Auto Parts",/\bnapa(?:\s+auto\s+parts)?\b/i]];
 const hits=vendors.filter(([,pattern])=>pattern.test(header));
 if(hits.length===1)return hits[0][0];
 if(/\bOrder\s*#\s*\d{3}-\d{7}-\d{7}\b/i.test(text)&&/\bOrder placed\b/i.test(text))return "Amazon";
 return "";
}
function parseRetailText(text){
 const raw=String(text||"").slice(0,50000),rows=raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const vendor=detectReceiptVendor(raw);
 if(!vendor||vendor==="Amazon")throw Error("Retailer not recognized. Enter reviewed item details manually.");
 if(/\b(?:return receipt|refund|exchange|credit memo|void|core charge|core deposit|core return)\b/i.test(raw))throw Error("Return, exchange or core-charge receipt needs manual review.");
 const unique=(pattern,label)=>{
  const matches=rows.map(row=>row.match(pattern)).filter(Boolean).map(m=>m[1]);
  const values=[...new Set(matches)];
  if(values.length>1)throw Error("Multiple "+label+" values. Review manually.");
  return values[0]??null;
 };
 const receipt=unique(/^(?:receipt|invoice|order|transaction)(?:\s*(?:number|no\.?|#))?\s*[:#]?\s+([A-Z0-9][A-Z0-9-]{2,39})$/i,"receipt numbers");
 const store=unique(/^store\s*(?:number|no\.?|#)\s*[:#]?\s*(\d{1,8})$/i,"store numbers");
 const date=unique(/^(?:date|purchase date|transaction date)\s*:\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?$/i,"dates");
 if(!receipt||!store||!date)throw Error(vendor+" recognized. Confirm store number, receipt number and full date before importing items.");
 const pieces=date.includes("/")?date.split("/").map(Number):date.split("-").map(Number);
 const [year,month,day]=date.includes("/")?[pieces[2],pieces[0],pieces[1]]:pieces;
 const d=new Date(Date.UTC(year,month-1,day));
 if(year<2000||year>2100||d.getUTCFullYear()!==year||d.getUTCMonth()!==month-1||d.getUTCDate()!==day)throw Error("Invalid receipt date. Review manually.");
 const cents=s=>Math.round(Number(s.replace(/[$,]/g,""))*100);
 const money=(pattern,label)=>{const v=unique(pattern,label);return v===null?null:cents(v);};
 const subtotal=money(/^(?:sub\s*total|merchandise subtotal)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"subtotals");
 const tax=money(/^(?:sales tax|tax)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"tax amounts");
 const shipping=money(/^shipping(?:\s*&\s*handling)?\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"shipping amounts");
 const discount=money(/^(?:discount|total discount|coupon)\s*:?\s*(-\$?[\d,]+\.\d{2})$/i,"discount amounts");
 const total=money(/^(?:grand total|total|total sale|amount due)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"totals");
 if(subtotal===null||tax===null||total===null)throw Error("Receipt subtotal, tax and total must be readable before item extraction.");
 if(/\b(?:discount|coupon|savings|promotion)\b/i.test(raw)&&discount===null)throw Error("Discount amount is ambiguous. Review manually.");
 if(subtotal+(shipping??0)+(discount??0)+tax!==total)throw Error("Printed subtotal, tax, discounts and total do not reconcile.");
 // Narrow, explicitly labeled item grammar. Never infer quantity or convert retailer SKU to MPN.
 const items=[];
 for(let i=0;i<rows.length;i++){
  const row=rows[i];
  const item=row.match(/^(?:item|sku|part(?:\s*(?:number|no\.?|#))?)\s*[:#]?\s+([A-Z0-9][A-Z0-9-]{1,39})\s+(.{2,160})$/i);
  if(!item)continue;
  const amounts=rows[i+1]?.match(/^(?:qty|quantity)\s*:?\s*(\d{1,4})\s+(?:@|x|unit(?:\s+price)?\s*:?)\s*(\$?[\d,]+\.\d{2})\s+(?:=|ext(?:ended)?\s*:?)\s*(\$?[\d,]+\.\d{2})$/i);
  if(!amounts)throw Error("Item quantity or unit price is not explicit. Review manually.");
  const qty=Number(amounts[1]),price=cents(amounts[2]),extension=cents(amounts[3]);
  if(qty<1||qty*price!==extension)throw Error("Item extension does not match quantity times unit price.");
  items.push({description:item[2],partNumber:"",retailerItemCode:item[1],quantity:qty,unitCost:price/100,unit:"each",vehicleCompatibility:"Not verified",inventoryId:"",demandKey:"",barcode:""});
  i++;
 }
 if(!items.length||items.length>100||items.reduce((n,x)=>n+Math.round(x.unitCost*100)*x.quantity,0)!==subtotal)throw Error("Item rows do not reconcile with subtotal. Review recognized text and enter items manually.");
 if(/\b(?:qty|quantity)\b/i.test(raw)&&rows.filter(row=>/^(?:qty|quantity)\b/i.test(row)).length!==items.length)throw Error("Unmatched quantity rows. Review manually.");
 const amount=n=>n===null?null:n/100;
 return {vendor,orderNumber:"store-"+store+"-"+d.toISOString().slice(0,10)+"-"+receipt,orderedDate:d.toISOString().slice(0,10),lines:items,receiptTotals:{subtotal:amount(subtotal),shipping:amount(shipping),discount:amount(discount),tax:amount(tax),total:amount(total)},notice:"Review all extracted rows against the receipt. Retailer item codes are not verified manufacturer part numbers. No stock has been received."};
}
// Explicit copied order tables: header names establish column meaning, never guess fitment.
function parseCopiedOrder(text){
 const rows=String(text??"").slice(0,50000).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 // Normalize Markdown table borders and alignment separators before strict column parsing.
 for(let i=rows.length-1;i>=0;i--){
  if(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(rows[i])){rows.splice(i,1);continue;}
  if(rows[i].startsWith("|")&&rows[i].endsWith("|"))rows[i]=rows[i].slice(1,-1).trim();
 }
 const header=rows.findIndex(s=>/^(?:description|product|item)\s*(?:\t|\|)\s*(?:manufacturer part number|part number|mpn|sku|retailer item code)\s*(?:\t|\|)\s*(?:qty|quantity)\s*(?:\t|\|)\s*(?:unit price|unit cost)(?:\s*(?:\t|\|)\s*(?:line total|extended price))?$/i.test(s));
 if(header<0)return null;
 if(/\b(?:refund|return receipt|credit memo|core charge|core deposit|exchange)\b/i.test(rows.join(" ")))throw Error("Returns and core charges require manual review.");
 const metadata=rows.slice(0,header);
 const one=(rows,re,label)=>{const hits=rows.map(s=>s.match(re)?.[1]).filter(v=>v!=null);if(new Set(hits).size>1)throw Error("Conflicting "+label);return hits[0]??null;};
 const vendor=one(metadata,/^(?:vendor|retailer|supplier)\s*:\s*(.{1,100})$/i,"vendors")||detectReceiptVendor(text);
 const orderNumber=one(metadata,/^(?:order|invoice|receipt)(?:\s*(?:number|no\.?|#))\s*:?\s*([A-Z0-9][A-Z0-9-]{2,79})$/i,"order numbers");
 const date=one(metadata,/^(?:order date|purchase date|date)\s*:\s*(\d{4}-\d{2}-\d{2})$/i,"dates");
 if(!vendor||!orderNumber||!date)throw Error("Copied order table recognized; add Vendor, Order # and Date (YYYY-MM-DD).");
 const d=new Date(date+"T00:00:00Z");if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)throw Error("Invalid order date.");
 const cents=s=>{if(!/^\$?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/.test(s))throw Error("Use explicit prices with two decimal places.");const n=Math.round(Number(s.replace(/[$,]/g,""))*100);if(!Number.isSafeInteger(n)||n>100000000)throw Error("Price out of range.");return n;};
 const money=(re,label)=>{const v=one(rows,re,label);return v===null?null:cents(v);};
 const subtotal=money(/^subtotal\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"subtotals");
 const tax=money(/^(?:sales tax|tax)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"tax");
 const shipping=money(/^shipping\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"shipping");
 const total=money(/^(?:grand total|total)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"totals");
 if(/\b(?:discount|coupon|savings)\b/i.test(rows.join(" ")))throw Error("Discounted orders require manual review.");
 const fields=rows[header].split(/\t|\|/).map(s=>s.trim()),columns=fields.length,retailerCode=/^(?:sku|retailer item code)$/i.test(fields[1]),lines=[];
 for(const row of rows.slice(header+1)){
  if(/^(?:subtotal|sales tax|tax|shipping|grand total|total)\s*:?\s*\$?[\d,]+\.\d{2}$/i.test(row))continue;
  const p=row.split(/\t|\|/).map(s=>s.trim());
  if(p.length!==columns||!p[0]||p[0].length>500||p[1].length>100||!/^\d{1,4}$/.test(p[2]))throw Error("Copied table has an ambiguous item row. Review manually.");
  const quantity=Number(p[2]),price=cents(p[3]);if(quantity<1||(columns===5&&cents(p[4])!==quantity*price))throw Error("Item quantity or extension does not reconcile.");
  lines.push({description:p[0],partNumber:retailerCode?"":p[1],...(retailerCode?{retailerItemCode:p[1]}:{}),quantity,unitCost:price/100,unit:"each",vehicleCompatibility:"Not verified",inventoryId:"",demandKey:"",barcode:""});
 }
 if(!lines.length||lines.length>100||subtotal===null||lines.reduce((sum,l)=>sum+Math.round(l.unitCost*100)*l.quantity,0)!==subtotal)throw Error("Item rows must reconcile with the printed subtotal.");
 if(total!==null&&(tax===null||subtotal+tax+(shipping??0)!==total))throw Error("Order totals do not reconcile.");
 return {vendor,orderNumber,orderedDate:date,lines,receiptTotals:{subtotal:subtotal/100,tax:tax===null?null:tax/100,shipping:shipping===null?null:shipping/100,discount:null,total:total===null?null:total/100},notice:"Copied order table parsed. Verify all prices, manufacturer numbers and fitment. No stock has been received."};
}
// Labeled order-confirmation blocks, including copied emails and supplier invoices.
function parseLabeledOrder(text){
 const rows=String(text??"").slice(0,50000).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
 const starts=rows.map((s,i)=>/^(?:product|description|item description|part description|item)\s*:\s*\S/i.test(s)?i:-1).filter(i=>i>=0);
 if(!starts.length||!rows.some(s=>/^(?:unit price|unit cost|price each)\s*:/i.test(s)))return null;
 if(starts.length>100||/\b(?:refund|return receipt|credit memo|core charge|core deposit|exchange|gift card|store credit)\b/i.test(rows.join(" ")))throw Error("Order requires manual review (returns, credits or core charges).");
 const one=(list,re,label)=>{const hits=list.map(s=>s.match(re)?.[1]).filter(v=>v!=null).map(s=>s.trim());if(new Set(hits).size>1)throw Error("Conflicting "+label+".");return hits[0]??null;};
 const pre=rows.slice(0,starts[0]);
 const vendor=one(pre,/^(?:vendor|supplier|retailer|sold by)\s*:\s*(.{1,100})$/i,"vendors")||detectReceiptVendor(pre.join("\n"))||(pre.some(s=>/^RockAuto(?:\.com)?(?:\s+order confirmation)?$/i.test(s))?"RockAuto":"");
 const orderNumber=one(pre,/^(?:order|invoice|receipt)(?:\s*(?:number|no\.?|#|id))\s*:?\s*([A-Z0-9][A-Z0-9-]{2,79})$/i,"order numbers");
 const rawDate=one(pre,/^(?:order date|invoice date|purchase date|date|order placed)\s*:?\s+(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|[A-Za-z]+\s+\d{1,2},\s+\d{4})$/i,"dates");
 if(!vendor||!orderNumber||!rawDate)throw Error("Item blocks recognized; confirm vendor, order number and full date.");
 let date=rawDate;
 if(rawDate.includes("/")){const [m,d,y]=rawDate.split("/");date=y+"-"+m.padStart(2,"0")+"-"+d.padStart(2,"0");}
 else if(!/^\d{4}-/.test(rawDate)){const m=rawDate.match(/^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})$/),months=["january","february","march","april","may","june","july","august","september","october","november","december"],idx=months.findIndex(x=>x===m[1].toLowerCase()||x.slice(0,3)===m[1].toLowerCase());if(idx<0)throw Error("Invalid order month.");date=m[3]+"-"+String(idx+1).padStart(2,"0")+"-"+m[2].padStart(2,"0");}
 const day=new Date(date+"T00:00:00Z");if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==date)throw Error("Invalid order date.");
 const cents=s=>{if(!/^\$?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/.test(s))throw Error("Invalid price.");const n=Math.round(Number(s.replace(/[$,]/g,""))*100);if(!Number.isSafeInteger(n)||n>100000000)throw Error("Price out of range.");return n;};
 const money=(re,label)=>{const v=one(rows,re,label);return v===null?null:cents(v);};
 const subtotal=money(/^(?:items? subtotal|item\(s\) subtotal|merchandise subtotal|subtotal)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"subtotal");
 const tax=money(/^(?:sales tax|tax|estimated tax to be collected)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"tax");
 const shipping=money(/^shipping(?:\s*&\s*handling)?\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"shipping");
 const total=money(/^(?:grand total|order total|invoice total|total|amount paid)\s*:?\s*(\$?[\d,]+\.\d{2})$/i,"total");
 const disc=one(rows,/^(?:discount|total discount|coupon|promotion)\s*:?\s*(-\$?[\d,]+\.\d{2})$/i,"discount");
 const discount=disc===null?null:-cents(disc.slice(1));
 if(/\b(?:discount|coupon|promotion|savings)\b/i.test(rows.join(" "))&&discount===null)throw Error("Discount not explicitly reconciled.");
 const lines=starts.map((i,n)=>{
  const block=rows.slice(i,starts[n+1]??rows.length);
  const description=block[0].replace(/^[^:]+:\s*/,"");
  const partNumber=one(block,/^(?:manufacturer part number|mpn|part number|part #)\s*:\s*([A-Z0-9][A-Z0-9./_-]{0,99})$/i,"part numbers")||"";
  const retailerItemCode=one(block,/^(?:sku|item code|retailer item number)\s*:\s*([A-Z0-9][A-Z0-9./_-]{0,99})$/i,"retailer codes")||"";
  const qty=one(block,/^(?:qty|quantity)\s*:\s*(\d{1,4})$/i,"quantities");
  const unit=one(block,/^(?:unit price|unit cost|price each)\s*:\s*(\$?[\d,]+\.\d{2})$/i,"unit prices");
  const ext=one(block,/^(?:line total|extended price|item total)\s*:\s*(\$?[\d,]+\.\d{2})$/i,"line totals");
  if(!qty||!unit||Number(qty)<1||description.length>500)throw Error("Missing explicit item quantity or unit price.");
  const quantity=Number(qty),price=cents(unit);
  if(ext!==null&&cents(ext)!==quantity*price)throw Error("Item extension does not reconcile.");
  return {description,partNumber,retailerItemCode,quantity,unitCost:price/100,unit:"each",vehicleCompatibility:"Not verified",inventoryId:"",demandKey:"",barcode:""};
 });
 if(rows.filter(s=>/^(?:qty|quantity)\s*:/i.test(s)).length!==lines.length||rows.filter(s=>/^(?:unit price|unit cost|price each)\s*:/i.test(s)).length!==lines.length||subtotal===null||lines.reduce((sum,l)=>sum+Math.round(l.unitCost*100)*l.quantity,0)!==subtotal)throw Error("Item count or subtotal does not reconcile.");
 if(total!==null&&(tax===null||subtotal+tax+(shipping??0)+(discount??0)!==total))throw Error("Printed order total does not reconcile.");
 const amount=v=>v===null?null:v/100;
 return {vendor,orderNumber,orderedDate:date,lines,receiptTotals:{subtotal:amount(subtotal),tax:amount(tax),shipping:amount(shipping),discount:amount(discount),total:amount(total)},notice:"Labeled order details extracted. Review manufacturer numbers, quantities, totals and fitment before recording."};
}
function parseReceiptText(text){
 const copied=parseCopiedOrder(text);if(copied)return copied;
 const labeled=parseLabeledOrder(text);if(labeled)return labeled;
 const vendor=detectReceiptVendor(text);
 if(vendor==="Amazon")return parseAmazonText(text);
 if(vendor)return parseRetailText(text);
 throw Error("Receipt layout not recognized. Review the text and enter item details manually.");
}

const OCR_BASE="/receipt-ocr-v6/";
let ocrScript;
async function loadOcr(){
 if(root.Tesseract?.createWorker)return root.Tesseract;
 if(!ocrScript)ocrScript=new Promise((resolve,reject)=>{
 const script=root.document.createElement("script");script.src=OCR_BASE+"tesseract.min.js";
 script.onload=()=>root.Tesseract?.createWorker?resolve(root.Tesseract):reject(Error("OCR engine did not initialize."));
 script.onerror=()=>reject(Error("OCR unavailable. Paste iPhone Live Text or enter details manually."));
 root.document.head.appendChild(script);
 }).catch(e=>{ocrScript=null;throw e;});
 return ocrScript;
}
async function createReceiptOcr(progress=()=>{}){
 const engine=await loadOcr(),base=new URL(OCR_BASE,root.location.origin).href;
 const worker=await engine.createWorker("eng",1,{workerPath:base+"worker.min.js",corePath:base+"tesseract-core-lstm.wasm.js",langPath:base.slice(0,-1),workerBlobURL:false,logger:m=>progress(m.status+(Number.isFinite(m.progress)?" "+Math.round(m.progress*100)+"%":""))});
 return {async read(image,mode){if(mode!==undefined)await worker.setParameters({tessedit_pageseg_mode:String(mode)});const r=await worker.recognize(image);return {text:String(r.data.text||""),confidence:Number.isFinite(r.data.confidence)?r.data.confidence:null};},close:()=>worker.terminate()};
}
async function extractImageText(file,progress=()=>{}){
 const url=root.URL.createObjectURL(file);let canvas,ocr;
 try{
 const image=await new Promise((resolve,reject)=>{const img=new root.Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error("Image cannot be decoded. Try JPEG or PNG."));img.src=url;});
 const w=image.naturalWidth,h=image.naturalHeight,scale=Math.min(1,2600/Math.max(w,h),Math.sqrt(5000000/(w*h)));
 canvas=root.document.createElement("canvas");canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
 const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
 ocr=await createReceiptOcr(progress);const result=await ocr.read(canvas);if(!result.text.trim())throw Error("No readable text. Try a clearer photo.");return result;
 }finally{if(canvas){canvas.width=0;canvas.height=0;}root.URL.revokeObjectURL(url);if(ocr)await ocr.close();}
}

async function extractProductLabelText(file,progress=()=>{},{detailed=false}={}){
 const url=root.URL.createObjectURL(file),canvas=root.document.createElement("canvas");let ocr;
 try{
  const img=await new Promise((resolve,reject)=>{const i=new root.Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error("Image cannot be decoded. Try JPEG or PNG."));i.src=url;});
  const w=img.naturalWidth,h=img.naturalHeight,results=[];let barcode="",previous="",stable=0;
  progress("Checking photo for a retail barcode…");try{const code=await scanImage(file,{preferGTIN:true});if(validGTIN(code))barcode=code;}catch{/* OCR and manual review remain available. */}
  // Sparse text and block layouts complement each other on packaging. A broad central crop
  // magnifies a label surrounded by blank space without assuming a particular product design.
  const passes=[[0,0,1,1,11,1],[.12,.25,.76,.65,6,2.5],[.10,.40,.76,.49,11,2],[0,0,1,1,6,1],[0,0,1,1,3,1],[.12,.25,.76,.65,11,2.5],[.15,.30,.70,.54,6,3]];
  ocr=await createReceiptOcr(progress);
  for(let n=0;n<passes.length;n++){
   const [x,y,bw,bh,mode,zoom]=passes[n],sw=w*bw,sh=h*bh,scale=Math.min(zoom,2600/Math.max(sw,sh),Math.sqrt(5000000/(sw*sh)));
   canvas.width=Math.max(1,Math.round(sw*scale));canvas.height=Math.max(1,Math.round(sh*scale));
   const ctx=canvas.getContext("2d");ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,w*x,h*y,sw,sh,0,0,canvas.width,canvas.height);
   if(zoom>1){const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),data=pixels.data;let lo=255,hi=0;for(let i=0;i<data.length;i+=4){const v=Math.round(.299*data[i]+.587*data[i+1]+.114*data[i+2]);data[i]=data[i+1]=data[i+2]=v;lo=Math.min(lo,v);hi=Math.max(hi,v);}if(hi>lo){for(let i=0;i<data.length;i+=4){const v=Math.round((data[i]-lo)*255/(hi-lo));data[i]=data[i+1]=data[i+2]=v;}}ctx.putImageData(pixels,0,0);}
   progress("Reading label · pass "+(n+1)+" of "+passes.length);
   const r=await ocr.read(canvas,mode);if(r.text.trim())results.push(r.text.trim());
   const evidence=root.MotorNoteAmazonSpecs?.photoLabelReview(results.join("\n\n"),barcode),single=root.MotorNoteAmazonSpecs?.photoLabelReview(r.text,barcode);
   const corroborated=single?.complete&&single.brand===evidence?.brand&&(single.variant||single.grade)===(evidence?.variant||evidence?.grade)&&single.formulation===evidence?.formulation;
   stable=evidence?.complete&&corroborated&&evidence.signature===previous?stable+1:0;previous=evidence?.signature||"";
   if(!detailed&&n>=2&&stable>=1)return {text:results.join("\n\n"),barcode,passes:n+1,earlyStop:true};
  }
  if(!results.length&&!barcode)throw Error("No readable label text. Try a close-up of the label or paste specifications.");
  return {text:results.join("\n\n"),barcode,passes:passes.length,earlyStop:false};
 }finally{canvas.width=0;canvas.height=0;root.URL.revokeObjectURL(url);if(ocr)await ocr.close();}
}

async function extractPdfText(file,progress=()=>{}){
 const pdf=await import("/api/receipt-pdf/4.10.38/pdf.mjs");
 pdf.GlobalWorkerOptions.workerSrc="/api/receipt-pdf/4.10.38/pdf.worker.mjs";
 const task=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false});
 let ocr,scans=0;
 try{const doc=await task.promise;if(doc.numPages>20)throw Error("Receipt exceeds 20 pages.");const pages=[];
 for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n),content=await page.getTextContent(),embedded=content.items.map(item=>(item.str||"")+(item.hasEOL?"\n":" ")).join("");
 if(embedded.trim().length>=30){pages.push(embedded);continue;}
 if(++scans>5)throw Error("Scanned receipt limit is five pages. Split the file or paste text manually.");
 progress("Reading scanned page "+n+" of "+doc.numPages);
 const view=page.getViewport({scale:1}),scale=Math.min(2.5,2600/Math.max(view.width,view.height),Math.sqrt(5000000/(view.width*view.height))),viewport=page.getViewport({scale});
 const canvas=root.document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
 try{await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;if(!ocr)ocr=await createReceiptOcr(progress);const result=await ocr.read(canvas);pages.push(result.text||embedded);}finally{canvas.width=0;canvas.height=0;}}
 const text=pages.join("\n");if(!text.trim())throw Error("No readable receipt text.");return text;
 }finally{try{if(ocr)await ocr.close();}finally{await task.destroy();}}
}

const matchKey=v=>String(v??"").trim().toLowerCase();
const partKey=v=>matchKey(v).replace(/[^a-z0-9]/g,"");
const descriptionKey=v=>matchKey(v).replace(/[^a-z0-9]+/g," ").trim();
const fitment=v=>String(v||"Not verified");
const verified=v=>fitment(v)!=="Not verified"&&!!v;
function suggestMatches(line,{inventory=[],demand=[],vehicles=[],orders=[],vendor=""}={}){
 const code=String(line.barcode||"").trim(),mpn=partKey(line.partNumber),desc=descriptionKey(line.description),sku=matchKey(line.retailerItemCode),unit=matchKey(line.unit||"each"),quantity=Number(line.quantity);
 const history=sku&&matchKey(vendor)?orders.filter(o=>matchKey(o.vendor)===matchKey(vendor)&&["Received","Partially received"].includes(o.status)).flatMap(o=>(o.lines||[]).filter(l=>matchKey(l.retailerItemCode)===sku&&Number(l.receivedQuantity)>0&&l.inventoryId!=null)):[];
 const historyIds=new Set(history.map(l=>String(l.inventoryId)));
 const stock=[];
 for(const item of inventory){
  const itemCode=String(item.barcode||"").trim(),aliases=(item.barcodes||[]).map(x=>String(x).trim()),number=partKey(item.partNumber);
  const barcodeMatch=!!code&&(itemCode===code||aliases.includes(code)),partMatch=!!mpn&&mpn===number,historyMatch=historyIds.has(String(item.id)),descriptionMatch=!!desc&&desc===descriptionKey(item.description);
  if(!barcodeMatch&&!partMatch&&!historyMatch&&!descriptionMatch)continue;
  const evidence=barcodeMatch?"Exact barcode":partMatch?"Exact manufacturer number":historyMatch?"Prior received retailer item":"Exact description only";
  const conflicts=[];
  if(code&&(itemCode||aliases.length)&&!barcodeMatch)conflicts.push("Different barcode");
  if(mpn&&number!==mpn)conflicts.push("Different or missing manufacturer number");
  if(unit!==matchKey(item.unit||"each"))conflicts.push("Different unit");
  if(verified(line.vehicleCompatibility)&&fitment(item.vehicleCompatibility)!==fitment(line.vehicleCompatibility))conflicts.push("Different fitment");
  if(historyMatch&&historyIds.size>1)conflicts.push("Retailer code has multiple stock links");
  const eligible=(barcodeMatch||partMatch||historyMatch)&&!conflicts.length&&verified(line.vehicleCompatibility)&&fitment(item.vehicleCompatibility)===fitment(line.vehicleCompatibility);
  stock.push({id:String(item.id),description:item.description||"Stock item",partNumber:item.partNumber||"",vehicleCompatibility:fitment(item.vehicleCompatibility),quantity:Number(item.quantity)||0,available:Math.max(0,(Number(item.quantity)||0)-(Number(item.reservedQuantity)||0)),evidence,rank:barcodeMatch?4:partMatch?3:historyMatch?2:1,conflicts,eligible});
 }
 stock.sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.rank-a.rank||a.id.localeCompare(b.id));
 const requirements=[];
 for(const row of demand){
  if(!(Number(row.shortage)>0))continue;
  const number=partKey(row.partNumber),partMatch=!!mpn&&mpn===number,descriptionMatch=!!desc&&desc===descriptionKey(row.name),linked=!!line.inventoryId&&String(row.inventoryId??"")===String(line.inventoryId);
  if(!partMatch&&!descriptionMatch&&!linked)continue;
  const vehicle=vehicles.find(v=>String(v.id)===String(row.vehicleId)),conflicts=[];
  if(number&&number!==mpn)conflicts.push("Confirm required manufacturer number");
  if(!vehicle||!verified(line.vehicleCompatibility)||![vehicle.name,"Universal"].includes(line.vehicleCompatibility))conflicts.push("Confirm vehicle fitment");
  if(row.unit!=="recorded unit"&&unit!==matchKey(row.unit))conflicts.push("Different unit");
  if(!Number.isFinite(quantity)||quantity<=0||quantity>Number(row.shortage))conflicts.push("Quantity exceeds shortage or is invalid");
  const eligible=!conflicts.length&&(partMatch||linked);
  requirements.push({key:row.key,name:row.name,source:row.source,vehicleName:vehicle?.name||"Unknown vehicle",shortage:Number(row.shortage),evidence:partMatch?"Exact manufacturer number":linked?"Linked stock ID":"Exact description only",conflicts,eligible,rank:partMatch?3:linked?2:1});
 }
 requirements.sort((a,b)=>Number(b.eligible)-Number(a.eligible)||b.rank-a.rank||String(a.key).localeCompare(String(b.key)));
 return {stock,requirements,duplicateWarning:stock.filter(s=>s.rank>=2&&!s.conflicts.length).length>1};
}

// Presentation only: keep the exact extracted description and all purchasing fields unchanged.
function receiptLineSummary(line={},vehicles=[]){
 const raw=String(line.description||"").replace(/\s+/g," ").trim();
 const rules=[
  [/\b(?:oxygen|o2)\s+sensors?\b/i,"oxygen sensor",true],
  [/\balternator\b/i,"alternator",true],
  [/\bbrake pads?\b/i,"brake pads",true],
  [/\bbrake rotors?\b/i,"brake rotor",true],
  [/\b(?:oil|air|cabin air|fuel)\s+filters?\b/i,null,true],
  [/\b(?:spark plugs?|water pump|starter motor|washer fluid)\b/i,null,true],
  [/\b(?:sofa|console|coffee|side)\s+table\b/i,null,false],
  [/\b(?:a23|aa|aaa|cr2032)\b.*\bbatter(?:y|ies)\b/i,null,false],
  [/\bleggings\b/i,"leggings",false]
 ];
 let title=raw||"Unnamed item",category="";
 for(const [re,label,automotive] of rules){
  const hit=raw.match(re);if(!hit)continue;
  const prefix=raw.slice(0,hit.index).trim(),brand=prefix.match(/^[A-Za-z][A-Za-z0-9'’-]*(?:\s+Gear\b)?/i)?.[0]||"";
  let product=label||hit[0].toLowerCase();
  if(/\b(?:oxygen|o2)\s+sensors?\b/i.test(hit[0])&&/\b(?:2\s*pcs|pair|set|upstream.*downstream|downstream.*upstream)\b/i.test(raw))product="oxygen sensor set";
  if(/\bbatter(?:y|ies)\b/i.test(hit[0]))product=(hit[0].match(/^(?:a23|aa|aaa|cr2032)/i)?.[0]||"").toUpperCase()+" batteries";
  if(/\btable\b/i.test(hit[0]))title=product.charAt(0).toUpperCase()+product.slice(1);
  else title=[brand&&brand.toLowerCase()!==product.split(" ")[0].toLowerCase()?brand:"",product].filter(Boolean).join(" ");
  category=automotive?"Automotive listing":/\b(?:table|leggings)\b/i.test(product)?"Household / personal":"";
  break;
 }
 if(title.length>72)title=title.slice(0,69).replace(/\s+\S*$/,"")+"…";
 const normalized=raw.toLowerCase().replace(/[^a-z0-9]+/g," ");
 const mentioned=vehicles.filter(v=>{const name=String(v.name||"").replace(/^\d{4}\s+/,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();return name.length>=4&&(" "+normalized+" ").includes(" "+name+" ");}).map(v=>v.name);
 const vehicle=line.vehicleCompatibility&&line.vehicleCompatibility!=="Not verified"?line.vehicleCompatibility:mentioned.length===1?"Listing mentions "+mentioned[0].replace(/^\d{4}\s+/,"")+" · verify":category||"Unassigned";
 return {title,subtitle:vehicle+" · Qty "+(line.quantity??"—"),mentionedVehicles:mentioned};
}

// Plan draft-only links, never infer or change compatibility or allocate stock.
function planOrderLinks(lines=[],context={}){
 const demand=Array.isArray(context.demand)?context.demand:[],rows=lines.map((line,index)=>{
  const match=suggestMatches(line,context),stock=match.stock.filter(s=>s.eligible),req=match.requirements.filter(s=>s.eligible);
  const stockId=!line.inventoryId&&stock.length===1&&!match.duplicateWarning?stock[0].id:null;
  // Re-evaluate demand with a proposed stock link, but never replace existing links.
  const linked=stockId?{...line,inventoryId:stockId}:line;
  const requirements=suggestMatches(linked,context).requirements.filter(s=>s.eligible);
  const demandKey=!line.demandKey&&requirements.length===1?requirements[0].key:null;
  const fitmentOptions=[...new Set([...match.stock.filter(s=>s.rank>=2&&!s.conflicts.length).map(s=>s.vehicleCompatibility),...match.requirements.filter(s=>s.rank===3&&s.conflicts.every(c=>c==="Confirm vehicle fitment")).map(s=>s.vehicleName)].filter(v=>v&&v!=="Unknown vehicle"&&v!=="Not verified"))];
  const reason=!verified(line.vehicleCompatibility)?"Confirm vehicle fitment first":match.duplicateWarning||stock.length>1||req.length>1||requirements.length>1?"Multiple candidates — review individually":stockId||demandKey?"Unique eligible match":"No new eligible link";
  return {index,stockId,demandKey,fitmentOptions,reason};
 });
 const quantities=new Map();
 lines.forEach((line,i)=>{const key=line.demandKey||rows[i].demandKey;if(key)quantities.set(key,(quantities.get(key)||0)+Number(line.quantity));});
 for(const row of rows){if(row.demandKey){const needed=demand.find(d=>d.key===row.demandKey);if(!needed||!Number.isFinite(quantities.get(row.demandKey))||quantities.get(row.demandKey)>Number(needed.shortage)){row.demandKey=null;row.reason="Combined order quantity exceeds uncovered requirement";}}}
 return rows;
}

// Conservative local document routing; never creates or saves a record.
function classifyDocument(value){
 const t=String(value??"").slice(0,50000).toLowerCase();
 const rules=[
  ["purchase",[/\b(?:order|receipt)\s*(?:number|no\.?|#)/,/\b(?:subtotal|sales tax|amount paid)\b/,/\b(?:quantity|unit price|shipping)\b/]],
  ["service",[/\b(?:repair order|service invoice|work order)\b/,/\b(?:odometer|mileage|vin)\b/,/\b(?:labor|labour|technician|service performed)\b/]],
  ["insurance",[/\b(?:insurance policy|insurance card|proof of insurance)\b/,/\bpolicy (?:number|no\.?|#)\b/,/\b(?:insured|coverage|premium)\b/]],
  ["warranty",[/\b(?:limited warranty|warranty certificate|warranty coverage)\b/,/\b(?:warranty period|warranty expiration)\b/,/\b(?:warrantor|warranty claim)\b/]]
 ];
 const ranked=rules.map(([kind,patterns])=>({kind,score:patterns.filter(p=>p.test(t)).length})).sort((a,b)=>b.score-a.score);
 const first=ranked[0],second=ranked[1];
 return first.score>=2&&first.score>second.score?first.kind:"unknown";
}

/* Parse-first intake: candidates only, never infer stock or completed work. */
// Dates on an invoice are not reminder dates. Only explicit follow-up labels
// are suggested; the user must select and confirm the reminder.
function documentReminderCandidate(value){
 const text=String(value??"");
 const unique=re=>{const values=[...new Set(text.split(/\r?\n/).map(s=>s.match(re)?.[1]?.trim()).filter(Boolean))];return values.length===1?values[0]:"";};
 const title=unique(/^(?:reminder|follow[- ]?up|recommended action|next service)\s*:\s*(.{1,160})$/i);
 const date=unique(/^(?:reminder due|follow[- ]?up date|next service date|warranty expires|warranty expiration date|insurance renewal date)\s*:\s*(\d{4}-\d{2}-\d{2})$/i);
 const valid=date&&Number.isFinite(Date.parse(date))&&new Date(date+"T00:00:00Z").toISOString().slice(0,10)===date;
 const mileage=unique(/^(?:next service mileage|reminder mileage|follow[- ]?up mileage)\s*:\s*([\d,]+)(?:\s*(?:mi|miles))?$/i).replace(/,/g,"");
 const note=unique(/^(?:reminder note|follow[- ]?up note)\s*:\s*(.{1,4000})$/i);
 return {title,dueDate:valid?date:"",dueMileage:mileage&&Number.isSafeInteger(Number(mileage))?mileage:"",note};
}
function parseDocumentCandidates(value, specs=root.MotorNoteAmazonSpecs){
 const text=String(value??"").trim();
 if(!text||text.length>50000)throw Error("Enter 1–50,000 characters of document text.");
 let receipt=null,product=null,listingProducts=[];const warnings=[];
 const onlyUrl=/^https?:\/\/\S+$/i.test(text);
 const listingLinks=text.split(/\r?\n/).map(s=>s.trim().replace(/^Amazon (?:product )?link\s*:\s*/i,"")).filter(s=>/^https:\/\/(?:www\.|m\.|smile\.)?amazon\.com\/\S*\/?(?:dp|gp\/product|gp\/aw\/d)\/[A-Z0-9]{10}(?:[/?#]|$)/i.test(s)&&!/\s/.test(s));
 if(!onlyUrl){try{receipt=parseReceiptText(text);if(receipt.notice)warnings.push(receipt.notice);}catch(e){warnings.push(e.message);}}
 if(!receipt&&!onlyUrl&&specs?.parseListingLinks){listingProducts=specs.parseListingLinks(text);}
 let genericUrl="";if(onlyUrl){try{const u=new URL(text);if(!["amazon.com","www.amazon.com","m.amazon.com","smile.amazon.com"].includes(u.hostname)){if(u.protocol!=="https:"||u.username||u.password||u.port||u.href.length>1800)throw Error("Enter a public HTTPS product URL.");if(!["www.costco.com","costco.com","www.walmart.com","walmart.com","www.rockauto.com","rockauto.com","www.autozone.com","autozone.com","shop.advanceautoparts.com","www.oreillyauto.com","oreillyauto.com","www.napaonline.com","napaonline.com","www.harborfreight.com","harborfreight.com","www.homedepot.com","homedepot.com","www.lowes.com","lowes.com","www.partsgeek.com","partsgeek.com","www.carparts.com","carparts.com","www.summitracing.com","summitracing.com","www.rockauto.com","www.raybestos.com","raybestos.com","www.powerstop.com","powerstop.com","www.wagnerbrake.com","wagnerbrake.com","www.densoautoparts.com","densoautoparts.com","www.ngk.com","ngk.com","www.acdelco.com","acdelco.com","www.subaru.com","parts.subaru.com","parts.toyota.com","autoparts.toyota.com","accesoriosmolina.com.mx"].includes(u.hostname)||u.pathname==="/"||/\/(?:account|login|signin|orders?|cart|checkout|api|admin|search|redirect)(?:\/|$)/i.test(u.pathname))throw Error("Unsupported public product host or path. Paste the product specifications instead.");genericUrl=u.href;}}catch(e){throw Error(e.message||"Invalid product URL.");}}
 if(genericUrl){
 product={provider:"Public product page",schemaVersion:1,sourceUrl:genericUrl,description:"Product details pending",partNumber:"",linkOnly:true};
 warnings.length=0;warnings.push("Public product link — retrieve product identity before importing.");
 }else if(listingProducts.length){
 warnings.length=0;warnings.push("Copied Amazon product links: "+listingProducts.length+" unique products. Titles and part numbers are listing evidence only. No purchase quantity, price, stock or fitment is established.");
 if(listingProducts.length===1){product=listingProducts[0].spec;}
 }else if(!receipt&&(onlyUrl||listingLinks.length)&&detectReceiptVendor(text)!=="Amazon"){
  if(!specs)throw Error("Product link parser unavailable.");
  const links=onlyUrl?[text]:listingLinks,asins=[...new Set(links.map(specs.amazonAsin))];
  if(asins.length!==1)throw Error("Import one Amazon product listing at a time.");
  const raw=text.split(/\r?\n/).filter(s=>!links.includes(s.trim().replace(/^Amazon (?:product )?link\s*:\s*/i,""))).join("\n").trim();
  product=specs.parse(raw||"ASIN: "+asins[0],"https://www.amazon.com/dp/"+asins[0]);
  warnings.length=0;
  if(!raw){product.linkOnly=true;warnings.push("ASIN identified from link only. Listing title, part number, price and fitment have not been retrieved. Open the listing and paste its Product details to enrich this reference.");}
  else warnings.push(...product.warnings);
 }else if(!receipt&&specs&&detectReceiptVendor(text)!=="Amazon"){try{product=specs.parse(text);}catch(e){warnings.push(e.message);}}
 const explicit=(re)=>{const values=[...new Set(text.split(/\r?\n/).map(s=>s.match(re)?.[1]?.trim()).filter(Boolean))];return values.length===1?values[0]:"";};
 const items=receipt?receipt.lines.map((l,i)=>({key:"line-"+i,description:l.description,partNumber:l.partNumber||"",quantity:l.quantity,unitCost:l.unitCost,partEligible:!!l.partNumber&&!/\b(?:labor|labour|diagnostic fee|shop supplies)\b/i.test(l.description)})):listingProducts.length?listingProducts.map(({spec,automotive,conflicting})=>({key:"asin-"+spec.asin,description:spec.description,partNumber:spec.partNumber,quantity:null,unitCost:null,partEligible:!conflicting,productSpec:spec,automotiveSuggestion:automotive,identityConflict:conflicting})):product?[{key:"product",description:product.description,partNumber:product.partNumber,quantity:null,unitCost:null,partEligible:true}]:[];
 return {receipt,product,listingProducts:listingProducts.length,items,warnings,reminder:documentReminderCandidate(text),kind:receipt?"purchase":product||listingProducts.length?"part":classifyDocument(text),service:{date:receipt?.orderedDate||explicit(/^(?:service date|invoice date|date)\s*:\s*(\d{4}-\d{2}-\d{2})$/i),vehicle:explicit(/^vehicle\s*:\s*(.{1,100})$/i),mileage:explicit(/^(?:odometer|mileage)\s*:\s*([\d,]+)(?:\s*(?:mi|miles))?$/i).replace(/,/g,""),title:explicit(/^(?:service performed|service description|repair performed)\s*:\s*(.{1,500})$/i)}};
}
async function documentIdentity(text,source){
 let canonical=String(text).trim().replace(/\s+/g," ");
 const wrapped=canonical.match(/^\[(https:\/\/[^\]\s]+)\]\((https:\/\/[^\s)]+)\)$/i);
 if((wrapped||/^https:\/\/\S+$/i.test(canonical))&&root.MotorNoteAmazonSpecs){try{const asin=root.MotorNoteAmazonSpecs.amazonAsin(wrapped?wrapped[2]:canonical);if(!wrapped||root.MotorNoteAmazonSpecs.amazonAsin(wrapped[1])===asin)canonical="https://www.amazon.com/dp/"+asin;}catch{}}
 if(!canonical||!root.crypto?.subtle)throw Error("Secure document identity unavailable.");
 const textHash=Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical))),b=>b.toString(16).padStart(2,"0")).join("");
 return {id:"document-"+(source?.sha256||textHash),textHash};
}
function findDocumentDuplicate(docs,identity,receipt){
 const norm=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
 return (docs||[]).find(d=>d.id===identity.id||d.textHash===identity.textHash||(receipt&&d.invoice&&norm(d.invoice.vendor)===norm(receipt.vendor)&&norm(d.invoice.orderNumber)===norm(receipt.orderNumber)));
}

const api={decodeBarcodeFrame,startLiveBarcode,parseDocumentCandidates,documentReminderCandidate,documentIdentity,findDocumentDuplicate,receiptLineSummary,planOrderLinks,classifyDocument,parseLabeledOrder,parseCopiedOrder,suggestMatches,parseAmazonText,detectReceiptVendor,parseRetailText,parseReceiptText,extractPdfText,extractImageText,extractProductLabelText,barcode,validGTIN,matches,classifyProduct,parsePackageMeasure,validatePackageMeasure,nominalPackageVolume,volumeObservationBasis,measureRemainingVolume,measuredVolumeStatus,measuredFluidUse,legacyBarcodeCandidates,copiedBarcodeFields,reviewedCopiedBarcodeCandidate,reviewedBarcodeSpec,linkLegacyBarcode,applyBarcode,receiptFile,duplicateReceipt,scanImage};root.MotorNoteCapture=api;if(typeof module!=="undefined")module.exports=api;
})(typeof globalThis!=="undefined"?globalThis:this);
