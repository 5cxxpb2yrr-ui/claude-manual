/* Local, inert Amazon product-specification parser. No network, DOM, order or stock mutation. */
(function(root){
"use strict";
const clean=s=>String(s??"").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,"").replace(/\u00a0/g," ").trim();
const keys={"manufacturer":"manufacturer","brand":"brand","item weight":"weight","product dimensions":"dimensions","item model number":"modelNumber","manufacturer part number":"manufacturerPartNumber","oem part number":"oemPartNumber","position":"position","asin":"asin","customer reviews":"reviews","best sellers rank":"rank","date first available":"dateFirstAvailable","product title":"title","title":"title"};
const label=s=>clean(s).replace(/^\*\*|\*\*$/g,"").replace(/:$/,"").trim().toLowerCase();
const identity=s=>clean(s).toUpperCase().replace(/[^A-Z0-9]/g,"");
const knownKey=s=>Object.hasOwn(keys,label(s))?keys[label(s)]:null;
function amazonAsin(url){
 const s=clean(url);if(!s)return "";
 let u;try{u=new URL(s);}catch{throw Error("Enter an Amazon product URL.");}
 if(u.protocol!=="https:"||!["amazon.com","www.amazon.com","smile.amazon.com","m.amazon.com"].includes(u.hostname)||u.username||u.password||u.port)throw Error("Use a direct HTTPS Amazon.com product link.");
 const m=u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:\/|$)/i);
 if(!m)throw Error("Amazon link does not contain a product ASIN.");
 return m[1].toUpperCase();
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
 return {schemaVersion:1,provider:"Amazon",asin,sourceUrl:asin?"https://www.amazon.com/dp/"+asin:"",description,partNumber,manufacturer:data.manufacturer||"",brand:data.brand||"",modelNumber:data.modelNumber||"",manufacturerPartNumber:data.manufacturerPartNumber||"",oemPartNumber:data.oemPartNumber||"",position:data.position||"",weight:data.weight||"",dimensions:data.dimensions||"",listingReviews:data.reviews||"",listingRank:data.rank||"",dateFirstAvailable:data.dateFirstAvailable||"",fitmentStatus:"unverified",warnings,unmapped,rawText:raw};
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
 if(part.partNumber&&spec.partNumber&&identity(part.partNumber)!==identity(spec.partNumber))throw Error("Manufacturer part number differs from this record. Verify the correct part.");
 if(prior?.asin&&prior.asin!==spec.asin)throw Error("ASIN differs from the saved listing. Review identity before replacing.");
 const productSpec={...spec,...prior,asin:spec.asin,sourceUrl:spec.sourceUrl,listingTitles:[...new Set([...(prior?.listingTitles||[]),...spec.listingTitles])].slice(0,20),importedAt:prior?.importedAt||new Date().toISOString()};
 return {...part,productSpec};
}
function matches(spec,parts=[]){return parts.filter(p=>!p.componentConversion&&((spec.asin&&p.productSpec?.asin===spec.asin)||(spec.partNumber&&identity(p.partNumber)===identity(spec.partNumber))));}
function applyToPart(part,spec,{existing=false}={}){
 if(!spec||spec.provider!=="Amazon"||spec.schemaVersion!==1)throw Error("Review a parsed Amazon specification first.");
 if(existing&&part.partNumber&&spec.partNumber&&identity(part.partNumber)!==identity(spec.partNumber))throw Error("Manufacturer part number differs from this record. Verify the correct part.");
 if(existing&&part.productSpec?.asin&&spec.asin&&part.productSpec.asin!==spec.asin)throw Error("ASIN differs from the saved listing. Review identity before replacing.");
 const fields={productSpec:{...spec,importedAt:new Date().toISOString()}};
 if(existing)return {...part,...fields};
 return {...part,...fields,description:spec.description,partNumber:spec.partNumber,vendor:"Amazon",quantity:0,unitCost:0,vehicleCompatibility:""};
}
const api={amazonAsin,parse,parseListingLinks,mergeListingReference,matches,applyToPart};root.MotorNoteAmazonSpecs=api;if(typeof module!=="undefined")module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
