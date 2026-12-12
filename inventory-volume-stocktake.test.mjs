import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const c=createRequire(import.meta.url)("./public/inventory-capture.js");
const oil={id:"oil",description:"Fixture motor oil",inventoryClass:"consumable",quantity:2,reservedQuantity:1,unit:"jug",unitCost:19.25,packageMeasure:c.validatePackageMeasure(5,"qt")};
const ledger=[{id:"movement-1",itemId:"oil"},{id:"other-1",itemId:"other"}];
const now="2026-12-09T14:00:00.000Z";
const draft=(p=oil,j=ledger,held=1)=>({basis:c.volumeObservationBasis(p,j,held),fullCount:1,openVolume:2,unit:"qt",confirmed:true});
test("One full jug and two quarts in an opened jug yields seven measured quarts and at least two unreserved",()=>{
 const before=JSON.stringify(oil),observation=c.measureRemainingVolume(oil,ledger,1,draft(),now);
 const measured={...oil,volumeObservation:observation};
 assert.deepEqual(c.measuredVolumeStatus(measured,ledger,1),{status:"measured",observedAt:now,total:7,unreservedMinimum:2,unit:"qt",fullCount:1,openCount:1});
 assert.equal(JSON.stringify(oil),before);
 assert.equal(measured.quantity,2);assert.equal(measured.unitCost,19.25);assert.equal(measured.reservedQuantity,1);
});
test("Missing or changed observation never implies full contents or usable volume",()=>{
 assert.deepEqual(c.measuredVolumeStatus(oil,ledger,1),{status:"unmeasured"});
 const measured={...oil,volumeObservation:c.measureRemainingVolume(oil,ledger,1,draft(),now)};
 const staleCases=[
 [{...measured,quantity:3},ledger,1],
 [measured,ledger,0],
 [{...measured,packageMeasure:c.validatePackageMeasure(4,"qt")},ledger,1],
 [{...measured,description:"Different oil"},ledger,1],
 [measured,[...ledger,{id:"movement-2",itemId:"oil"}],1]
 ];
 for(const [p,j,held] of staleCases){const result=c.measuredVolumeStatus(p,j,held);assert.equal(result.status,"stale");assert.equal(result.total,undefined);}
 assert.equal(c.measuredVolumeStatus(measured,[...ledger,{id:"other-2",itemId:"other"}],1).status,"measured");
});
test("Reject overcapacity, stale input, negative amounts, unconfirmed or nonintegral package counts",()=>{
 for(const changed of [{fullCount:2,openVolume:1},{fullCount:3},{fullCount:0.5},{fullCount:""},{openVolume:""},{openVolume:-1},{openVolume:6},{unit:"oz"},{confirmed:false},{basis:null}])assert.throws(()=>c.measureRemainingVolume(oil,ledger,1,{...draft(),...changed},now));
 assert.throws(()=>c.measureRemainingVolume({...oil,quantity:3},ledger,1,draft(),now),/changed/);
 const empty=c.measureRemainingVolume(oil,ledger,1,{...draft(),fullCount:0,openVolume:0},now);
 assert.equal(c.measuredVolumeStatus({...oil,volumeObservation:empty},ledger,1).unreservedMinimum,0);
});
test("Package observations require a confirmed consumable package basis",()=>{
 assert.equal(c.volumeObservationBasis({...oil,unit:"qt"},ledger,1),null);
 assert.equal(c.volumeObservationBasis({...oil,inventoryClass:"unclassified"},ledger,1),null);
 assert.equal(c.volumeObservationBasis({...oil,packageMeasure:undefined},ledger,1),null);
 assert.equal(c.volumeObservationBasis({...oil,quantity:1.5},ledger,1),null);
 assert.equal(c.volumeObservationBasis(oil,ledger,3),null);
});
