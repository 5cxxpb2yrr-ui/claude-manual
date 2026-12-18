import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const c=createRequire(import.meta.url)("./public/inventory-capture.js");
test("Parse single package volumes and equivalent dual-unit labels",()=>{
 assert.deepEqual(c.parsePackageMeasure("5 qt"),{amount:5,unit:"qt"});
 assert.deepEqual(c.parsePackageMeasure("4.73 L (5 US qt)"),{amount:5,unit:"qt"});
 assert.deepEqual(c.parsePackageMeasure("1 gallon (128 fl oz)"),{amount:1,unit:"gal"});
 for(const label of ["2 x 5 qt","5 qt pack of 2","5 qt / 1 gallon","12 oz","1 imperial gallon","0 qt",""])assert.equal(c.parsePackageMeasure(label),null,label);
});
test("Nominal capacity requires confirmed per-stock-unit metadata and a package-based stock unit",()=>{
 const p={id:"oil",quantity:2,unit:"jug",unitCost:19.25,packageMeasure:c.validatePackageMeasure(5,"qt")};
 const before=JSON.stringify(p);
 assert.deepEqual(c.nominalPackageVolume(p,2,"qt"),{amount:10,unit:"qt"});
 assert.deepEqual(c.nominalPackageVolume(p,1,"qt"),{amount:5,unit:"qt"});
 assert.deepEqual(c.nominalPackageVolume(p,2,"l"),{amount:9.464,unit:"l"});
 assert.equal(c.nominalPackageVolume({...p,unit:"qt"},2),null);
 assert.equal(c.nominalPackageVolume({...p,packageMeasure:{...p.packageMeasure,confirmed:false}},2),null);
 assert.equal(c.nominalPackageVolume(p,-1),null);
 assert.equal(c.nominalPackageVolume({...p,manualArchive:true},2),null);
 assert.equal(JSON.stringify(p),before);
});
test("Validation rejects nonpositive, unsupported and nonfinite volumes",()=>{
 for(const [amount,unit] of [[0,"qt"],[-1,"l"],["","qt"],[Infinity,"ml"],[5,"oz"],[5,"kg"],[5,"toString"]])assert.throws(()=>c.validatePackageMeasure(amount,unit));
});
