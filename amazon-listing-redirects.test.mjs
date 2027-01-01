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
test("even same-ASIN redirects never initiate outbound Amazon lookup",async()=>{
 const result=await run([redirect("/Fixture-Brake/dp/"+asin+"?ref=example"),redirect("https://amazon.com/gp/product/"+asin,302),listing()]);
 assert.equal(result.status,422);assert.equal(result.data.code,"AMAZON_BROWSER_ONLY");assert.equal(result.data.sourceUrl,canonical);assert.deepEqual(result.urls,[]);
});
for(const destination of [
 "https://example.com/dp/"+asin,
 "https://www.amazon.com.example.com/dp/"+asin,
 "http://www.amazon.com/dp/"+asin,
 "https://www.amazon.com:8443/dp/"+asin,
 "https://user@www.amazon.com/dp/"+asin,
 "https://www.amazon.com/ap/signin",
 "https://www.amazon.com/dp/B000OTHER1",
 "https://www.amazon.com/errors/validateCaptcha",
 null,canonical+"?ref=loop"
]){
 test("No request or redirect to "+String(destination),async()=>{
  const result=await run([redirect(destination)]);
  assert.equal(result.status,422);assert.equal(result.data.code,"AMAZON_BROWSER_ONLY");
  assert.deepEqual(result.urls,[]);
 });
}
test("No outbound request for chains or mismatched listing responses",async()=>{
 for(const replies of [["A","B","C","D"].map(x=>redirect("/"+x+"/dp/"+asin)),[redirect("/Fixture/dp/"+asin),listing("B000OTHER1")]]){
  const result=await run(replies);assert.equal(result.status,422);assert.equal(result.data.code,"AMAZON_BROWSER_ONLY");assert.deepEqual(result.urls,[]);
 }
});
test("Authentication failure prevents outbound lookup",async()=>{
 const result=await run([],false);assert.equal(result.status,403);assert.deepEqual(result.urls,[]);
});
