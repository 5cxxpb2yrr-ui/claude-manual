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

test("freeform photographed motor-oil label resolves OCR grade and corroborated container capacity without inventing a part number",()=>{
 const raw="KIRKLAND\nFULL SYNTHETIC\nSAE OW-20\nMOTOR OIL\ndexos\"1\nGM APPROVED-GEN 3\n5 US OT (4.73 L / 1.25°GAL)\n9 US QT";
 const l=api.labelRecognition(raw);
 assert.equal(l.brand,"Kirkland Signature");
 assert.equal(l.grade,"0W-20");
 assert.equal(l.formulation,"Full synthetic");
 assert.deepEqual(l.measure,{amount:5,unit:"qt"});
 assert.equal(l.attributes.find(a=>a.name==="Approval").value,"dexos1 Gen 3");
 const s=api.labelImport(l.text,"",l.title);
 assert.equal(s.partNumber,"");assert.equal(s.barcode,"");assert.ok(s.labelIdentity);
 assert.throws(()=>api.applyToPart({},s),/Confirm/);
 const created=api.applyToPart({id:"photo" },s,{manualConfirmed:true});
 assert.equal(created.inventoryClass,"consumable");assert.equal(created.consumableCategory,"engine-oil");
 assert.equal(created.quantity,0);assert.equal(created.unitCost,0);assert.equal(created.vehicleCompatibility,"");
 assert.deepEqual(created.packageMeasure,{amount:5,unit:"qt",basis:"one-stock-unit",confirmed:true});
 assert.deepEqual(api.matches(s,[created]),[created]);
 const prior={...created,quantity:2,unitCost:14,vehicleCompatibility:"verified separately"};
 const updated=api.applyToPart(prior,s,{existing:true,manualConfirmed:true});
 assert.equal(updated.quantity,2);assert.equal(updated.unitCost,14);assert.equal(updated.vehicleCompatibility,"verified separately");
 assert.equal(api.labelRecognition("KIRKLAND FULL SYNTHETIC SAE 0W-20 MOTOR OIL SAE 5W-30 5 QT").grade,"");
 assert.equal(api.labelRecognition("KIRKLAND FULL SYNTHETIC SAE 0W-20 MOTOR OIL 5 QT 9 QT").measure,null);
 assert.equal(api.labelRecognition("MOTOR OIL FILTER SAE 0W-20").recognized,false);
});

