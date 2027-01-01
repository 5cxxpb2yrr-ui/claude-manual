/* Local, inert Amazon product-specification parser. No network, DOM, order or stock mutation. */
(function(root){
"use strict";
const clean=s=>String(s??"").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,"").replace(/\u00a0/g," ").trim();
const keys={"manufacturer":"manufacturer","brand":"brand","brand name":"brand","model number":"modelNumber","oem equivalent part number":"oemPartNumber","upc":"upc","unit count":"unitCount","number of packs":"numberOfPacks","number of items":"numberOfItems","item highlight":"itemHighlight","included components":"includedComponents","manufacturer warranty description":"manufacturerWarranty","product description":"listingDescription","item weight":"weight","product dimensions":"dimensions","item model number":"modelNumber","manufacturer part number":"manufacturerPartNumber","oem part number":"oemPartNumber","position":"position","asin":"asin","customer reviews":"reviews","best sellers rank":"rank","date first available":"dateFirstAvailable","product title":"title","title":"title"};
const label=s=>clean(s).replace(/^\*\*|\*\*$/g,"").replace(/:$/,"").trim().toLowerCase();
const identity=s=>clean(s).toUpperCase().replace(/[^A-Z0-9]/g,"");
const knownKey=s=>Object.hasOwn(keys,label(s))?keys[label(s)]:null;
function amazonAsin(url){
 const s=clean(url);if(!s)return "";
 let u;try{u=new URL(s);}catch{throw Error("Enter an Amazon product URL.");}
 if(u.protocol!=="https:"||!["amazon.com","www.amazon.com","smile.amazon.com","m.amazon.com"].includes(u.hostname)||u.username||u.password||u.port)throw Error("Use a direct HTTPS Amazon.com product link.");
 const m=u.pathname.match(/^\/(?:[A-Za-z0-9_%.-]+\/)?(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/ref=[A-Za-z0-9_.%=-]+)?\/?$/i);
 if(!m)throw Error("Amazon link does not contain a product ASIN.");
 return m[1].toUpperCase();
}
// Decode only the optional descriptive product path. Query/search/tracking data is ignored.
function amazonLinkDraft(value){
 const asin=amazonAsin(value);if(!asin)throw Error("Use a direct HTTPS Amazon.com product link.");
 const u=new URL(clean(value)),segments=u.pathname.split("/").filter(Boolean);
 const hasSlug=/^(dp|gp)$/i.test(segments[1]||""),raw=hasSlug?segments[0]:"";let title="";
 if(raw&&!/^(dp|gp|product|ap|s|signin|checkout|ref)$/i.test(raw)){
  try{const decoded=decodeURIComponent(raw);
   if(decoded.length<=250&&/^[\p{L}\p{N} ._-]+$/u.test(decoded)&&/[\p{L}]/u.test(decoded))title=decoded.replace(/[-_]+/g," ").replace(/\s+/g," ").trim();
  }catch{}
 }
 return {asin,sourceUrl:"https://www.amazon.com/dp/"+asin,title,provenance:"URL wording only — unverified",fitmentStatus:"unverified"};
}
function amazonCopiedDraft(text,url="",urlTitle=""){
 const spec=parse(text,url),link=amazonLinkDraft(spec.sourceUrl);urlTitle=clean(urlTitle)||(url?amazonLinkDraft(url).title:"");
 const count=(value,units=false)=>{const m=String(value||"").trim().match(units?/^([1-9]\d{0,4})\s*count$/i:/^([1-9]\d{0,4})$/);return m?m[1]:"";};
 return {asin:link.asin,sourceUrl:link.sourceUrl,title:spec.listingTitle||clean(urlTitle)||spec.description,titleProvenance:spec.listingTitle?"Copied listing title":clean(urlTitle)?"URL wording":"Derived from copied brand/part identity",description:spec.listingDescription||spec.itemHighlight||"",brand:spec.brand,manufacturer:spec.manufacturer,partNumber:spec.partNumber,manufacturerPartNumber:spec.manufacturerPartNumber,modelNumber:spec.modelNumber,oemPartNumber:spec.oemPartNumber,position:spec.position,weight:spec.weight,dimensions:spec.dimensions,upc:spec.upc,unitCount:spec.unitCount,packQuantity:count(spec.unitCount,true),numberOfPacks:count(spec.numberOfPacks),numberOfItems:count(spec.numberOfItems),includedComponents:spec.includedComponents,manufacturerWarranty:spec.manufacturerWarranty,listingRank:spec.listingRank,listingReviews:spec.listingReviews,warnings:spec.warnings,provenance:"Owner-copied listing details — unverified",fitmentStatus:"unverified"};
}

const AMAZON_LISTING_FIELDS=Object.freeze(["title","titleProvenance","description","brand","manufacturer","partNumber","manufacturerPartNumber","modelNumber","oemPartNumber","position","weight","dimensions","upc","unitCount","packQuantity","numberOfPacks","numberOfItems","includedComponents","manufacturerWarranty","listingRank","listingReviews"]);
function mergeAmazonCopiedListing(current={},copied){
 if(!copied?.asin||!copied.sourceUrl)throw Error("A product ASIN is required.");
 if(current.asin&&current.asin!==copied.asin)throw Error("Copied ASIN differs from current listing. Review the product link.");
 const listing={...current,asin:copied.asin,sourceUrl:copied.sourceUrl,provenance:"Owner-copied listing details — unverified"},conflicts=[],conflictDetails=[];
 for(const key of AMAZON_LISTING_FIELDS){const value=clean(copied[key]);if(!value)continue;const old=clean(listing[key]);if(old&&old!==value){conflicts.push(key);conflictDetails.push(key+" (copied: "+value.slice(0,200)+")");continue;}listing[key]=value;}
 return {listing,conflicts,conflictDetails,warnings:Array.isArray(copied.warnings)?copied.warnings:[]};
}

function parse(text,url="",title=""){
 const raw=clean(text);if(!raw||raw.length>20000)throw Error("Paste product specifications (maximum 20,000 characters).");
 const data={},warnings=[],unmapped=[];let pending="",rank=[];
 const set=(k,v)=>{v=clean(v).replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g,"$1").replace(/\\#/g,"#");if(!v)return;if(v.length>1500)throw Error("Product field is too long.");if(data[k]&&data[k]!==v){warnings.push("Conflicting "+k+" values; review original listing.");if(k==="asin"||k==="manufacturerPartNumber")throw Error("Conflicting "+k+" values in pasted specifications.");return;}data[k]=v;};
 for(const original of raw.split(/\r?\n/)){
  let line=clean(original).replace(/^\d+\.\s*/,"").replace(/^[-*]\s+/,"").trim();
  if(!line||/^[-|:\s]+$/.test(line)||/^#{1,6}\s/.test(line)||/^additional information$/i.test(line))continue;
  let parts=line.startsWith("|")?line.slice(1).replace(/\|$/,"").split("|"):line.includes("\t")?line.split(/\t+/):null;
  let k=parts&&knownKey(parts[0]),v=parts&&parts.slice(1).join(" ").trim();
  if(!k){const m=line.match(/^([^:]{1,50}):\s*(.*)$/);if(m&&knownKey(m[1])){k=knownKey(m[1]);v=m[2];}}
  if(!k&&knownKey(line)){k=knownKey(line);v="";}
  if(k){pending=k;if(v){set(k,v);if(k!=="rank")pending="";}continue;}
  if(pending==="rank"&&/^\\?#?[\d,]+\s+in\s/i.test(line)){rank.push(line.replace(/\\#/g,"#").replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g,"$1"));continue;}
  if(pending&&pending!=="rank"){set(pending,line);pending="";continue;}
  if(unmapped.length<20)unmapped.push(line.slice(0,200));
 }
 if(rank.length)data.rank=[data.rank,...rank].filter(Boolean).join("\n");
 if(data.asin){data.asin=data.asin.toUpperCase();if(!/^[A-Z0-9]{10}$/.test(data.asin))throw Error("Invalid ASIN.");}
 const fromUrl=amazonAsin(url);if(fromUrl&&data.asin&&fromUrl!==data.asin)throw Error("ASIN does not match the Amazon product link.");
 const asin=data.asin||fromUrl||"";
 if(!data.manufacturerPartNumber&&!data.modelNumber&&!asin)throw Error("No manufacturer part number, model number or ASIN found.");
 const partNumber=data.manufacturerPartNumber||data.modelNumber||"";
 const description=clean(title)||data.title||[data.brand||data.manufacturer,partNumber].filter(Boolean).join(" ")||asin;
 if(description.length>250)throw Error("Product title is too long.");
 if(data.oemPartNumber)warnings.push("OEM part number is an Amazon listing claim, not verified original-equipment interchange.");
 warnings.push("Product specifications do not establish vehicle fitment, physical stock, purchase cost or receipt.");
 return {schemaVersion:1,provider:"Amazon",asin,sourceUrl:asin?"https://www.amazon.com/dp/"+asin:"",description,partNumber,manufacturer:data.manufacturer||"",brand:data.brand||"",modelNumber:data.modelNumber||"",manufacturerPartNumber:data.manufacturerPartNumber||"",oemPartNumber:data.oemPartNumber||"",position:data.position||"",weight:data.weight||"",dimensions:data.dimensions||"",listingReviews:data.reviews||"",listingRank:data.rank||"",dateFirstAvailable:data.dateFirstAvailable||"",listingTitle:data.title||"",listingDescription:data.listingDescription||"",upc:data.upc||"",unitCount:data.unitCount||"",numberOfPacks:data.numberOfPacks||"",numberOfItems:data.numberOfItems||"",itemHighlight:data.itemHighlight||"",includedComponents:data.includedComponents||"",manufacturerWarranty:data.manufacturerWarranty||"",fitmentStatus:"unverified",warnings,unmapped,rawText:raw};
}

// Generic pasted product evidence. Keep the original text and arbitrary labeled
// attributes; never interpret retailer SKUs or descriptions as manufacturer IDs.
function parseImport(text,url="",title=""){
 const raw=clean(text),link=clean(url);let u=null;
 if(link){try{u=new URL(link);}catch{throw Error("Enter a valid HTTPS product or specification link.");}if(u.protocol!=="https:"||u.username||u.password||u.port)throw Error("Enter a public HTTPS product or specification link.");}
 if((u&&["amazon.com","www.amazon.com","m.amazon.com","smile.amazon.com"].includes(u.hostname))||(!u&&/^\s*(?:\|\s*|\d+\.\s*)?ASIN\s*(?::|\||\t)\s*[A-Z0-9]{10}\b/im.test(raw)))return parse(raw,link,title);
 if(!raw||raw.length>20000)throw Error("Paste product specifications (maximum 20,000 characters).");
 const attributes=[],seen=new Set(),ids={},warnings=[];
 const aliases={"manufacturer":"manufacturer","brand":"brand","product title":"title","product name":"title","title":"title","manufacturer part number":"partNumber","mpn":"partNumber","part number":"partNumber","part #":"partNumber","model number":"modelNumber","model":"modelNumber","item model number":"modelNumber","upc":"barcode","ean":"barcode","gtin":"barcode","upc / gtin":"barcode","barcode":"barcode"};
 for(const original of raw.split(/\r?\n/)){
  const line=clean(original).replace(/^[-*]\s+/,"");if(!line||/^[-|:\s]+$/.test(line))continue;
  const cells=line.startsWith("|")?line.slice(1).replace(/\|$/,"").split("|"):line.includes("\t")?line.split(/\t+/):null,colon=line.match(/^([^:]{1,100}):\s*(.+)$/);
  const name=clean(cells?cells[0]:colon?.[1]),value=clean(cells?cells.slice(1).join(" "):colon?.[2]);if(!name||!value||name.length>100||value.length>2000||/^[-: ]+$/.test(value))continue;
  const key=JSON.stringify([name.toLowerCase(),value]);if(!seen.has(key)&&attributes.length<100){seen.add(key);attributes.push({name,value});}
  const k=aliases[label(name)];if(!k)continue;
  if(ids[k]&&identity(ids[k])!==identity(value)){
   if(["partNumber","barcode","modelNumber","brand","manufacturer"].includes(k))throw Error("Conflicting "+name+" values; review the source.");warnings.push("Multiple product titles — verify the selected identity.");continue;
  }
  ids[k]=value;
 }
 const partNumber=ids.partNumber||ids.modelNumber||"",barcode=ids.barcode||"",description=clean(title)||ids.title||[ids.brand||ids.manufacturer,partNumber].filter(Boolean).join(" ")||barcode;
 if(!description||description.length>250)throw Error("Enter a product title (maximum 250 characters).");
 if(partNumber.length>120||String(ids.brand||"").length>150||String(ids.manufacturer||"").length>150)throw Error("Product identity field is too long.");
 if(barcode){const digits=[...barcode].map(Number);if(!/^\d{8}$|^\d{12,14}$/.test(barcode)||digits.some(Number.isNaN)||digits.reduce((n,d,i)=>n+d*((digits.length-1-i)%2?3:1),0)%10!==0)throw Error("Enter a valid UPC/EAN/GTIN.");}
 warnings.push("Manually copied specifications are source evidence only; verify identity and fitment. No stock, purchase or cost is recorded.");
 return {schemaVersion:1,provider:"Manual specifications",sourceUrl:u?.href||"",sourceKey:"manual:"+identity(partNumber)+":"+barcode+":"+identity(description),title:description,description,partNumber,barcode,brand:ids.brand||"",manufacturer:ids.manufacturer||"",modelNumber:ids.modelNumber||"",attributes,rawText:raw,productDescription:"",fitmentStatus:"unverified",warnings,linkOnly:false,listingReference:false};
}

// Copied Amazon order-history hyperlinks are references, not receipts.
function parseListingLinks(text){
 const groups=new Map();
 for(const line of String(text||"").split(/\r?\n/)){
  for(const m of line.matchAll(/\[([^\]\r\n]{1,1500})\]\((https:\/\/[^\s)]+)\)/gi)){
   let asin;try{asin=amazonAsin(m[2]);}catch{continue;}
   const title=clean(m[1]),url=new URL(m[2]),ref=url.searchParams.get("ref_")||"";
   if(!groups.has(asin))groups.set(asin,{asin,titles:[],orderedTitles:[]});
   const row=groups.get(asin);
   if(!/^image$/i.test(title)&&!/^https?:\/\//i.test(title)){
    if(!row.titles.includes(title))row.titles.push(title);
    if(/ppx_printOD_title/i.test(ref)&&!row.orderedTitles.includes(title))row.orderedTitles.push(title);
   }
  }
 }
 if(!groups.size)return [];
 if(groups.size>100)throw Error("Review at most 100 linked products per import.");
 return [...groups.values()].map(row=>{
  const title=row.orderedTitles[0]||row.titles[0]||row.asin;
  const codes=new Set();
  for(const t of row.titles){
   const hit=t.match(/\b(?:(?:PowerStop|Autospecialty)\b.{0,100}?\b(KOE\d+)|ACDelco\b.{0,45}?\b(\d+E\d+)|Wagner\b.{0,50}?\b(Z\d+)|Raybestos\b.{0,140}?\b(H\d+)|WIX\b.{0,30}?\b(\d{4,}[A-Z0-9]*))\b/i);
   if(hit)codes.add(hit.slice(1).find(Boolean).toUpperCase());
  }
  const partNumber=codes.size===1?[...codes][0]:"";
  const automotive=!!partNumber||/\b(?:brake (?:pad|shoe|rotor|hardware|kit|wheel cylinder)s?|drum brake|parking brake|alternator|oxygen sensor|spark plug|oil filter|water pump)\b/i.test(row.titles.join(" "));
  const spec=parse("ASIN: "+row.asin+(partNumber?"\nManufacturer Part Number: "+partNumber:""),"https://www.amazon.com/dp/"+row.asin,title.slice(0,250));
  spec.listingTitles=row.titles.map(t=>t.slice(0,500));
  spec.titleDerivedPartNumber=!!partNumber;
  spec.listingReference=true;
  spec.linkOnly=!row.titles.length;
  spec.warnings=[...spec.warnings,"Copied listing titles are not independently verified specifications. No purchase quantity or price was provided."];
  if(codes.size>1)spec.warnings.push("Conflicting title-derived part numbers; verify manually.");
  return {spec,automotive,conflicting:codes.size>1};
 });
}
// A reference-only enrichment must not erase previously captured specifications or stock.
function mergeListingReference(part,spec){
 const prior=part.productSpec;
 if(matchEvidence(spec,part).startsWith("Conflicting"))throw Error("Product identity conflicts with the existing record. Verify before linking.");
 if(part.partNumber&&spec.partNumber&&identity(part.partNumber)!==identity(spec.partNumber))throw Error("Manufacturer part number differs from this record. Verify the correct part.");
 if(prior?.asin&&prior.asin!==spec.asin)throw Error("ASIN differs from the saved listing. Review identity before replacing.");
 const productSpec={...spec,...prior,asin:spec.asin,sourceUrl:spec.sourceUrl,listingTitles:[...new Set([...(prior?.listingTitles||[]),...spec.listingTitles])].slice(0,20),importedAt:prior?.importedAt||new Date().toISOString()};
 return {...part,productSpec};
}

 // Recognize only explicit label evidence. OCR substitutions are constrained to units/grades.

 // Turn repeated, noisy fluid-label OCR into reviewable facts. Do not treat vehicle
 // makes, label artwork, generic marketing claims or container size as verified fitment.
 function otherFluidLabelRecognition(raw){
  const s=String(raw||"").toUpperCase().replace(/[‐‑–—]/g,"-"),attrs=[],put=(name,value)=>{if(value)attrs.push({name,value});};
  const types=[
   ["coolant","Antifreeze / coolant",/\bANTIFREE[Z2]E\b|\bCOOLANT\b/],
   ["brake-fluid","Brake fluid",/\bBRAKE\s+FLUID\b/],
   ["transmission-fluid","Transmission fluid",/\b(?:TRANSMISSION\s+FLUID|ATF|CVT\s+FLUID)\b/],
   ["gear-oil","Gear oil",/\bGEAR\s+OIL\b|\bDIFFERENTIAL\s+FLUID\b/],
   ["power-steering-fluid","Power steering fluid",/\bPOWER\s+STEERING\s+FLUID\b/],
   ["washer-fluid","Washer fluid",/\b(?:WINDSHIELD|WINDSCREEN)\s+WASHER\s+FLUID\b/]
  ].filter(t=>t[2].test(s));
  if(types.length!==1||/\b(?:COOLANT|FLUID|OIL)\s+(?:PUMP|FILTER|SENSOR|RESERVOIR|TESTER|ADDITIVE)\b/.test(s))return {recognized:false,text:raw,title:"",attributes:[]};
  const [category,type]=types[0],explicit=String(raw).match(/^\s*Brand:\s*([^\r\n]+)/im)?.[1]?.trim()||"";
  const valvoline=/\bVALV[O0]L[I1]NE\b/.test(s),asian=/\bASIAN\s+VEHICLE\b/.test(s);
  // EREX/TEREX are recurring OCR errors on this label. Only resolve them when
  // corroborated by the Valvoline brand and Asian Vehicle coolant family.
  const zerex=/\bZEREX\b/.test(s)||(category==="coolant"&&valvoline&&asian&&/\b(?:EREX|TEREX)\b/.test(s));
  const brands=[["Valvoline",/\bVALV[O0]L[I1]NE\b/],["Prestone",/\bPRESTONE\b/],["PEAK",/\bPEAK\b/],["Kirkland Signature",/\bKIRKLAND\b/],["Castrol",/\bCASTROL\b/],["Mobil 1",/\bMOBIL\s*1\b/],["Pennzoil",/\bPENNZOIL\b/],["Lucas",/\bLUCAS\b/],["Super Tech",/\bSUPER\s*TECH\b/],["Motorcraft",/\bMOTORCRAFT\b/],["ACDelco",/\bACDELCO\b/]].filter(([,re])=>re.test(s));
  const brand=explicit||(zerex?"ZEREX":brands.length===1?brands[0][0]:"");
  const line=category==="coolant"&&asian?"Asian Vehicle":String(raw).match(/^\s*Product line:\s*([^\r\n]+)/im)?.[1]?.trim()||"";
  const groups=[],factors={qt:946.352946,gal:3785.411784,l:1000,ml:1,"fl oz":29.5735295625};
  for(const x of s.matchAll(/(?:^|[^\d.])(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:US\s*)?[°:;]?\s*(FL\.?\s*OZ\.?|FLUID\s+OUNCES?|QT|QTS|QUARTS?|GAL|GALLONS?|LITERS?|LITRES?|ML|L)\b/g)){
   const amount=Number(x[1].replace(",",".")),unit=/^Q/.test(x[2])?"qt":/^GAL/.test(x[2])?"gal":/^FL/.test(x[2])?"fl oz":x[2]==="ML"?"ml":"l",ml=amount*factors[unit];
   if(!(amount>0&&ml<=100000))continue;
   let group=groups.find(g=>Math.abs(g.ml-ml)/g.ml<=.03);if(!group){group={ml,units:new Set(),reads:[]};groups.push(group);}
   group.units.add(unit);group.reads.push({amount,unit});
  }
  groups.sort((a,b)=>b.units.size-a.units.size);
  const choice=groups[0]&&(!groups[1]||groups[0].units.size>groups[1].units.size)?groups[0]:null;
  let measure=null,capacity="";
  if(choice){
   const gal=choice.reads.find(r=>r.unit==="gal"),qt=choice.reads.find(r=>r.unit==="qt"),litre=choice.reads.find(r=>r.unit==="l"),fl=choice.reads.find(r=>r.unit==="fl oz");
   // A clearly read 3.78 L is the rounded label equivalent of one US gallon.
   // Keep the original metric value alongside the normalized package unit.
   const gallonEquivalent=litre&&Math.abs(litre.amount*1000-3785.411784)/3785.411784<.006?{amount:1,unit:"gal"}:null;
   measure=category==="coolant"||category==="washer-fluid"?gal||gallonEquivalent||qt||litre||fl||choice.reads[0]:qt||gal||fl||litre||choice.reads[0];
   capacity=measure.amount+" "+({gal:"US gal",qt:"US qt",l:"L",ml:"mL","fl oz":"US fl oz"}[measure.unit]);
   if(litre&&measure.unit!=="l")capacity+=" / "+litre.amount+" L";
  }
  put("Brand",brand);if(zerex&&valvoline)put("Manufacturer brand","Valvoline");put("Product type",type);put("Product line",line);
  let variant="",formulation="";
  if(category==="coolant"){
   const premix=/\b50\s*\/\s*50\b/.test(s),concentrate=/\bCONCENTRATE\b/.test(s)&&!/\b(?:NOT|NON)\s+CONCENTRATE\b/.test(s);
   const concentration=premix&&!concentrate?"50/50 prediluted":concentrate&&!premix?"Concentrate":"";
   put("Concentration",concentration);
   const makes=[["Honda",/\bHONDA\b/],["Hyundai",/\bHYUNDA[IY]\b/],["Nissan",/\bNISSAN\b/],["Subaru",/\bSUBARU\b/],["Toyota",/\bTOYOTA\b/],["Mazda",/\bMAZDA\b/],["Kia",/\bKIA\b/],["Mitsubishi",/\bMITSUBISHI\b/],["Ford",/\bFORD\b/],["GM",/\bGM\b/]].filter(([,re])=>re.test(s)).map(([make])=>make);
   const claims=makes.join(", ");put("Vehicle makes listed (label claim)",claims);
   const borate=/\bBORATE\s+FREE\b/.test(s),silicate=/\bSILICATE\s+(?:&|AND)?\s*(?:BORATE\s+)?FREE\b/.test(s);
   formulation=[silicate&&"Silicate free",borate&&"Borate free"].filter(Boolean).join("; ");put("Formula",formulation);
   const color=String(raw).match(/^\s*Coolant color:\s*(Blue|Red|Pink|Green|Orange|Yellow|Purple)\s*$/im)?.[1]||"";put("Coolant color",color);
   if(/\bDO\s+NOT\s+ADD\s+WATER\b/.test(s))put("Label instruction","Do not add water");
   // Variant must be more specific than generic coolant. Never infer color from packaging.
   if(line&&concentration&&(claims||color))variant=[line,concentration,claims,color].join("|");
   put("Guarantee shown",/\b150[,. ]?000\s+MILES\b/.test(s)&&/\b5\s+YEARS?\b/.test(s)?"5 years / 150,000 miles":"");
  }else if(category==="brake-fluid"){
   const grades=[...new Set([...s.matchAll(/\bDOT\s*[- ]?\s*(3|4|5\.1|5)(?![\d.])/g)].map(x=>"DOT "+x[1]))];const grade=grades.length===1?grades[0]:"";put("Fluid specification",grade);variant=grade;
  }else if(category==="transmission-fluid"){
   const grades=[...new Set([...s.matchAll(/\b(?:DEXRON\s*[- ]?\s*(?:VI|III|II)|MERCON\s*(?:LV|ULV|V)|ATF\s*[- ]?\s*WS|CVT\s*[- ]?\s*(?:NS-2|NS-3))\b/g)].map(x=>x[0].replace(/\s+/g," ")))];const grade=grades.length===1?grades[0]:"";put("Fluid specification",grade);variant=grade;
  }else if(category==="gear-oil"){
   const grades=[...new Set([...s.matchAll(/\b(\d{2,3})W\s*[- ]?\s*(\d{2,3})\b/g)].map(x=>x[1]+"W-"+x[2]))],apis=[...new Set([...s.matchAll(/\bGL\s*[- ]?\s*([45])\b/g)].map(x=>"GL-"+x[1]))];const grade=grades.length===1?grades[0]:"",api=apis.length===1?apis[0]:"";put("SAE viscosity",grade);put("Fluid specification",api);if(grade&&api)variant=grade+"|"+api;
  }else put("Fluid specification",String(raw).match(/^\s*Fluid specification:\s*([^\r\n]+)/im)?.[1]?.trim()||"");
  put("Package capacity",capacity);
  const title=[brand,line,type,attrs.find(a=>a.name==="Concentration"||a.name==="Fluid specification")?.value,capacity?capacity.split(" / ")[0]:""].filter(Boolean).join(" ");
  return {recognized:true,title,attributes:attrs,text:attrs.map(a=>a.name+": "+a.value).join("\n"),measure,brand,category,variant,formulation};
 }
 function reviewedLabelKey(label){
  if(!label.recognized||!label.brand||!label.measure)return "";
  const factor={qt:946.352946,gal:3785.411784,l:1000,ml:1,"fl oz":29.5735295625}[label.measure.unit];if(!factor)return "";
  const size=Math.round(label.measure.amount*factor/10);
  if(label.category){return label.variant&&(label.category==="coolant"||label.attributes?.some(a=>a.name==="Product line"&&a.value))?[identity(label.brand),identity(label.category),identity(label.variant),size].join(":"):"";}
  return label.grade&&label.formulation?[identity(label.brand),identity(label.grade),identity(label.formulation),size].join(":"):"";
 }

 function labelRecognition(text){
  const raw=String(text||""),s=raw.toUpperCase().replace(/[‐‑–—]/g,"-"),attrs=[],put=(name,value)=>{if(value)attrs.push({name,value});};
  const brands=[["Kirkland Signature",/\bKIRKLAND\b/],["Mobil 1",/\bMOBIL\s*1\b/],["Mobil",/\bMOBIL\b/],["Castrol",/\bCASTROL\b/],["Pennzoil",/\bPENNZOIL\b/],["Valvoline",/\bVALVOLINE\b/],["Shell Rotella",/\bROTELLA\b/],["Super Tech",/\bSUPER\s*TECH\b/],["Royal Purple",/\bROYAL\s+PURPLE\b/],["Liqui Moly",/\bLIQUI\s+MOLY\b/],["Amsoil",/\bAMSOIL\b/],["Motul",/\bMOTUL\b/],["Toyota",/\bTOYOTA\b/],["Subaru",/\bSUBARU\b/]];
  const explicitBrand=raw.match(/^\s*Brand:\s*([^\r\n]+)/im)?.[1]?.trim(),found=brands.filter(([,re])=>re.test(s)),brand=explicitBrand|| (found.length===1?found[0][0]:found.length===2&&found[0][0]==="Mobil 1"&&found[1][0]==="Mobil"?"Mobil 1":"");
  const oil=/\b(?:MOTOR|ENGINE)\s+O[I1L]L\b/.test(s)&&!/\b(?:OIL FILTER|OIL PUMP|OIL ADDITIVE)\b/.test(s);
  if(!oil)return otherFluidLabelRecognition(raw);
  const grades=[...new Set([...s.matchAll(/\b([O0]|\d{1,2})\s*W\s*[- ]?\s*(\d{2})\b/g)].map(x=>x[1].replace("O","0")+"W-"+x[2]))],grade=grades.length===1?grades[0]:"";
  const synthetic=/\bFULL\s+SYNTHETIC\b|\b100\s*%\s*SYNTHETIC\b/.test(s),blend=/\bSYNTHETIC\s+BLEND\b/.test(s),conventional=/\bCONVENTIONAL\b/.test(s),formulation=[synthetic&&"Full synthetic",blend&&"Synthetic blend",conventional&&"Conventional"].filter(Boolean);
  const groups=[];
  for(const x of s.matchAll(/(?:^|[^\d.])(\d{1,3}(?:[.,]\d{1,3})?)\s*(?:US\s*)?[°:;]?\s*(QT|QTS|QUARTS?|OT|GAL|GALLONS?|LITERS?|LITRES?|L)\b/g)){
   const amount=Number(x[1].replace(",",".")),unit=/^(QT|QUART|OT)/.test(x[2])?"qt":/^GAL/.test(x[2])?"gal":"l",ml=amount*({qt:946.352946,gal:3785.411784,l:1000}[unit]);if(!(amount>0&&ml<=100000)||x[2]==="OT"&&!/US\s*OT/i.test(x[0]))continue;
   let group=groups.find(g=>Math.abs(g.ml-ml)/g.ml<=.03);if(!group){group={ml,units:new Set(),reads:[],exact:false};groups.push(group);}
   group.units.add(unit);group.reads.push({amount,unit});if(x[2]!=="OT")group.exact=true;
  }
  groups.sort((a,b)=>b.units.size-a.units.size);const choice=groups[0]&&groups[0].exact&&(!groups[1]||groups[0].units.size>groups[1].units.size)?groups[0]:null;
  let capacity="",measure=null;if(choice){let q=choice.reads.find(r=>r.unit==="qt"),gal=choice.reads.find(r=>r.unit==="gal"),litre=choice.reads.find(r=>r.unit==="l");if(!q&&gal)q={amount:gal.amount*4,unit:"qt"};measure=q||litre||gal;capacity=measure.amount+" "+(measure.unit==="qt"?"US qt":measure.unit.toUpperCase());if(litre&&measure.unit!=="l")capacity+=" / "+litre.amount+" L";if(gal&&measure.unit!=="gal")capacity+=" / "+gal.amount+" US gal";}
  put("Brand",brand);put("Product type","Motor oil");put("Formulation",formulation.length===1?formulation[0]:"");put("SAE viscosity",grade);put("Package capacity",capacity);
  const dexos=/\bDEXOS\s*["'™®.\s-]*1\b/.test(s);if(dexos)put("Approval",/\bGEN\s*[- ]?\s*3\b/.test(s)?"dexos1 Gen 3":"dexos1");
  put("API certification",/\bAPI\s+SQ\b/.test(s)?"API SQ":/\bAPI\s+SP\b/.test(s)?"API SP":"");put("ILSAC",/\bGF\s*[- ]?7A\b/.test(s)?"GF-7A":/\bGF\s*[- ]?6A\b/.test(s)?"GF-6A":"");
  const title=[brand,formulation.length===1?formulation[0]:"",grade,"Motor Oil",capacity?capacity.split(" / ")[0]:""].filter(Boolean).join(" ");
  return {recognized:true,title,attributes:attrs,text:attrs.map(a=>a.name+": "+a.value).join("\n"),measure,brand,grade,formulation:formulation.length===1?formulation[0]:""};
 }
 // Combine independently decoded retail barcode and explicit printed identifiers
 // with the structured label. Never turn unlabeled batch numbers into MPNs.
 function photoLabelReview(text,decodedBarcode=""){
  const raw=String(text||""),label=labelRecognition(raw);
  const code=String(decodedBarcode||"").trim(),valid=/^(?:\d{8}|\d{12,14})$/.test(code)&&[...code].reduce((n,d,i)=>n+Number(d)*((code.length-1-i)%2?3:1),0)%10===0;
  const numbers=[...new Set([...raw.matchAll(/\b(?:MANUFACTURER\s+PART\s*(?:NUMBER|NO\.?|#)|PART\s*(?:NUMBER|NO\.?|#)|MPN)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{3,24})(?![A-Z0-9-])/gi)].map(m=>m[1].toUpperCase()).filter(n=>/\d/.test(n)))];
  const partNumber=numbers.length===1?numbers[0]:"",barcode=valid?code:"";
  const source=label.recognized?label.text:raw;
  const identifiers=[barcode&&"GTIN: "+barcode,partNumber&&"Manufacturer part number: "+partNumber].filter(Boolean);
  const reviewText=label.recognized?[source,...identifiers].filter(Boolean).join("\n"):[...identifiers,source].filter(Boolean).join("\n");
  const complete=!!(label.recognized&&label.brand&&(label.variant||label.grade&&label.formulation)&&(barcode||partNumber||reviewedLabelKey(label)));
  return {...label,text:reviewText,barcode,partNumber,complete,signature:JSON.stringify([label.attributes,barcode,partNumber])};
 }
 function labelImport(text,url="",title=""){
  const spec=parseImport(text,url,title);
  if(spec.provider!=="Manual specifications")return spec;
  const get=name=>spec.attributes.filter(a=>identity(a.name)===identity(name)).map(a=>a.value).join("\n");
  const names=["Product type","Product line","Formulation","SAE viscosity","Package capacity","Concentration","Vehicle makes listed (label claim)","Formula","Coolant color","Fluid specification"];
  const label=labelRecognition(["Brand: "+(spec.brand||""),...names.map(name=>get(name)?name+": "+get(name):"")].join("\n"));
  const key=reviewedLabelKey(label);if(!key)return label.recognized?{...spec,labelCategory:label.category||"engine-oil"}:spec;
  return {...spec,labelIdentity:{key,brand:label.brand,grade:label.grade||"",formulation:label.formulation||"",category:label.category||"engine-oil",variant:label.variant||"",measure:label.measure,packageSizeLabel:get("Package capacity")},warnings:[...spec.warnings,"Label-derived identity: verify brand, exact product variant and package capacity. A barcode or manufacturer number is not inferred. Listed vehicle makes are label claims, not verified fitment."]};
 }

function matchEvidence(spec,part){
 if(!part||part.componentConversion)return "";
 if(spec.labelIdentity&&!spec.partNumber&&!spec.barcode){const stored=(part.publicProductSpecs||[]).map(p=>p.labelIdentity).filter(Boolean);if(stored.some(l=>l.key===spec.labelIdentity.key))return "Matching reviewed label identity — verify package";const label=labelRecognition([part.description,part.vendor,part.packageSizeLabel,part.barcodeProductSpec?.brand,part.barcodeProductSpec?.size].filter(Boolean).join("\n"));if(reviewedLabelKey(label)===spec.labelIdentity.key)return "Matching label details — verify package";return "";}
 if(spec.provider==="Public product page"||spec.provider==="Manual specifications"){
  const gtinKey=v=>{const code=String(v||"").trim();return /^(?:\d{8}|\d{12,14})$/.test(code)&&[...code].reduce((n,d,i)=>n+Number(d)*((code.length-1-i)%2?3:1),0)%10===0?code.padStart(14,"0"):code;};
  const number=identity(spec.partNumber),storedNumber=identity(part.partNumber),code=gtinKey(spec.barcode),storedCodes=[part.barcode,...(Array.isArray(part.barcodes)?part.barcodes:[]),part.barcodeProductSpec?.barcode,...(part.publicProductSpecs||[]).map(x=>x.barcode)].map(gtinKey).filter(Boolean);
  const exactCode=code&&storedCodes.includes(code),exactNumber=number&&storedNumber===number;
  if(!exactCode&&!exactNumber)return "";
  const brand=identity(spec.brand||spec.manufacturer),storedBrand=identity(part.productSpec?.brand||part.brand||part.manufacturer||part.barcodeProductSpec?.brand||part.publicProductSpecs?.find(x=>x.brand)?.brand);
  if((code&&storedCodes.length&&!exactCode)||(number&&storedNumber&&number!==storedNumber)||(brand&&storedBrand&&brand!==storedBrand))return "Conflicting identity — review existing record";
  return exactCode?"Exact barcode":brand&&storedBrand?"Manufacturer number + brand":"Exact manufacturer number — existing record has no verified brand";
 }
 const asin=spec.asin&&part.productSpec?.asin===spec.asin;
 const number=identity(spec.partNumber),partNumber=identity(part.partNumber);
 const exactNumber=!!number&&number===partNumber;
 const brand=identity(spec.brand||spec.manufacturer),storedBrand=identity(part.productSpec?.brand||part.brand||part.manufacturer||part.productSpec?.manufacturer);
 if(!asin&&!exactNumber)return "";
 const conflict=(spec.asin&&part.productSpec?.asin&&part.productSpec.asin!==spec.asin)||(number&&partNumber&&number!==partNumber)||(brand&&storedBrand&&brand!==storedBrand&&identity(spec.manufacturer)!==storedBrand&&identity(part.productSpec?.manufacturer)!==brand);
 return conflict?"Conflicting identity — review existing record":asin?"Exact ASIN":brand&&storedBrand?"Manufacturer number + brand":"Exact manufacturer number — existing record has no verified brand";
}
function isAutomotive(spec){
 return /\b(?:brake (?:pad|shoe|rotor|hardware|kit|wheel cylinder)s?|drum brake|parking brake|alternator|oxygen sensors?|air[ /-]fuel(?: ratio)? sensors?|spark plugs?|oil filters?|water pumps?)\b/i.test([spec.description,...(spec.listingTitles||[])].join(" "));
}
function isSetListing(spec){
 const title=String(spec.description||"");
 return /\b(?:\d+\s*(?:pcs?|pieces?|pack)\b|set of \d+|pair of|sensor set|sensor kit)\b/i.test(title)||(/\bupstream\b/i.test(title)&&/\bdownstream\b/i.test(title));
}
function relatedSetSuggestions(spec,parts=[]){
 if(!spec.listingRetrievedAt||!isSetListing(spec))return [];
 const text=String(spec.description||"").toUpperCase();
 const titleNumbers=new Set((text.match(/\b[A-Z0-9]+(?:[-/][A-Z0-9]+)*\b/g)||[]).filter(t=>/\d/.test(t)&&/[A-Z]/.test(t)).map(identity).filter(t=>t.length>=5&&t!==identity(spec.asin)));
 return parts.filter(p=>{
  if(!p||matchEvidence(spec,p))return false;
  const number=identity(p.partNumber);
  return (p.componentConversion&&(p.productSpec?.asin===spec.asin||number&&number===identity(spec.partNumber)))||(number&&titleNumbers.has(number));
 }).map(p=>({id:p.id,description:p.description,reason:p.componentConversion?"Existing set parent — review component history before importing":"Number referenced in set listing — review as related part, not a verified set match"}));
}
function lookupSuggestions(spec,parts=[]){
 const number=String(spec.partNumber||"").trim().toUpperCase(),brand=String(spec.brand||spec.manufacturer||"").trim().toUpperCase();
 if(!number)return [];
 const tokens=s=>String(s||"").toUpperCase().match(/[A-Z0-9]+/g)||[];
 const descriptions=parts.filter(p=>!p.componentConversion&&!matchEvidence(spec,p)&&!identity(p.partNumber)&&tokens(p.description).includes(number)&&(!brand||tokens(p.description).includes(brand))).map(p=>({id:p.id,description:p.description,reason:"Part number appears in existing description; confirm manually"}));
 return [...new Map([...descriptions,...relatedSetSuggestions(spec,parts)].map(p=>[p.id,p])).values()];
}
// Researched public catalog references: exact retailer product identifier, not live price/stock or an MPN.
const catalogReferences={
 "costco.com:100527865":{provider:"Public product page",schemaVersion:1,sourceUrl:"https://www.costco.com/p/-/100527865",title:"Kirkland Signature 5W-30 Full Synthetic Motor Oil, 5-quart, 2-pack",description:"Kirkland Signature 5W-30 Full Synthetic Motor Oil, 5-quart, 2-pack",brand:"Kirkland Signature",partNumber:"",barcode:"",sku:"997930",retailerProductId:"100527865",retailerIdentityOnly:true,catalogReviewedAt:"2026-12-09",listingEvidence:"Previously researched Costco catalog reference; not a live retrieval.",imageUrl:"https://gdx-assets.costco.com/adobe/assets/urn%3Aaaid%3Aaem%3Afb77adf6-9ee2-4ea1-8140-2ee291261604/as/997930-847__1.avif?fit=contain&height=1024&width=1024",attributes:[{name:"Oil type",value:"Full synthetic"},{name:"Viscosity",value:"5W-30"},{name:"Container type",value:"Jug"},{name:"Container size",value:"5 US qt"},{name:"Containers per retail package",value:"2"},{name:"Total nominal package volume",value:"10 US qt"}],linkOnly:false,listingReference:false}
};
function researchedCatalogReference(value){
 try{const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password||u.port||!["www.costco.com","costco.com"].includes(u.hostname))return null;
 const id=u.pathname.match(/^\/(?:[^/]*\.)?product\.(\d+)\.html$/i)?.[1]||u.pathname.match(/^\/p\/-\/(?:[^/]+\/)?(\d+)\/?$/i)?.[1]||u.pathname.match(/^\/\.product\.(\d+)\.html$/i)?.[1];
 const entry=catalogReferences["costco.com:"+id];return entry?JSON.parse(JSON.stringify(entry)):null;
 }catch{return null;}
}
const publicLookupCooldowns=new Map();
function publicRateLimitError(until){
 const error=Error("Retailer is temporarily limiting product lookups. Retry after "+new Date(until).toLocaleString()+", or enter copied product details without losing the URL.");
 error.code="RETAILER_RATE_LIMIT";error.retryAt=new Date(until).toISOString();return error;
}
async function retrieveListing(url,fetcher=root.fetch){
 const u=new URL(url);
 if(!["amazon.com","www.amazon.com","m.amazon.com","smile.amazon.com"].includes(u.hostname)){
  if(u.protocol!=="https:"||u.username||u.password||u.port)throw Error("Enter a public HTTPS product URL.");
  const reference=researchedCatalogReference(u.href);if(reference)return reference;
  const host=u.hostname.replace(/^www\./,""),stored=publicLookupCooldowns.get(host)||0;
  if(stored>Date.now())throw publicRateLimitError(stored);
  publicLookupCooldowns.delete(host);
  const response=await fetcher("/api/product-lookup/url",{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",headers:{"x-motornote-product-lookup":"1","Accept":"application/json","Content-Type":"application/json"},body:JSON.stringify({url:u.href})});
  const data=await response.json().catch(()=>null);
  if(response.status===429){
   const now=Date.now(),reported=Date.parse(data?.retryAt||""),header=response.headers.get("retry-after")||"",seconds=/^\d+$/.test(header)?Number(header):NaN,fromHeader=Number.isFinite(seconds)?now+seconds*1000:Date.parse(header);
   const until=Math.max(now+1000,...[reported,fromHeader].filter(t=>Number.isFinite(t)&&t<=8640000000000000),...(!Number.isFinite(reported)&&!Number.isFinite(fromHeader)?[now+60000]:[]));
   publicLookupCooldowns.set(host,until);throw publicRateLimitError(until);
  }
  if(!response.ok||!data)throw Error(data?.error||"Product lookup unavailable. Paste specifications instead.");
  const source=new URL(data.sourceUrl);
  const normalize=value=>{const x=new URL(value);for(const k of [...x.searchParams.keys()])if(!["productId","partNumber","pn","pk","cc","id","sku","pid"].includes(k))x.searchParams.delete(k);x.hash="";return x.href;};
  const requested=normalize(u.href),chain=data.redirectChain||[source.href],sameRetailer=x=>{const v=new URL(x);return v.protocol==="https:"&&!v.username&&!v.password&&!v.port&&v.hostname.replace(/^www\./,"")===u.hostname.replace(/^www\./,"");};
  const verified=Array.isArray(chain)&&chain.length>=1&&chain.length<=5&&chain[0]===requested&&chain[chain.length-1]===source.href&&new Set(chain).size===chain.length&&chain.every(sameRetailer)&&(!data.requestedUrl||data.requestedUrl===requested);
  if(data.provider!=="Public product page"||data.schemaVersion!==1||!verified||!data.description||(!data.partNumber&&!data.barcode))throw Error("Product lookup returned incomplete or unverified identity.");
  return data;
 }
 const asin=amazonAsin(url);
 // Amazon does not permit automated extraction. Canonical identity is local only;
 // retain the browser link, and let the owner copy product details or observed terms.
 const error=Error("Amazon is browser-only. Open the direct product page and copy Product details or enter your observed quote. No automated request was sent.");
 error.code="AMAZON_BROWSER_ONLY";error.sourceUrl="https://www.amazon.com/dp/"+asin;throw error;
}
function matches(spec,parts=[]){return parts.filter(p=>!!matchEvidence(spec,p));}
function applyToPart(part,spec,{existing=false,retailerConfirmed=false,manualConfirmed=false}={}){
 if(spec?.provider==="Manual specifications"){
  if(spec.schemaVersion!==1||!spec.description||!spec.rawText||!spec.sourceKey)throw Error("Review copied specifications first.");
  const identified=!!(spec.partNumber||spec.barcode),match=matchEvidence(spec,part);
  if(spec.labelIdentity&&!manualConfirmed)throw Error("Confirm the product label identity before saving.");
  if(!identified&&(!manualConfirmed||(!existing&&!spec.labelIdentity)))throw Error("Include a manufacturer part/model number or GTIN, or confirm specifications for an existing part.");
  if(existing&&spec.labelIdentity&&!identified&&(part.publicProductSpecs||[]).some(p=>p.labelIdentity&&p.labelIdentity.key!==spec.labelIdentity.key)&&!match)throw Error("Label differs from the saved product identity.");
  if(existing&&identified&&(!match||match.startsWith("Conflicting")))throw Error("Product identity differs from the saved inventory record.");
  const reviewed={...spec,manualReviewedAt:new Date().toISOString(),importedAt:new Date().toISOString()},saved=(part.publicProductSpecs||[]).filter(p=>spec.sourceUrl?p.sourceUrl!==spec.sourceUrl:!(!p.sourceUrl&&p.sourceKey===spec.sourceKey));
  const fields={publicProductSpecs:[...saved,reviewed]};
  if(existing)return {...part,...fields};
  return {...part,...fields,description:spec.description,partNumber:spec.partNumber||"",barcode:spec.barcode||"",vendor:spec.brand||spec.manufacturer||(spec.sourceUrl?new URL(spec.sourceUrl).hostname:""),quantity:0,unitCost:0,vehicleCompatibility:"",...(spec.labelIdentity?{inventoryClass:"consumable",consumableCategory:spec.labelIdentity.category,packageSizeLabel:spec.labelIdentity.packageSizeLabel,packageMeasure:{...spec.labelIdentity.measure,basis:"one-stock-unit",confirmed:true}}:spec.labelCategory?{inventoryClass:"consumable",consumableCategory:spec.labelCategory}:{})};
 }
 if(spec?.provider==="Public product page"){
  const retailerOnly=spec.retailerIdentityOnly===true&&!!spec.catalogReviewedAt&&!!spec.sku&&!!spec.retailerProductId;
  if(spec.schemaVersion!==1||spec.linkOnly||(!spec.listingRetrievedAt&&!spec.manualReviewedAt&&!retailerOnly)||!spec.description||(!spec.partNumber&&!spec.barcode&&!retailerOnly))throw Error("Retrieve or manually review product identity first.");
  if(retailerOnly&&(!existing||!retailerConfirmed||part.componentConversion||part.componentSource))throw Error("Select and confirm an existing inventory record for retailer-only evidence.");
  if(existing&&!retailerOnly&&(!matchEvidence(spec,part)||matchEvidence(spec,part).startsWith("Conflicting")))throw Error("Product identity differs from the saved inventory record.");
  const reviewed={...spec,importedAt:new Date().toISOString()},saved=(part.publicProductSpecs||[]).filter(p=>p.sourceUrl!==spec.sourceUrl);
  const fields={publicProductSpecs:[...saved,reviewed]};
  if(existing)return {...part,...fields};
  return {...part,...fields,description:spec.description,partNumber:spec.partNumber||"",barcode:spec.barcode||"",vendor:new URL(spec.sourceUrl).hostname,quantity:0,unitCost:0,vehicleCompatibility:""};
 }
 if(!spec||spec.provider!=="Amazon"||spec.schemaVersion!==1)throw Error("Review a parsed Amazon specification first.");
 if(existing&&part.partNumber&&spec.partNumber&&identity(part.partNumber)!==identity(spec.partNumber))throw Error("Manufacturer part number differs from this record. Verify the correct part.");
 if(existing&&part.productSpec?.asin&&spec.asin&&part.productSpec.asin!==spec.asin)throw Error("ASIN differs from the saved listing. Review identity before replacing.");
 if(existing&&matchEvidence(spec,part).startsWith("Conflicting"))throw Error("Product identity conflicts with the existing record. Verify before linking.");
 const previous=existing?part.productSpec||{}:{};
 const metadata=existing?{...previous,...Object.fromEntries(Object.entries(spec).filter(([,value])=>value!==""&&value!=null)),listingTitles:previous.listingTitles||spec.listingTitles||[]}:spec;
 const fields={productSpec:{...metadata,importedAt:new Date().toISOString()}};
 if(existing)return {...part,...fields};
 return {...part,...fields,description:spec.description,partNumber:spec.partNumber,vendor:"Amazon",quantity:0,unitCost:0,vehicleCompatibility:""};
}
const api={researchedCatalogReference,amazonAsin,amazonLinkDraft,amazonCopiedDraft,mergeAmazonCopiedListing,amazonBrowserLink:url=>{const asin=amazonAsin(url);if(!asin)throw Error("Use a direct HTTPS Amazon.com product link.");return "https://www.amazon.com/dp/"+asin;},parse,parseImport,labelRecognition,photoLabelReview,labelImport,parseListingLinks,mergeListingReference,matchEvidence,lookupSuggestions,isAutomotive,isSetListing,retrieveListing,matches,applyToPart};root.MotorNoteAmazonSpecs=api;if(typeof module!=="undefined")module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
