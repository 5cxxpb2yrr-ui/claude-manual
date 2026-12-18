import test from "node:test";
import assert from "node:assert/strict";
import {serveAmazonListing} from "./amazon-listing-lookup.mjs";

const asin="B0DBHCFXCF", origin="https://preview.example.test";
const canonical="https://www.amazon.com/dp/"+asin;
const request=()=>new Request(origin+"/api/product-lookup/amazon/"+asin,{method:"POST",headers:{origin,"x-motornote-product-lookup":"1"}});
const redirect=(location,status=301)=>new Response(null,{status,headers:location?{location}:{}});
const listing=(id=asin)=>new Response('<span id="productTitle">Fixture brake hardware</span><input id="ASIN" value="'+id+'"><table id="productDetails_techSpec_section_1"><tr><th>Brand</th><td>Fixture Brand</td></tr><tr><th>Manufacturer Part Number</th><td>FIX-123</td></tr></table>',{headers:{"content-type":"text/html"}});
async function run(replies,authorized=true){
 const calls=[];
 const response=await serveAmazonListing(request(),{},{
  authorize:async()=>authorized,
  fetcher:async(url,options)=>{
   calls.push({url,options});
   assert.equal(options.method,"GET");
   assert.equal(options.redirect,"manual");
   assert.equal(Object.keys(options.headers).some(k=>/cookie|authorization/i.test(k)),false);
   assert.ok(replies.length,"Unexpected outbound request");
   return replies.shift();
  }
 });
 return {status:response.status,data:await response.json(),urls:calls.map(c=>c.url),calls};
}
test("Amazon same-ASIN redirects resolve and preserve canonical product identity",async()=>{
 const result=await run([redirect("/Fixture-Brake/dp/"+asin+"?ref=example"),redirect("https://amazon.com/gp/product/"+asin,302),listing()]);
 assert.equal(result.status,200);
 assert.deepEqual(result.urls,[canonical,"https://www.amazon.com/Fixture-Brake/dp/"+asin,"https://amazon.com/gp/product/"+asin]);
 assert.equal(result.data.asin,asin);
 assert.equal(result.data.sourceUrl,canonical);
 assert.match(result.data.specText,/Manufacturer Part Number: FIX-123/);
 assert.ok(result.calls.every(c=>c.options.signal===result.calls[0].options.signal));
});
for(const destination of [
 "https://example.com/dp/"+asin,
 "https://www.amazon.com.example.com/dp/"+asin,
 "http://www.amazon.com/dp/"+asin,
 "https://www.amazon.com:8443/dp/"+asin,
 "https://user@www.amazon.com/dp/"+asin,
 "https://www.amazon.com/ap/signin",
 "https://www.amazon.com/dp/B000OTHER1",
 "https://www.amazon.com/errors/validateCaptcha"
]){
 test("Reject redirect destination "+destination,async()=>{
  const result=await run([redirect(destination)]);
  assert.equal(result.status,422);assert.match(result.data.error,/outside the verified product page/);
  assert.deepEqual(result.urls,[canonical]);
 });
}
test("Reject missing Location and redirect loops",async()=>{
 const missing=await run([redirect(null)]);assert.equal(missing.status,422);assert.match(missing.data.error,/invalid product redirect/);
 const loop=await run([redirect(canonical+"?ref=loop")]);assert.equal(loop.status,422);assert.match(loop.data.error,/repeating product redirect/);assert.equal(loop.urls.length,1);
});
test("Bound redirect chain to three hops",async()=>{
 const result=await run(["A","B","C","D"].map(x=>redirect("/"+x+"/dp/"+asin)));
 assert.equal(result.status,422);assert.match(result.data.error,/limit exceeded/);assert.equal(result.urls.length,4);
});
test("Reject mismatched returned ASIN after a permitted redirect",async()=>{
 const result=await run([redirect("/Fixture/dp/"+asin),listing("B000OTHER1")]);
 assert.equal(result.status,422);assert.match(result.data.error,/Could not verify the requested ASIN/);
});
test("Authentication failure prevents outbound lookup",async()=>{
 const result=await run([],false);assert.equal(result.status,403);assert.deepEqual(result.urls,[]);
});
