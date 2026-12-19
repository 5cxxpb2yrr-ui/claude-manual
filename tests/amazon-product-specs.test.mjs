import test from "node:test";
import assert from "node:assert/strict";
import "../public/amazon-product-specs.js";
const api=globalThis.MotorNoteAmazonSpecs;
const pasted=`| Manufacturer | ‎Wagner Brake |
| --- | --- |
| Brand | ‎Wagner |
| Item Weight | ‎2.36 pounds |
| Product Dimensions | ‎8.5 x 5.25 x 2.5 inches |
| Item model number | ‎Z832 |
| Manufacturer Part Number | ‎Z832 |
| OEM Part Number | ‎Z832 |
| Position | ‎Rear |
#### Additional Information
1. ASIN: B004JAXEOQ
2. Customer Reviews: 4.4 out of 5 stars [163 Reviews](https://www.amazon.com/gp/aw/cr/B004JAXEOQ)
3. Best Sellers Rank:
   - #1,158,621 in Automotive
   - #679 in Automotive Replacement Drum Brake Shoe
4.
5. Date First Available: January 15, 2011`;
const url="https://www.amazon.com/dp/B004JAXEOQ?ref_=ppx_printOD_title_mob_b_fed_asin_title_1_3";
test("Amazon markdown table and additional listing information",()=>{
 const s=api.parse(pasted,url,"Wagner rear drum brake shoes");
 assert.equal(s.asin,"B004JAXEOQ");assert.equal(s.sourceUrl,"https://www.amazon.com/dp/B004JAXEOQ");
 assert.equal(s.manufacturer,"Wagner Brake");assert.equal(s.brand,"Wagner");assert.equal(s.partNumber,"Z832");assert.equal(s.modelNumber,"Z832");assert.equal(s.oemPartNumber,"Z832");assert.equal(s.position,"Rear");assert.equal(s.weight,"2.36 pounds");assert.equal(s.dimensions,"8.5 x 5.25 x 2.5 inches");assert.equal(s.dateFirstAvailable,"January 15, 2011");
 assert.match(s.listingReviews,/4.4 out of 5 stars 163 Reviews/);assert.match(s.listingRank,/#679 in Automotive Replacement Drum Brake Shoe/);
 assert.equal(s.fitmentStatus,"unverified");
});
test("plain copied labels, tabs and URL-only ASIN",()=>{
 const s=api.parse("Manufacturer\nWagner Brake\nBrand\tWagner\nItem model number\nZ832",url);
 assert.equal(s.partNumber,"Z832");assert.equal(s.asin,"B004JAXEOQ");assert.equal(s.description,"Wagner Z832");
});
test("refuse conflicting identities and untrusted URLs",()=>{
 assert.throws(()=>api.parse(pasted,"https://www.amazon.com/dp/B000000000"),/does not match/);
 assert.throws(()=>api.parse(pasted,"https://amazon.com.evil.example/dp/B004JAXEOQ"),/direct HTTPS/);
 assert.throws(()=>api.parse(pasted,"javascript:alert(1)"),/direct HTTPS/);
 assert.throws(()=>api.parse(pasted+"\nManufacturer Part Number: DIFFERENT"),/Conflicting/);
 assert.throws(()=>api.parse("No product identity here"),/No manufacturer/);
});
test("metadata enrichment preserves stock, provenance and fitment; new reference has no stock",()=>{
 const s=api.parse(pasted,url),old={id:"fixture",partNumber:"Z-832",description:"Existing shoes",vendor:"Local supplier",quantity:2,unitCost:19.25,reservedQuantity:1,vehicleCompatibility:"Scion",componentSource:{parentId:"set"}};
 const enriched=api.applyToPart(old,s,{existing:true});
 assert.deepEqual(Object.fromEntries(Object.keys(old).map(k=>[k,enriched[k]])),old);
 assert.equal(enriched.productSpec.asin,s.asin);
 assert.deepEqual(api.matches(s,[enriched,{id:"other",partNumber:"Z833"}]),[enriched]);
 assert.throws(()=>api.applyToPart({...old,partNumber:"Z833"},s,{existing:true}),/differs/);
 const newRecord=api.applyToPart({id:"new",reservedQuantity:0},s);
 assert.equal(newRecord.quantity,0);assert.equal(newRecord.unitCost,0);assert.equal(newRecord.vehicleCompatibility,"");
 assert.equal(newRecord.vendor,"Amazon");assert.equal(newRecord.productSpec.fitmentStatus,"unverified");
});

test("generic product specifications preserve technical attributes and source without Amazon identity",()=>{
 const raw="Brand: Fixture\nMPN: GEN-42\nThread: M18 x 1.5\nOperating voltage: 24 V\n| Temperature range | -20 to 80 C |\nNotes: Verify seal material";
 const s=api.parseImport(raw,"https://manufacturer.example/products/gen-42","Fixture sensor");
 assert.equal(s.provider,"Manual specifications");assert.equal(s.sourceUrl,"https://manufacturer.example/products/gen-42");assert.equal(s.partNumber,"GEN-42");assert.equal(s.rawText,raw);assert.equal(s.attributes.find(a=>a.name==="Operating voltage").value,"24 V");
 const stock={id:"p",description:"Fixture existing",partNumber:"GEN-42",brand:"Fixture",quantity:7,unitCost:16,vehicleCompatibility:"Verified vehicle",reservedQuantity:3};
 assert.deepEqual(api.matches(s,[stock]),[stock]);
 const enriched=api.applyToPart(stock,s,{existing:true});assert.equal(enriched.publicProductSpecs[0].rawText,raw);for(const key of Object.keys(stock))assert.deepEqual(enriched[key],stock[key]);
 const created=api.applyToPart({id:"new",reservedQuantity:0},s);assert.equal(created.quantity,0);assert.equal(created.unitCost,0);assert.equal(created.vehicleCompatibility,"");
 assert.throws(()=>api.applyToPart({...stock,partNumber:"other"},s,{existing:true}));
 assert.throws(()=>api.parseImport("MPN: A\nMPN: B","","Fixture"),/Conflicting/);
 assert.throws(()=>api.parseImport(raw,"javascript:alert(1)","Fixture"),/HTTPS/);
 const local=api.parseImport("Viscosity: 5W-30\nCapacity: 5 qt","","Fixture oil");
 assert.equal(local.sourceUrl,"");assert.throws(()=>api.applyToPart(stock,local,{existing:true}),/confirm/);
 assert.equal(api.applyToPart(stock,local,{existing:true,manualConfirmed:true}).publicProductSpecs[0].rawText,local.rawText);
 assert.throws(()=>api.applyToPart({},local),/manufacturer part/);
 assert.equal(api.parseImport(pasted,url,"Wagner").provider,"Amazon");
});
