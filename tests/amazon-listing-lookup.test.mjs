import test from "node:test";
import assert from "node:assert/strict";
import {parseAmazonListingHtml,serveAmazonListing,parsePublicProductHtml,servePublicProduct} from "../amazon-listing-lookup.mjs";
import "../public/amazon-product-specs.js";
const asin="B000IYKXDW",url="https://www.amazon.com/dp/"+asin;
const html='<span id="productTitle">Raybestos H17387 Drum Brake Hardware Kit</span><input id="ASIN" value="'+asin+'"><table id="productDetails_techSpec_section_1"><tr><th>Brand</th><td>Raybestos</td></tr><tr><th>Manufacturer Part Number</th><td>H17387</td></tr><tr><th>Position</th><td>Rear</td></tr></table>';
test("public product page resolves exact ASIN and labeled manufacturer number, rejects mismatched and challenge pages",()=>{
 const p=parseAmazonListingHtml(html,asin);assert.equal(p.sourceUrl,url);assert.match(p.specText,/Manufacturer Part Number: H17387/);
 assert.throws(()=>parseAmazonListingHtml(html,"B000WRONG1"),/verify/);
 assert.throws(()=>parseAmazonListingHtml('<title>Robot Check</title>'+html,asin),/challenge/);
 assert.throws(()=>parseAmazonListingHtml(html.replace("Manufacturer Part Number","Seller item number"),asin),/labeled/);
});
test("legacy Amazon lookup requires same-origin authenticated exact-ASIN POST and denies before outbound",async()=>{
 const origin="https://motornote.example",request=(path="/api/product-lookup/amazon/"+asin,headers={origin,"x-motornote-product-lookup":"1"})=>new Request(origin+path,{method:"POST",headers});
 let calls=0;const fetcher=async()=>{calls++;throw Error("must not access Amazon");};
 assert.equal((await serveAmazonListing(request(),{},{authorize:async()=>false,fetcher})).status,403);
 assert.equal((await serveAmazonListing(request("/api/product-lookup/amazon/"+asin+"?url=evil"),{},{authorize:async()=>true,fetcher})).status,400);
 assert.equal((await serveAmazonListing(request(undefined,{}),{},{authorize:async()=>true,fetcher})).status,403);
 const result=await serveAmazonListing(request(),{},{authorize:async()=>true,fetcher});assert.equal(result.status,422);const data=await result.json();assert.equal(data.code,"AMAZON_BROWSER_ONLY");assert.equal(data.sourceUrl,url);assert.equal(calls,0);
});
test("copied product identity matches legacy manufacturer number without ASIN and preserves physical stock and original record",async()=>{
 const s=globalThis.MotorNoteAmazonSpecs;
 const spec=s.parse("ASIN: B000IYKXDW\nBrand: Raybestos\nManufacturer Part Number: H17387",url,"Raybestos H17387 Drum Brake Hardware Kit");
 const legacy={id:7,description:"Existing brake hardware",partNumber:"H-17387",quantity:2,unitCost:13.9,vehicleCompatibility:"Scion xB",productSpec:{weight:"Prior value"}};
 assert.deepEqual(s.matches(spec,[legacy]).map(p=>p.id),[7]);assert.match(s.matchEvidence(spec,legacy),/manufacturer number/i);
 const updated=s.applyToPart(legacy,spec,{existing:true});assert.equal(updated.productSpec.asin,asin);assert.equal(updated.productSpec.weight,"Prior value");for(const key of ["id","description","partNumber","quantity","unitCost","vehicleCompatibility"])assert.equal(updated[key],legacy[key]);
 assert.throws(()=>s.applyToPart({...legacy,brand:"Unrelated brand"},spec,{existing:true}),/conflict/i);
 assert.equal(s.lookupSuggestions(spec,[{id:9,description:"Raybestos H17387 hardware",partNumber:""}]).length,1);
 let calls=0;await assert.rejects(()=>s.retrieveListing(url,async()=>{calls++;throw Error("never");}),e=>e.code==="AMAZON_BROWSER_ONLY"&&e.sourceUrl===url);assert.equal(calls,0);
});
test("exact user Amazon URL canonicalizes locally without price, pack or part inference",async()=>{
 const s=globalThis.MotorNoteAmazonSpecs,raw="https://www.amazon.com/NGK-Spark-Plug-BKR5EYA-Set/dp/B00M5ESME0/ref=mp_s_a_1_1?crid=synthetic-tracking&keywords=fixture&nsdOptOutParam=true&qid=123456&sr=8-1";
 assert.equal(s.amazonBrowserLink(raw),"https://www.amazon.com/dp/B00M5ESME0");
 for(const invalid of ["https://www.amazon.com/ap/signin/dp/B00M5ESME0","https://www.amazon.com/gp/slredirect/dp/B00M5ESME0","https://amzn.to/fixture","https://amazon.co.uk/dp/B00M5ESME0","http://amazon.com/dp/B00M5ESME0","https://www.amazon.com/dp/B00M5ESME0/checkout"])assert.throws(()=>s.amazonBrowserLink(invalid));
 let calls=0;await assert.rejects(()=>s.retrieveListing(raw,async()=>{calls++;throw Error("never");}),e=>e.code==="AMAZON_BROWSER_ONLY"&&e.sourceUrl==="https://www.amazon.com/dp/B00M5ESME0");assert.equal(calls,0);
});

