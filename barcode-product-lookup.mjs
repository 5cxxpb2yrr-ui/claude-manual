// Public GTIN lookup; never sends garage records or credentials to the provider.
export function gtin(value){
 const s=String(value??"").trim();
 if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(s))return null;
 let sum=0;for(let i=s.length-2,j=0;i>=0;i--,j++)sum+=Number(s[i])*(j%2===0?3:1);
 return (10-sum%10)%10===Number(s.at(-1))?s.padStart(14,"0"):null;
}
const reply=(data,status=200,retryAfter=0)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff",...(retryAfter?{"Retry-After":String(retryAfter)}:{})}});
const providerSessions=new WeakMap();
export function providerRetrySeconds(value,now=Date.now()){const raw=String(value||"").trim();const n=/^\d+$/.test(raw)?Number(raw):(raw?Math.ceil((Date.parse(raw)-now)/1000):NaN);return Number.isFinite(n)?Math.max(1,Math.min(31536000,n)):60;}
const clean=(v,n=250)=>typeof v==="string"?v.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,n):"";
// Images are optional provider evidence. Do not proxy arbitrary URLs through the Worker.
export function safeProductImage(value){
 if(typeof value!=="string"||value.length>2000)return "";
 try{
  const u=new URL(value),host=u.hostname.toLowerCase();
  if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash)return "";
  if(!["m.media-amazon.com","images-na.ssl-images-amazon.com","images.costco-static.com","costco.scene7.com","i5.walmartimages.com","i.ebayimg.com","images.upcitemdb.com","images.barcodelookup.com","images.openfoodfacts.org","accesoriosmolina.com.mx"].includes(host))return "";
  if(!/\.(?:jpe?g|png|webp|avif)$/i.test(u.pathname)&&host!=="costco.scene7.com")return "";
  return u.href;
 }catch{return "";}
}
export function productCandidates(data,code){
 const key=gtin(code);if(!key)return [];
 const found=new Map();
 for(const item of Array.isArray(data?.items)?data.items.slice(0,50):[]){
  const ids=[item?.upc,item?.ean,item?.gtin].map(gtin).filter(Boolean);
  if(!ids.includes(key)||ids.some(i=>i!==key))continue;
  const title=clean(item.title),brand=clean(item.brand,100),model=clean(item.model,100),description=clean(item.description,1000),category=clean(item.category,150);
  if(!title)continue;
  const imageUrl=(Array.isArray(item.images)?item.images:[]).slice(0,12).map(safeProductImage).find(Boolean)||"";
  const size=clean(item.size,120),color=clean(item.color,80);
  const row={title,brand,model:gtin(model)?"":model,description,category,imageUrl,size,color};
  found.set(JSON.stringify([title.toLowerCase(),brand.toLowerCase(),row.model.toLowerCase()]),row);
 }
 return [...found.values()].slice(0,8);
}
export async function serveBarcodeLookup(request,env,{authorize,fetcher=fetch}={}){
 const url=new URL(request.url),code=url.pathname.match(/^\/api\/product-lookup\/barcode\/(\d{8,14})$/)?.[1];
 if(request.method!=="POST"||url.search||!gtin(code))return reply({error:"External lookup requires a valid UPC/EAN/GTIN checksum. Local barcodes still work."},400);
 if(request.headers.get("origin")!==url.origin||request.headers.get("x-motornote-product-lookup")!=="1"||!authorize||!await authorize(request,env))return reply({error:"Authenticated same-origin lookup required."},403);
 const state=providerSessions.get(fetcher)||{cooldown:new Map(),pending:new Map()};providerSessions.set(fetcher,state);
 const skipUPC=request.headers.get("x-motornote-upc-cooldown")==="1",skipOPF=request.headers.get("x-motornote-opf-cooldown")==="1";const key=JSON.stringify([code,skipUPC,skipOPF]);
 if(state.pending.has(key))return (await state.pending.get(key)).clone();
 const pending=runBarcodeLookup(code,fetcher,state,skipUPC,skipOPF);state.pending.set(key,pending);try{return (await pending).clone();}finally{state.pending.delete(key);}
}
async function runBarcodeLookup(code,fetcher,state,skipUPC,skipOPF){
 const attempts=[];
 const lookup=async(source,target,convert,headers={Accept:"application/json"})=>{
  const until=state.cooldown.get(source)||0,remaining=Math.max(0,Math.ceil((until-Date.now())/1000));if(remaining||(source==="UPCitemdb"?skipUPC:skipOPF)){attempts.push({source,status:"rate-limit-backoff",retryAfterSeconds:remaining||1});return [];}
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),6500);
  let stage="connection";
  try{
   // The deployed compatibility date predates support for redirect:"error".
   // Manual mode is supported by both the existing Worker and Node. Never
   // follow an unexpected provider redirect or send a code to another host.
   const upstream=await fetcher(target,{method:"GET",redirect:"manual",headers,signal:controller.signal});
   if([301,302,303,307,308].includes(upstream.status)){await upstream.body?.cancel();attempts.push({source,status:"redirect-"+upstream.status});return [];}
   if(upstream.status===404){await upstream.body?.cancel();attempts.push({source,status:"not-found"});return [];}
   if(!upstream.ok){await upstream.body?.cancel();const limited=upstream.status===429||upstream.status===503&&upstream.headers.has("retry-after"),seconds=limited?providerRetrySeconds(upstream.headers.get("retry-after")):0;if(seconds)state.cooldown.set(source,Date.now()+seconds*1000);attempts.push({source,status:"http-"+upstream.status,...(seconds?{retryAfterSeconds:seconds}:{})});return [];}
   stage="content-type";
   if(!/application\/json/i.test(upstream.headers.get("content-type")||"")){await upstream.body?.cancel();throw Error("Not JSON");}
   stage="response-read";const reader=upstream.body.getReader(),decoder=new TextDecoder();let size=0,body="";
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1000000)throw Error("Response too large");body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}finally{await reader.cancel().catch(()=>{});}
   stage="response-format";const data=JSON.parse(body),items=convert(data);
   attempts.push({source,status:items.length?"matched":"not-found"});return items;
  }catch(e){attempts.push({source,status:controller.signal.aborted?"timeout":stage+"-failed"});return [];}finally{clearTimeout(timeout);}
 };
 const target=new URL("https://api.upcitemdb.com/prod/trial/lookup");target.searchParams.set("upc",code);
 const primary=await lookup("UPCitemdb",target.href,data=>{if(data.code!=="OK")throw Error("Unexpected provider response");return productCandidates(data,code);});
 if(primary.length)return reply({barcode:code,source:"UPCitemdb",items:primary,attempts});
 const openTarget="https://world.openproductsfacts.org/api/v2/product/"+code+".json?fields=code,product_name,brands,quantity,categories,image_front_url";
 const secondary=await lookup("Open Products Facts",openTarget,data=>{
  if(data.status===0)return [];
  const p=data.product;if(data.status!==1||!p||gtin(p.code||data.code)!==gtin(code)||!clean(p.product_name))return [];
  return [{title:clean(p.product_name),brand:clean(p.brands,100),model:"",description:"",category:clean(p.categories,150),size:clean(p.quantity,120),color:"",imageUrl:safeProductImage(p.image_front_url)}];
 },{Accept:"application/json","User-Agent":"MotorNote/1.0 (product reference lookup)"});
 if(secondary.length)return reply({barcode:code,source:"Open Products Facts",items:secondary,attempts});
 // Manually researched public catalog reference. Not a live provider result or a stock record.
 if(gtin(code)==="00096619160617")return reply({barcode:code,source:"Retailer reference (reviewed 2026-12-08)",attempts,items:[{title:"Kirkland Signature Full Synthetic SAE 5W-30 Motor Oil",brand:"Kirkland Signature",model:"",size:"4.73 L (5 US qt)",category:"Motor oil / consumable",description:"SAE 5W-30 synthetic motor oil. Retailer lists this exact number; verify the physical container.",color:"",imageUrl:safeProductImage("https://accesoriosmolina.com.mx/cdn/shop/products/Disenosintitulo_38.png?v=1634316483&width=900"),sourceUrl:"https://accesoriosmolina.com.mx/products/aceite-kirland-sae-5w-30-sintetico-4-73l"}]});
 if(attempts.every(a=>a.status==="not-found"))return reply({barcode:code,source:"UPCitemdb / Open Products Facts",items:[],attempts});
 const rateLimited=attempts.some(a=>a.status==="http-429"||a.status==="rate-limit-backoff"),retryAfter=Math.max(0,...attempts.map(a=>a.retryAfterSeconds||0));
 return reply({barcode:code,items:[],error:(rateLimited?"A product provider is temporarily rate-limited. ":"Product providers unavailable or no verified match. ")+attempts.map(a=>a.source+": "+a.status).join("; ")+". Barcode retained; use exact search or label details.",attempts,...(retryAfter?{retryAfterSeconds:retryAfter}:{})},rateLimited?429:502,retryAfter);
}
