// Bounded, public product-page lookup. No cookies, account/order pages or challenge bypass. Bounded same-ASIN product redirects only.
const canonical=asin=>"https://www.amazon.com/dp/"+asin;
const clean=s=>String(s||"").replace(/<[^>]*>/g," ").replace(/&(?:amp|quot|apos|nbsp|lt|gt|#39|#160);/gi,m=>({"&amp;":"&","&quot;":'"',"&apos;":"'","&#39;":"'","&nbsp;":" ","&#160;":" ","&lt;":"<","&gt;":">"}[m.toLowerCase()]||" ")).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,"").replace(/\s+/g," ").trim();
const fields={"manufacturer":"Manufacturer","brand":"Brand","manufacturer part number":"Manufacturer Part Number","part number":"Manufacturer Part Number","mpn":"Manufacturer Part Number","item model number":"Item model number","model number":"Item model number","oem part number":"OEM Part Number","position":"Position","item weight":"Item Weight","product dimensions":"Product Dimensions","asin":"ASIN"};
// Only the listing's primary product image, never recommendation or advert images.
export function primaryProductImage(html){
 const tag=[...html.matchAll(/<img\b[^>]{1,20000}>/gi)].find(m=>/\bid=["'](?:landingImage|imgBlkFront|main-image)["']/i.test(m[0]))?.[0];
 if(!tag)return "";
 for(const field of ["data-old-hires","data-src","src"]){
  const raw=tag.match(new RegExp("(?:^|\\s)"+field+"=[\"']([^\"']+)[\"']","i"))?.[1];if(!raw)continue;
  try{const u=new URL(raw.replace(/&amp;/g,"&"));if(u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&!u.hash&&["m.media-amazon.com","images-na.ssl-images-amazon.com"].includes(u.hostname)&&/^\/images\/I\/[^/]+\.(?:jpe?g|png|webp|avif)$/i.test(u.pathname))return u.href;}catch{}
 }
 return "";
}
export function parseAmazonListingHtml(html,asin){
 if(!/^[A-Z0-9]{10}$/.test(asin)||typeof html!=="string"||html.length>6e6)throw Error("Invalid listing response.");
 if(/<title[^>]*>\s*(?:Amazon CAPTCHA|Robot Check|Amazon Sign-In)/i.test(html)||/id=["']captchacharacters["']/i.test(html))throw Error("Amazon returned an access challenge; open the listing and paste Product details instead.");
 const title=clean(html.match(/<[^>]+\bid=["']productTitle["'][^>]*>([\s\S]{1,3000}?)<\/(?:span|h1)>/i)?.[1]).slice(0,250);
 const found=new Map();
 const add=(k,v)=>{const key=fields[clean(k).replace(/:$/,"").toLowerCase()],value=clean(v);if(!key||!value||value.length>500)return;if((key==="Manufacturer Part Number"||key==="Item model number")&&value.toUpperCase()===asin)return;const old=found.get(key);if(old&&old!==value){if(key==="ASIN"||key==="Manufacturer Part Number"||key==="Item model number"||key==="Brand"||key==="Manufacturer")throw Error("Listing contains conflicting product identity fields.");return;}found.set(key,value);};
 for(const table of html.matchAll(/<table\b[^>]*\bid=["'](?:productDetails[^"']*|technicalSpecifications[^"']*)["'][^>]*>([\s\S]*?)<\/table>/gi)){
  for(const row of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
   const cells=[...row[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)];if(cells.length===2)add(cells[0][1],cells[1][1]);
  }
 }
 const bullet=html.match(/<div\b[^>]*\bid=["']detailBullets_feature_div["'][^>]*>([\s\S]{0,120000}?)(?:<\/ul>|<\/div>\s*<\/div>)/i)?.[1]||"";
 for(const row of bullet.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)){
  const label=row[1].match(/<span\b[^>]*class=["'][^"']*\ba-text-bold\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
  if(label)add(label[1],row[1].slice(label.index+label[0].length));
 }
 // Product-information containers can contain tables with no table ID.
 // Limit extraction to explicitly identified detail sections, not recommendations.
 const sectionId=/^(?:productDetails(?:_.*|-.*)?|technicalSpecifications(?:_.*|-.*)?|productOverview(?:_.*|-.*)?|detailBullets(?:_.*|-.*)?|prodDetails|productInformation(?:_.*|-.*)?)$/i;
 for(const opening of html.matchAll(/<(div|section)\b[^>]*\bid=["']([^"']+)["'][^>]*>/gi)){
  if(!sectionId.test(opening[2]))continue;
  const rest=html.slice(opening.index+opening[0].length,opening.index+opening[0].length+180000);
  const tag=opening[1].toLowerCase(),tags=new RegExp("<\\/?"+tag+"\\b[^>]*>","gi");let depth=1,end=-1;
  for(const m of rest.matchAll(tags)){depth+=m[0].startsWith("</")?-1:1;if(!depth){end=m.index;break;}}
  if(end<0)continue;
  const section=rest.slice(0,end);
  for(const row of section.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
   const cells=[...row[1].matchAll(/<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi)];
   if(cells.length===2)add(cells[0][1],cells[1][1]);
  }
  for(const pair of section.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/gi))add(pair[1],pair[2]);
 }
 // Only structured Product entities explicitly tied to the requested ASIN
 // can supplement visible product details. Never use arbitrary SKU as MPN.
 for(const script of html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
  if(script[1].length>250000)continue;
  let data;try{data=JSON.parse(script[1]);}catch{continue;}
  const nodes=(Array.isArray(data)?data:[data]).flatMap(n=>[n,...(Array.isArray(n?.["@graph"])?n["@graph"]:[])]);
  for(const node of nodes){
   if(!node||!(Array.isArray(node["@type"])?node["@type"]:[node["@type"]]).includes("Product"))continue;
   const ids=[node.sku,node.productID,node.asin].filter(v=>typeof v==="string").map(v=>v.replace(/^ASIN:\s*/i,"").trim().toUpperCase());
   if(!ids.includes(asin)||ids.some(v=>/^[A-Z0-9]{10}$/.test(v)&&v!==asin))continue;
   if(typeof node.mpn==="string"&&node.mpn.trim().toUpperCase()!==asin)add("Manufacturer Part Number",node.mpn);
   if(typeof node.model==="string"&&node.model.trim().toUpperCase()!==asin)add("Item model number",node.model);
   const brand=typeof node.brand==="string"?node.brand:node.brand?.name;
   const maker=typeof node.manufacturer==="string"?node.manufacturer:node.manufacturer?.name;
   if(typeof brand==="string")add("Brand",brand);
   if(typeof maker==="string")add("Manufacturer",maker);
  }
 }
 const hidden=[...html.matchAll(/<input\b[^>]*>/gi)].filter(m=>/\bid=["']ASIN["']/i.test(m[0])).map(m=>m[0].match(/\bvalue=["']([A-Z0-9]{10})["']/i)?.[1]?.toUpperCase()).filter(Boolean);
 const identities=[...new Set([found.get("ASIN")?.toUpperCase(),...hidden].filter(Boolean))];
 if(!title||identities.length!==1||identities[0]!==asin)throw Error("Could not verify the requested ASIN on the returned product page.");
 if(!found.get("Manufacturer Part Number")&&!found.get("Item model number"))throw Error("Product page did not expose a labeled part or model number. Paste Product details for manual comparison.");
 found.set("ASIN",asin);
 return {asin,sourceUrl:canonical(asin),title,imageUrl:primaryProductImage(html),specText:[...found].map(([k,v])=>k+": "+v).join("\n"),retrievedAt:new Date().toISOString()};
}
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
export async function serveAmazonListing(request,env,{authorize,fetcher=fetch}={}){
 const url=new URL(request.url),asin=url.pathname.match(/^\/api\/product-lookup\/amazon\/([A-Z0-9]{10})$/)?.[1];
 if(request.method!=="POST"||!asin||url.search)return response({error:"Use an exact Amazon product ASIN."},400);
 if(request.headers.get("origin")!==url.origin||request.headers.get("x-motornote-product-lookup")!=="1")return response({error:"Same-origin lookup required."},403);
 if(!authorize||!await authorize(request,env))return response({error:"Product lookup requires authenticated MotorNote access."},403);
 let upstream;
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
 try{
  let target=canonical(asin);const seen=new Set([target]);
  for(let hop=0;;hop++){
   upstream=await fetcher(target,{method:"GET",redirect:"manual",headers:{Accept:"text/html","User-Agent":"MotorNote Product Lookup"},signal:controller.signal});
   if(![301,302,303,307,308].includes(upstream.status))break;
   const location=upstream.headers.get("location");
   await upstream.body?.cancel();
   if(hop>=3)throw Error("Amazon product redirect limit exceeded.");
   let next;try{if(!location)throw Error();next=new URL(location,target);}catch{throw Error("Amazon returned an invalid product redirect.");}
   const match=next.pathname.match(/^\/(?:[A-Za-z0-9_%.-]+\/)?(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})\/?$/i);
   if(next.protocol!=="https:"||!["www.amazon.com","amazon.com","m.amazon.com"].includes(next.hostname)||next.port||next.username||next.password||!match||match[1].toUpperCase()!==asin)throw Error("Amazon redirected outside the verified product page. Lookup stopped.");
   next.hash="";next.search="";
   if(seen.has(next.href))throw Error("Amazon returned a repeating product redirect.");
   target=next.href;seen.add(target);
  }
  if(!upstream.ok||upstream.status!==200||!/text\/html/i.test(upstream.headers.get("content-type")||"")){await upstream.body?.cancel();throw Error("Amazon listing unavailable (HTTP "+upstream.status+"). Open the listing and paste Product details instead.");}
  if(Number(upstream.headers.get("content-length"))>6e6){await upstream.body?.cancel();throw Error("Listing exceeds lookup limit.");}
  const reader=upstream.body.getReader(),decoder=new TextDecoder();let bytes=0,html="";
  try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>6e6)throw Error("Listing exceeds lookup limit.");html+=decoder.decode(value,{stream:true});}html+=decoder.decode();}
  finally{await reader.cancel().catch(()=>{});}
  return response(parseAmazonListingHtml(html,asin));
 }catch(e){return response({error:e.name==="AbortError"?"Amazon lookup timed out. Paste Product details instead.":e.message||"Amazon listing could not be read."},422);}
 finally{clearTimeout(timeout);}
}
