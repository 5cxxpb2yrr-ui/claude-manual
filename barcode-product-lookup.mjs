// Public GTIN lookup; never sends garage records or credentials to the provider.
export function gtin(value){
 const s=String(value??"").trim();
 if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(s))return null;
 let sum=0;for(let i=s.length-2,j=0;i>=0;i--,j++)sum+=Number(s[i])*(j%2===0?3:1);
 return (10-sum%10)%10===Number(s.at(-1))?s.padStart(14,"0"):null;
}
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}});
const clean=(v,n=250)=>typeof v==="string"?v.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,n):"";
// Images are optional provider evidence. Do not proxy arbitrary URLs through the Worker.
export function safeProductImage(value){
 if(typeof value!=="string"||value.length>2000)return "";
 try{
  const u=new URL(value),host=u.hostname.toLowerCase();
  if(u.protocol!=="https:"||u.port||u.username||u.password||u.hash)return "";
  if(!["m.media-amazon.com","images-na.ssl-images-amazon.com","images.costco-static.com","costco.scene7.com","i5.walmartimages.com","i.ebayimg.com","images.upcitemdb.com","images.barcodelookup.com"].includes(host))return "";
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
 const target=new URL("https://api.upcitemdb.com/prod/trial/lookup");target.searchParams.set("upc",code);
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
 try{
  const upstream=await fetcher(target.href,{method:"GET",redirect:"error",headers:{Accept:"application/json"},signal:controller.signal});
  if(upstream.status===404){await upstream.body?.cancel();return reply({barcode:code,source:"UPCitemdb",items:[]});}
  if(upstream.status===429){await upstream.body?.cancel();return reply({error:"Barcode provider rate limit reached. Retry later or enter details manually."},429);}
  if(!upstream.ok||!/application\/json/i.test(upstream.headers.get("content-type")||"")){await upstream.body?.cancel();return reply({error:"Barcode product provider unavailable (HTTP "+upstream.status+")."},502);}
  const reader=upstream.body.getReader(),decoder=new TextDecoder();let size=0,body="";
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1000000)throw Error("Response too large");body+=decoder.decode(value,{stream:true});}body+=decoder.decode();}finally{await reader.cancel().catch(()=>{});}
  const data=JSON.parse(body);if(data.code!=="OK")return reply({error:"Barcode provider did not return a usable result."},502);
  return reply({barcode:code,source:"UPCitemdb",items:productCandidates(data,code)});
 }catch(e){return reply({error:"External barcode lookup unavailable. Retry or enter product details manually."},502);}finally{clearTimeout(timeout);}
}
