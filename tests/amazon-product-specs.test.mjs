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
