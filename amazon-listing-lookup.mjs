// Bounded, public product-page lookup. No cookies, account/order pages or challenge bypass. Bounded same-ASIN product redirects only.
const canonical=asin=>"https://www.amazon.com/dp/"+asin;
const clean=s=>String(s||"").replace(/<[^>]*>/g," ").replace(/&(?:amp|quot|apos|nbsp|lt|gt|#39|#160);/gi,m=>({"&amp;":"&","&quot;":'"',"&apos;":"'","&#39;":"'","&nbsp;":" ","&#160;":" ","&lt;":"<","&gt;":">"}[m.toLowerCase()]||" ")).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,"").replace(/\s+/g," ").trim();
const fields={"manufacturer":"Manufacturer","brand":"Brand","manufacturer part number":"Manufacturer Part Number","item model number":"Item model number","model number":"Item model number","oem part number":"OEM Part Number","position":"Position","item weight":"Item Weight","product dimensions":"Product Dimensions","asin":"ASIN"};
export function parseAmazonListingHtml(html,asin){
 if(!/^[A-Z0-9]{10}$/.test(asin)||typeof html!=="string"||html.length>6e6)throw Error("Invalid listing response.");
 if(/<title[^>]*>\s*(?:Amazon CAPTCHA|Robot Check|Amazon Sign-In)/i.test(html)||/id=["']captchacharacters["']/i.test(html))throw Error("Amazon returned an access challenge; open the listing and paste Product details instead.");
 const title=clean(html.match(/<[^>]+\bid=["']productTitle["'][^>]*>([\s\S]{1,3000}?)<\/(?:span|h1)>/i)?.[1]).slice(0,250);
 const found=new Map();
 const add=(k,v)=>{const key=fields[clean(k).replace(/:$/,"").toLowerCase()],value=clean(v);if(!key||!value||value.length>500)return;const old=found.get(key);if(old&&old!==value){if(key==="ASIN"||key==="Manufacturer Part Number"||key==="Item model number"||key==="Brand"||key==="Manufacturer")throw Error("Listing contains conflicting product identity fields.");return;}found.set(key,value);};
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
 const hidden=[...html.matchAll(/<input\b[^>]*>/gi)].filter(m=>/\bid=["']ASIN["']/i.test(m[0])).map(m=>m[0].match(/\bvalue=["']([A-Z0-9]{10})["']/i)?.[1]?.toUpperCase()).filter(Boolean);
 const identities=[...new Set([found.get("ASIN")?.toUpperCase(),...hidden].filter(Boolean))];
 if(!title||identities.length!==1||identities[0]!==asin)throw Error("Could not verify the requested ASIN on the returned product page.");
 if(!found.get("Manufacturer Part Number")&&!found.get("Item model number"))throw Error("Product page did not expose a labeled part or model number. Paste Product details for manual comparison.");
 found.set("ASIN",asin);
 return {asin,sourceUrl:canonical(asin),title,specText:[...found].map(([k,v])=>k+": "+v).join("\n"),retrievedAt:new Date().toISOString()};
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
