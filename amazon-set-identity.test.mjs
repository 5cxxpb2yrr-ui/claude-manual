import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const api=createRequire(import.meta.url)("./public/amazon-product-specs.js");
const spec={...api.parse("ASIN: B0DBHCFXCF\nManufacturer Part Number: AM-522","https://www.amazon.com/dp/B0DBHCFXCF","2pcs 22690-AB070 22641-AA760 Upstream Downstream Oxygen Sensor for 2018 2019 2020 Subaru XV(GT) 2.0i FB20 for Subaru Crosstrek 2.0L H4 22690AB070 22641AA760"),listingRetrievedAt:"2026-12-08T00:00:00Z"};
test("Retrieved oxygen sensor set is automotive; component references remain separate",()=>{
 assert.equal(api.isAutomotive(spec),true);
 assert.equal(api.isSetListing(spec),true);
 const parts=[{id:"set",partNumber:"AM-522",description:"Sensor set",quantity:1},{id:"up",partNumber:"22641AA760",description:"Sensor A",quantity:1},{id:"down",partNumber:"22690-AB070",description:"Sensor B",quantity:1},{id:"unrelated",partNumber:"12345",description:"Unrelated"}];
 const before=JSON.stringify(parts);
 assert.deepEqual(api.matches(spec,parts).map(p=>p.id),["set"]);
 assert.deepEqual(api.lookupSuggestions(spec,parts).map(p=>p.id),["up","down"]);
 assert.equal(JSON.stringify(parts),before);
});
test("Converted set parent remains review evidence, not a stock match",()=>{
 const parent={id:"parent",partNumber:"AM-522",description:"Converted set",componentConversion:{},productSpec:{asin:spec.asin},quantity:0};
 assert.deepEqual(api.matches(spec,[parent]),[]);
 assert.deepEqual(api.lookupSuggestions(spec,[parent]).map(p=>p.id),["parent"]);
});
test("Single sensor does not inherit set-specific suggestions",()=>{
 const single={...spec,description:"Upstream oxygen sensor 22641-AA760"};
 assert.equal(api.isAutomotive(single),true);
 assert.equal(api.isSetListing(single),false);
 assert.deepEqual(api.lookupSuggestions(single,[{id:"other",partNumber:"22641-AA760",description:"Sensor"}]),[]);
});