test("Amazon link wording and copied product details are separate unverified clues, never a quote",()=>{
 const s=globalThis.MotorNoteAmazonSpecs,raw="https://www.amazon.com/NGK-Spark-Plug-BKR5EYA-Set/dp/B00M5ESME0/ref=mp_s_a_1_1?keywords=UNRELATED&price=1";
 const link=s.amazonLinkDraft(raw);assert.deepEqual(link,{asin:"B00M5ESME0",sourceUrl:"https://www.amazon.com/dp/B00M5ESME0",title:"NGK Spark Plug BKR5EYA Set",provenance:"URL wording only — unverified",fitmentStatus:"unverified"});
 assert.equal(s.amazonLinkDraft(link.sourceUrl+"?keywords=NOT-A-TITLE").title,"");
 assert.equal(s.amazonLinkDraft("https://www.amazon.com/gp/aw/d/B00M5ESME0").title,"");
 assert.equal(s.amazonLinkDraft("https://www.amazon.com/%3Cscript%3E/dp/B00M5ESME0").title,"");
 assert.equal(s.amazonLinkDraft("https://www.amazon.com/%FF/dp/B00M5ESME0").title,"");
 assert.throws(()=>s.amazonLinkDraft("https://example.com/NGK/dp/B00M5ESME0"));
 const copied=s.amazonCopiedDraft("Brand: NGK\nManufacturer part number: BKR5EYA\nASIN: B00M5ESME0\nPrice: $7\nPack: 4\nStock: 99",raw);
 assert.equal(copied.partNumber,"BKR5EYA");assert.equal(copied.brand,"NGK");assert.equal(copied.fitmentStatus,"unverified");for(const k of ["price","unitPrice","pack","quantity","availability","eta","rawText"])assert.equal(copied[k],undefined);
 assert.throws(()=>s.amazonCopiedDraft("ASIN: B000IYKXDW",raw),/ASIN does not match/);
});
test("shared Amazon parser reads exact copied tab-separated product table and does not infer price or fit",()=>{
 const s=globalThis.MotorNoteAmazonSpecs,raw="Brand Name\tNGK\nManufacturer Part Number\t2087\nNumber of Packs\t1\nNumber of Items\t1\nItem Highlight\tReplaces 90919-01177 90919-01177-000 3119 K16-U K16R-U 1765240. Up to 30k mile typical life.\nUPC\t805731361419\nUnit Count\t4 Count\nOEM Equivalent Part Number\t90098-66071-LEXUS,90098-66071-TOYOTA,90919-01176-LEXUS,90919-01176-TOYOTA,90919-01177-000-DAIHATSU,90919-01177-LEXUS,90919-01177-TOYOTA,90919-01244-LEXUS,90919-01244-TOYOTA,90919-01245-LEXUS,90919-01245-TOYOTA,90919-YZZAD-LEXUS,90919-YZZAD-TOYOTA\nIncluded Components\t2087\nItem Weight\t6.7 ounces\nManufacturer\tNGK\nModel Number\t2087\nManufacturer Warranty Description\tIncludes manufacturer provided warranty\nBest Sellers Rank\t\n#38,853 in Automotive (See Top 100 in Automotive)\n#212 in Automotive Replacement Spark Plugs\nASIN\tB00M5ESME0\nCustomer Reviews\t4.8 out of 5 stars 149Reviews\n",link="https://www.amazon.com/dp/B00M5ESME0";
 const spec=s.parseImport(raw);assert.equal(spec.provider,"Amazon");assert.equal(spec.brand,"NGK");assert.equal(spec.manufacturer,"NGK");assert.equal(spec.partNumber,"2087");assert.equal(spec.modelNumber,"2087");assert.equal(spec.upc,"805731361419");assert.equal(spec.weight,"6.7 ounces");assert.equal(spec.unitCount,"4 Count");assert.equal(spec.numberOfPacks,"1");assert.equal(spec.numberOfItems,"1");assert.match(spec.oemPartNumber,/90919-01176-TOYOTA/);assert.match(spec.listingRank,/#212 in Automotive Replacement Spark Plugs/);
 const copied=s.amazonCopiedDraft(raw+"Price: $19.99\nAvailable: 19\n","");assert.equal(copied.asin,"B00M5ESME0");assert.equal(copied.sourceUrl,link);assert.equal(copied.packQuantity,"4");assert.equal(copied.numberOfPacks,"1");assert.equal(copied.numberOfItems,"1");assert.equal(copied.partNumber,"2087");assert.equal(copied.fitmentStatus,"unverified");assert.match(copied.description,/Replaces/);for(const k of ["unitPrice","price","availableQuantity","availability","eta","quantity"])assert.equal(copied[k],undefined);
 const prior={asin:copied.asin,sourceUrl:link,brand:"My corrected brand",weight:"6.7 ounces",packQuantity:"2"},merged=s.mergeAmazonCopiedListing(prior,copied);assert.equal(merged.listing.brand,"My corrected brand");assert.equal(merged.listing.packQuantity,"2");assert.ok(merged.conflicts.includes("brand"));assert.ok(merged.conflicts.includes("packQuantity"));assert.equal(merged.listing.partNumber,"2087");assert.equal(merged.listing.upc,copied.upc);
 assert.throws(()=>s.amazonCopiedDraft(raw,"https://www.amazon.com/dp/B000IYKXDW"),/ASIN does not match/);
 const unknownPack=s.amazonCopiedDraft("ASIN: B00M5ESME0\nUnit Count: 6.7 ounce\nNumber of Items: 1");assert.equal(unknownPack.packQuantity,"");assert.equal(unknownPack.numberOfItems,"1");
});
test("non-Amazon product URL parses explicit structured identity and preserves metadata",async()=>{
 const url="https://www.powerstop.com/product/fixture",p={"@type":"Product",name:"Fixture brake kit",brand:{name:"PowerStop"},mpn:"KOE109",sku:"RETAIL-SKU",image:"https://www.powerstop.com/fixture.jpg",description:"Fixture product details",additionalProperty:[{name:"Position",value:"Front"}]};
 const markup=p=>'<script type="application/ld+json">'+JSON.stringify(p)+'</script>';
 const result=parsePublicProductHtml(markup(p),url);
 assert.equal(result.partNumber,"KOE109");assert.equal(result.sku,"RETAIL-SKU");assert.equal(result.attributes[0].value,"Front");assert.equal(result.imageUrl,p.image);
 assert.throws(()=>parsePublicProductHtml(markup({...p,mpn:undefined}),url),/manufacturer part number/);
 assert.throws(()=>parsePublicProductHtml(markup([p,p]),url),/unambiguous/);
 const origin="https://motornote.example",req=url=>new Request(origin+"/api/product-lookup/url",{method:"POST",headers:{origin,"x-motornote-product-lookup":"1","content-type":"application/json"},body:JSON.stringify({url})});
 let calls=0;const fetcher=async(target,options)=>{calls++;assert.equal(target,url);assert.equal(options.redirect,"manual");return new Response(markup(p),{headers:{"content-type":"text/html"}});};
 assert.equal((await servePublicProduct(req(url),{},{authorize:async()=>false,fetcher})).status,403);
 assert.equal((await servePublicProduct(req("https://127.0.0.1/product"),{},{authorize:async()=>true,fetcher})).status,422);
 assert.equal(calls,0);
 assert.equal((await servePublicProduct(req(url),{},{authorize:async()=>true,fetcher})).status,200);
 assert.equal(calls,1);
 assert.equal((await servePublicProduct(req(url),{},{authorize:async()=>true,fetcher:async()=>new Response(null,{status:302,headers:{location:"https://127.0.0.1"}})})).status,422);
 const api=globalThis.MotorNoteAmazonSpecs;
 const spec=await api.retrieveListing(url,async(endpoint,options)=>{assert.equal(endpoint,"/api/product-lookup/url");assert.equal(JSON.parse(options.body).url,url);return new Response(JSON.stringify(result));});
 const legacy={id:"old",partNumber:"KOE109",quantity:2,unitCost:14,productSpec:{asin:"B00AN5RX70",brand:"PowerStop"}};
 assert.equal(api.matches(spec,[legacy]).length,1);
 const updated=api.applyToPart(legacy,spec,{existing:true});assert.equal(updated.id,legacy.id);assert.equal(updated.quantity,2);assert.equal(updated.unitCost,14);assert.deepEqual(updated.productSpec,legacy.productSpec);assert.equal(updated.publicProductSpecs[0].sourceUrl,url);
 assert.throws(()=>api.applyToPart({...legacy,productSpec:{brand:"Other"}},spec,{existing:true}),/identity/);
});

test("public product lookup follows bounded same-retailer redirects and verifies canonical URL provenance",async()=>{
 const origin="https://motornote.example",original="https://powerstop.com/product/fixture",canonical="https://www.powerstop.com/products/fixture/";
 const req=()=>new Request(origin+"/api/product-lookup/url",{method:"POST",headers:{origin,"x-motornote-product-lookup":"1","content-type":"application/json"},body:JSON.stringify({url:original+"?utm_source=test"})});
 const markup='<script type="application/ld+json">'+JSON.stringify({"@type":"Product",name:"Fixture brake kit",brand:"PowerStop",mpn:"KOE109"})+'</script>';
 const calls=[],fetcher=async(target,options)=>{calls.push(target);assert.equal(options.redirect,"manual");assert.equal(options.headers.Cookie,undefined);if(target===original)return new Response(null,{status:301,headers:{location:canonical}});assert.equal(target,canonical);return new Response(markup,{headers:{"content-type":"text/html"}});};
 const response=await servePublicProduct(req(),{},{authorize:async()=>true,fetcher});assert.equal(response.status,200);
 const data=await response.json();assert.deepEqual(calls,[original,canonical]);assert.equal(data.requestedUrl,original);assert.equal(data.sourceUrl,canonical);assert.deepEqual(data.redirectChain,calls);
 const api=globalThis.MotorNoteAmazonSpecs;
 const spec=await api.retrieveListing(original+"?utm_source=test",async()=>new Response(JSON.stringify(data)));assert.equal(spec.partNumber,"KOE109");assert.equal(spec.sourceUrl,canonical);
 for(const location of ["https://127.0.0.1/product","https://www.walmart.com/ip/fixture","http://powerstop.com/product/fixture","/account/login",original]){
  let hits=0;const blocked=await servePublicProduct(req(),{},{authorize:async()=>true,fetcher:async()=>{hits++;return new Response(null,{status:301,headers:{location}});}});assert.equal(blocked.status,422);assert.equal(hits,1);
 }
 let hops=0;const exhausted=await servePublicProduct(req(),{},{authorize:async()=>true,fetcher:async()=>new Response(null,{status:301,headers:{location:"/product/redirect-"+(++hops)}})});assert.equal(exhausted.status,422);assert.equal(hops,5);
 await assert.rejects(()=>api.retrieveListing(original,async()=>new Response(JSON.stringify({...data,redirectChain:[original,"https://www.walmart.com/ip/fixture",canonical]}))),/unverified/);
});

test("retailer HTTP 429 preserves Retry-After and avoids repeat upstream calls",async()=>{
 const origin="https://motornote.example",url="https://www.wagnerbrake.com/product/rate-limit-fixture";
 const req=()=>new Request(origin+"/api/product-lookup/url",{method:"POST",headers:{origin,"x-motornote-product-lookup":"1","content-type":"application/json"},body:JSON.stringify({url})});
 let clock=Date.parse("2026-12-09T12:00:00Z"),calls=0;
 const fetcher=async()=>{calls++;return new Response(null,{status:429,headers:{"retry-after":"90"}});};
 const options={authorize:async()=>true,fetcher,now:()=>clock};
 const first=await servePublicProduct(req(),{},options);assert.equal(first.status,429);assert.equal(first.headers.get("retry-after"),"90");
 const data=await first.json();assert.equal(data.code,"RETAILER_RATE_LIMIT");assert.equal(Date.parse(data.retryAt),clock+90000);
 clock+=10000;
 const again=await servePublicProduct(req(),{},options);assert.equal(again.status,429);assert.equal(again.headers.get("retry-after"),"80");assert.equal(calls,1);
 clock+=80000;
 assert.equal((await servePublicProduct(req(),{},options)).status,429);assert.equal(calls,2);
});
test("browser respects retailer cooldown and reviewed manual metadata remains distinct from fetched data",async()=>{
 const api=globalThis.MotorNoteAmazonSpecs,url="https://www.densoautoparts.com/product/rate-limit-fixture";let calls=0;
 const fetcher=async()=>{calls++;return new Response(JSON.stringify({code:"RETAILER_RATE_LIMIT",retryAt:new Date(Date.now()+60000).toISOString()}),{status:429,headers:{"retry-after":"60"}});};
 await assert.rejects(()=>api.retrieveListing(url,fetcher),e=>e.code==="RETAILER_RATE_LIMIT"&&!!e.retryAt);
 await assert.rejects(()=>api.retrieveListing(url,fetcher),e=>e.code==="RETAILER_RATE_LIMIT");assert.equal(calls,1);
 const spec={provider:"Public product page",schemaVersion:1,sourceUrl:url,description:"Fixture",brand:"Denso",partNumber:"MANUAL-FIXTURE",manualReviewedAt:new Date().toISOString(),linkOnly:false};
 const saved=api.applyToPart({id:"fixture"},spec);assert.equal(saved.quantity,0);assert.equal(saved.publicProductSpecs[0].sourceUrl,url);assert.equal(saved.publicProductSpecs[0].listingRetrievedAt,undefined);assert.ok(saved.publicProductSpecs[0].manualReviewedAt);
 assert.throws(()=>api.applyToPart({id:"fixture"},{...spec,manualReviewedAt:undefined}),/review/);
});

test("Costco researched catalog reference retains retailer identifiers and requires explicit existing record confirmation",async()=>{
 const api=globalThis.MotorNoteAmazonSpecs;
 let calls=0;const fetcher=async()=>{calls++;throw Error("No network lookup should occur for a researched reference");};
 const spec=await api.retrieveListing("https://www.costco.com/.product.100527865.html",fetcher);
 assert.equal(calls,0);assert.equal(spec.sku,"997930");assert.equal(spec.retailerProductId,"100527865");assert.equal(spec.partNumber,"");assert.equal(spec.barcode,"");assert.equal(spec.listingRetrievedAt,undefined);assert.ok(spec.catalogReviewedAt);
 assert.deepEqual(api.researchedCatalogReference("https://www.costco.com/p/-/100527865"),spec);
 assert.equal(api.researchedCatalogReference("https://www.costco.com/p/-/100527866"),null);
 assert.equal(api.researchedCatalogReference("https://www.costco.com.evil.example/.product.100527865.html"),null);
 const existing={id:"oil-fixture",description:"Legacy oil",quantity:10,unitCost:3,unit:"each",vehicleCompatibility:"Universal"};
 assert.throws(()=>api.applyToPart(existing,spec),/confirm/);
 assert.throws(()=>api.applyToPart(existing,spec,{existing:true}),/confirm/);
 const result=api.applyToPart(existing,spec,{existing:true,retailerConfirmed:true});
 const {publicProductSpecs,...rest}=result;assert.deepEqual(rest,existing);assert.equal(publicProductSpecs[0].sku,"997930");
});

test("public listing returns only one explicit USD offer candidate, no checkout inference",()=>{const p={"@type":"Product",name:"Fixture part",mpn:"K16R-U"},offer={"@type":"Offer",price:"3.19",priceCurrency:"USD",availability:"https://schema.org/InStock",shippingDetails:{deliveryTime:{transitTime:{maxValue:1}}}},url="https://www.powerstop.com/product/fixture",parse=offers=>parsePublicProductHtml('<script type="application/ld+json">'+JSON.stringify({...p,offers})+'</script>',url);const row=parse(offer).listingOffer;assert.equal(row.listingPrice,3.19);assert.equal(row.availability,"in-stock");assert.equal(row.quantityVerified,false);assert.equal(row.shipping,null);assert.equal(row.tax,null);assert.equal(row.eta,null);assert.equal(parse([{...offer},{...offer}]).listingOffer,undefined);assert.equal(parse({...offer,priceCurrency:"CAD"}).listingOffer,undefined);assert.equal(parse({...offer,"@type":"AggregateOffer"}).listingOffer,undefined);});
test("Advance retailer terms prohibit automated navigation; direct lookup stops before network",async()=>{
 const request=new Request("https://app.example/api/product-lookup/url",{method:"POST",headers:{origin:"https://app.example","x-motornote-product-lookup":"1","content-type":"application/json"},body:JSON.stringify({url:"https://shop.advanceautoparts.com/p/ngk-fixture"})});
 let calls=0;const result=await servePublicProduct(request,{},{authorize:async()=>true,fetcher:async()=>{calls++;throw Error("must not fetch");}});assert.equal(result.status,422);assert.equal(calls,0);
});
