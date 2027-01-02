import test from "node:test";
import assert from "node:assert/strict";
import {gtin,productCandidates,serveBarcodeLookup} from "./barcode-product-lookup.mjs";
const code="096619160617",origin="https://preview.example.test";
const req=(barcode=code,auth=true)=>new Request(origin+"/api/product-lookup/barcode/"+barcode,{method:"POST",headers:auth?{origin,"x-motornote-product-lookup":"1"}:{}});
test("GTIN validation preserves leading zero and rejects incorrect checksum",()=>{
 assert.equal(gtin(code),"00096619160617");
 assert.equal(gtin("0"+code),gtin(code));
 assert.equal(gtin("096619160618"),null);
 assert.equal(gtin("local-stock-label"),null);
});
test("Only exact product identities are returned; never treat barcode as model",()=>{
 const items=productCandidates({items:[{upc:code,title:"Fixture oil",brand:"Fixture",model:code},{ean:"0"+code,title:"Alternate listing",model:"MODEL-1"},{upc:code,ean:"0036000291452",title:"Conflicting"},{upc:"036000291452",title:"Unrelated"},{title:"No identity"}]},code);
 assert.deepEqual(items.map(x=>[x.title,x.model]),[["Fixture oil",""],["Alternate listing","MODEL-1"]]);
});
test("Authenticated lookup sends only public barcode and returns bounded candidate",async()=>{
 let calls=0;const r=await serveBarcodeLookup(req(),{}, {authorize:async()=>true,fetcher:async(url,options)=>{calls++;assert.equal(url,"https://api.upcitemdb.com/prod/trial/lookup?upc="+code);assert.deepEqual(options.headers,{Accept:"application/json"});assert.equal(options.redirect,"manual");return Response.json({code:"OK",items:[{upc:code,title:"Fixture oil",brand:"Fixture",offers:[{price:99}]}]});}});
 assert.equal(r.status,200);assert.equal(calls,1);const data=await r.json();assert.equal(data.barcode,code);assert.equal(data.items[0].title,"Fixture oil");assert.equal(data.items[0].offers,undefined);
});
test("Invalid or unauthorized requests do not access provider",async()=>{
 for(const [request,auth,status] of [[req("096619160618"),true,400],[req(code,false),true,403],[req(),false,403]]){const r=await serveBarcodeLookup(request,{}, {authorize:async()=>auth,fetcher:async()=>{assert.fail("Unexpected outbound fetch");}});assert.equal(r.status,status);}
});
test("Missing product and provider limits remain distinct",async()=>{
 for(const [upstream,status] of [[404,200],[429,429],[503,502]]){const r=await serveBarcodeLookup(req("036000291452"),{}, {authorize:async()=>true,fetcher:async()=>new Response(null,{status:upstream})});assert.equal(r.status,status);if(upstream===404)assert.deepEqual((await r.json()).items,[]);}
});

test("Secondary provider handles primary network failure with exact identity",async()=>{
 const calls=[];const r=await serveBarcodeLookup(req(),{}, {authorize:async()=>true,fetcher:async(url)=>{calls.push(url);if(calls.length===1)throw Error("network");return Response.json({status:1,product:{code,product_name:"Fixture secondary oil",brands:"Fixture",quantity:"5 qt"}});}});
 const data=await r.json();assert.equal(r.status,200);assert.equal(data.source,"Open Products Facts");assert.equal(data.items[0].title,"Fixture secondary oil");assert.deepEqual(data.attempts.map(a=>a.status),["connection-failed","matched"]);assert.equal(calls.length,2);
});
test("Known retailer reference is labeled when both live providers fail",async()=>{
 const r=await serveBarcodeLookup(req(),{}, {authorize:async()=>true,fetcher:async()=>{throw Error("network");}});
 const data=await r.json();assert.equal(r.status,200);assert.match(data.source,/Retailer reference/);assert.equal(data.barcode,code);assert.equal(data.items[0].size,"4.73 L (5 US qt)");assert.match(data.items[0].sourceUrl,/accesoriosmolina/);assert.equal(data.items[0].model,"");assert.equal(data.attempts.length,2);
});
test("Other barcodes are never assigned the known oil reference; diagnose provider failures",async()=>{
 const r=await serveBarcodeLookup(req("036000291452"),{}, {authorize:async()=>true,fetcher:async()=>{throw Error("network");}});
 assert.equal(r.status,502);const data=await r.json();assert.match(data.error,/connection-failed/);assert.deepEqual(data.items,[]);assert.equal(data.barcode,"036000291452");
});

test("Worker-compatible fetch rejects unexpected redirects without following Location",async()=>{
 const calls=[];const r=await serveBarcodeLookup(req("079118900502"),{}, {authorize:async()=>true,fetcher:async(url,options)=>{
 calls.push(url);assert.equal(options.redirect,"manual");return new Response(null,{status:301,headers:{location:"https://unexpected.example/private"}});
 }});
 const data=await r.json();assert.equal(r.status,502);assert.deepEqual(data.attempts.map(a=>a.status),["redirect-301","redirect-301"]);assert.equal(calls.length,2);assert.ok(calls.every(url=>!url.includes("unexpected.example")));
});
test("Uncached washer-fluid barcode can return provider data, without a hard-coded product reference",async()=>{
 const barcode="079118900502";const r=await serveBarcodeLookup(req(barcode),{}, {authorize:async()=>true,fetcher:async(url,options)=>{
 assert.equal(options.redirect,"manual");return Response.json({code:"OK",items:[{upc:barcode,title:"Fixture washer fluid",brand:"Fixture",size:"1 gallon"}]});
 }});
 const data=await r.json();assert.equal(r.status,200);assert.equal(data.source,"UPCitemdb");assert.equal(data.items[0].title,"Fixture washer fluid");
});
