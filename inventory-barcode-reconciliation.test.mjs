import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const c=createRequire(import.meta.url)("./public/inventory-capture.js");
const oil={title:"Fixture Brand Full Synthetic Motor Oil 5W-30",brand:"Fixture Brand",model:"OIL-530",size:"5 qt",category:"Motor oil"};
const code="036000291452";
const stock={id:"old",description:"Fixture Brand Full Synthetic Motor Oil 5W-30",partNumber:"OIL-530",brand:"Fixture Brand",quantity:2,reservedQuantity:1,unit:"jug",unitCost:23.75,vehicleCompatibility:"Test Vehicle",reorderMinimum:1,reorderTarget:3,productSpec:{asin:"B000FIX123",brand:"Fixture Brand"}};
test("Equivalent valid GTIN formats find the same stock, while internal labels remain literal",()=>{
 const p={id:"p",barcode:"0036000291452"};
 assert.equal(c.matches(code,[p])[0].id,"p");
 assert.equal(c.matches("00036000291452",[p])[0].id,"p");
 assert.deepEqual(c.matches("000123",[{barcode:"123"}]),[]);
});
test("Exact manufacturer number and brand suggest a legacy item; similar description requires review",()=>{
 const rows=c.legacyBarcodeCandidates(code,oil,[{...stock,id:"wrong",brand:"Other"},{...stock,id:"no-number",partNumber:"",brand:""},{...stock,id:"old"}]);
 assert.equal(rows[0].id,"old");assert.equal(rows[0].evidence,"Manufacturer number + brand");assert.equal(rows[1].id,"no-number");
 assert.equal(rows.find(x=>x.id==="wrong").eligible,false);
});
test("Do not reconcile different package, viscosity, barcode or manufacturer number",()=>{
 const rows=c.legacyBarcodeCandidates(code,oil,[
 {...stock,id:"size",packageSizeLabel:"1 qt"},
 {...stock,id:"grade",description:"Fixture Brand Full Synthetic Motor Oil 0W-20"},
 {...stock,id:"other-code",barcode:"079118900502"},
 {...stock,id:"part-number",partNumber:"DIFFERENT"},
 {...stock,id:"archived",manualArchive:true},
 {...stock,id:"set",componentConversion:{id:"conversion"}},
 {...stock,id:"component",componentSource:{id:"parent"}}
 ]);
 assert.equal(rows.length,4);
 assert.ok(rows.every(x=>!x.eligible));
 assert.match(rows.find(x=>x.id==="size").conflicts.join(),/package size/);
 assert.match(rows.find(x=>x.id==="grade").conflicts.join(),/specification/);
});
test("Recognize consumables but do not turn replacement parts or kits into fluids",()=>{
 const cases=[["SAE 5W-30 Full Synthetic Motor Oil","engine-oil"],["Rain-X Windshield Washer Fluid","washer-fluid"],["DOT 3 Brake Fluid","brake-fluid"],["Engine Coolant","coolant"],["Scott Shop Towels","shop-rags"],["CVT Fluid","transmission-fluid"],["Brake cleaner","cleaner"]];
 for(const [title,category] of cases)assert.equal(c.classifyProduct({title}).consumableCategory,category);
 for(const title of ["Oil filter","Windshield washer fluid reservoir","Brake fluid tester","Motor oil change kit","Engine coolant temperature sensor","Brake pads"])assert.equal(c.classifyProduct({title}).inventoryClass,"unclassified");
 assert.equal(c.classifyProduct(oil).packageSizeLabel,"5 qt");
});
test("Confirmed reconciliation only enriches metadata and preserves all quantities, costs, source and project-related fields",()=>{
 const inventory=[stock,{id:"unrelated",quantity:3}],before=JSON.stringify(inventory);
 const result=c.linkLegacyBarcode(inventory,"old",code,oil,"Test provider",{classification:true});
 const linked=result[0];
 for(const [k,v] of Object.entries(stock))assert.deepEqual(linked[k],v,k);
 assert.equal(linked.barcode,code);assert.equal(linked.inventoryClass,"consumable");assert.equal(linked.consumableCategory,"engine-oil");assert.equal(linked.packageSizeLabel,"5 qt");assert.equal(linked.barcodeProductSpec.source,"Test provider");
 assert.equal(result[1],inventory[1]);assert.equal(JSON.stringify(inventory),before);assert.equal(result.length,inventory.length);
 assert.throws(()=>c.linkLegacyBarcode([...inventory,{id:"owner",barcode:code}],"old",code,oil,"Test"),/belongs to another/);
 assert.throws(()=>c.linkLegacyBarcode([{...stock,packageSizeLabel:"1 qt"}],"old",code,oil,"Test"),/conflicts/);
 const without=c.linkLegacyBarcode(inventory,"old",code,oil,"Test",{classification:false});assert.equal(without[0].inventoryClass,undefined);
});