test("noisy Zerex coolant photo OCR identifies variant and package without inferring vehicle fitment",()=>{
 const raw="\"= HONDA' | HYUNDAY | NISSAN | SUBARU\nSEE BACKFOR ROOT DETALS\nEREX\nASIAN VEHICLE\nPree\nOLANT\nDILUTED ANTIER\nB1 canon (3.78L)\n* HONDA'| HYUNDAI | NISSAN | SUBARU |\n»\\Y/ Valvoline\nASIAN VEHICLE —\nANTIFREEZE AER 50/50\ncootmnr + () [EREED\nB1GAUON (378) wwe\nTEREX\nASIAN VEHICLE\nREAD BACK PANE\n50/50\nDO NOT ADD\n\"= HONDA AHR [NEA | SUBARU\nBACK FOR ADDITIONAL DETALS\nIER\n+7 valvoline\nASIAN VEHICLE\nBORATE FREE FORMULA\nPREDILUTED A\nNTIF\nOLANT\nB1 cao (3.78L)\nHONDA | HYUNDAI | NISSAN | SUBARU\n| Valvoline\nBR GALLON (3781)\n| ASIAN VEHICLE —\ni ANTIFREEZE fg 50/50 ee\n$1 COOLANT pred Hh";
 const result=api.labelRecognition(raw),attrs=Object.fromEntries(result.attributes.map(a=>[a.name,a.value]));
 assert.equal(result.brand,"ZEREX");assert.equal(result.category,"coolant");
 assert.equal(attrs["Manufacturer brand"],"Valvoline");assert.equal(attrs["Product line"],"Asian Vehicle");
 assert.equal(attrs["Concentration"],"50/50 prediluted");assert.equal(attrs["Vehicle makes listed (label claim)"],"Honda, Hyundai, Nissan, Subaru");
 assert.equal(attrs["Formula"],"Borate free");assert.equal(attrs["Package capacity"],"1 US gal / 3.78 L");
 assert.equal(attrs["Coolant color"],undefined);assert.equal(attrs["Guarantee shown"],undefined);
 const spec=api.labelImport(result.text,"",result.title);assert.equal(spec.labelIdentity.category,"coolant");assert.deepEqual(spec.labelIdentity.measure,{amount:1,unit:"gal"});
 assert.throws(()=>api.applyToPart({},spec),/Confirm/);
 const p=api.applyToPart({id:"coolant"},spec,{manualConfirmed:true});
 assert.equal(p.inventoryClass,"consumable");assert.equal(p.consumableCategory,"coolant");assert.equal(p.quantity,0);assert.equal(p.vehicleCompatibility,"");assert.equal(p.partNumber,"");assert.equal(p.barcode,"");
 assert.deepEqual(api.matches(spec,[p]),[p]);
 const other=api.labelRecognition("ZEREX Valvoline ASIAN VEHICLE ANTIFREEZE COOLANT 50/50 TOYOTA 1 GALLON"),otherSpec=api.labelImport(other.text,"",other.title);
 assert.notEqual(otherSpec.labelIdentity.key,spec.labelIdentity.key);assert.equal(api.matches(otherSpec,[p]).length,0);
 assert.throws(()=>api.applyToPart(p,otherSpec,{existing:true,manualConfirmed:true}),/differs/);
 const conflict=api.labelRecognition("ZEREX Valvoline ASIAN VEHICLE ANTIFREEZE COOLANT 50/50 CONCENTRATE SUBARU 1 GALLON");assert.equal(api.labelImport(conflict.text,"",conflict.title).labelIdentity,undefined);
 assert.equal(api.labelRecognition("Valvoline BRAKE FLUID DOT 4 12 FL OZ").category,"brake-fluid");
 assert.equal(api.labelRecognition("Castrol TRANSMISSION FLUID DEXRON VI 1 QT").category,"transmission-fluid");
 assert.equal(api.labelRecognition("Valvoline GEAR OIL SAE 75W-90 GL-5 1 QT").category,"gear-oil");
 assert.equal(api.labelRecognition("Valvoline POWER STEERING FLUID 1 QT").category,"power-steering-fluid");
 assert.equal(api.labelRecognition("Prestone WINDSHIELD WASHER FLUID 1 GALLON").category,"washer-fluid");
});

test("rear coolant label with decoded retail barcode and explicit part number saves without package capacity",()=>{
 const raw="ZEREX by Valvoline\nASIAN VEHICLE ANTIFREEZE COOLANT 50/50\nHonda Subaru\nSilicate and borate free\nPART NO: 861398\nLOT 1208";
 const review=api.photoLabelReview(raw,"074130017573");
 assert.equal(review.barcode,"074130017573");assert.equal(review.partNumber,"861398");assert.equal(review.complete,true);assert.equal(review.measure,null);
 const spec=api.labelImport(review.text,"",review.title);assert.equal(spec.barcode,"074130017573");assert.equal(spec.partNumber,"861398");assert.equal(spec.labelIdentity,undefined);
 const p=api.applyToPart({id:"rear-label"},spec,{manualConfirmed:true});
 assert.equal(p.barcode,"074130017573");assert.equal(p.partNumber,"861398");assert.equal(p.quantity,0);assert.equal(p.vehicleCompatibility,"");assert.equal(p.packageMeasure,undefined);assert.equal(p.consumableCategory,"coolant");
 assert.equal(api.matchEvidence(spec,{barcode:"0074130017573"}),"Exact barcode");
 assert.equal(api.photoLabelReview(raw+"\nPART NO: 861399","074130017574").partNumber,"");
 assert.equal(api.photoLabelReview(raw,"074130017574").barcode,"");
 assert.equal(api.photoLabelReview("LOT 861398, 074130017573","").partNumber,"");
});
