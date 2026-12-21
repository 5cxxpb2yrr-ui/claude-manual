import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const source=readFileSync(new URL("../public/inventory-capture.js",import.meta.url),"utf8");
function fixture(results){
 let calls=0,regions=[],released=false,cleared=false;
 const canvas={width:0,height:0,getContext(){return {fillRect(){},drawImage(...args){regions.push(args.slice(1,5));}}}};
 const root={BarcodeDetector:class{async detect(){return (results[calls++]||[]).map(rawValue=>({rawValue}));}},
 URL:{createObjectURL:()=>"blob:local",revokeObjectURL:()=>{released=true;}},
 Image:class{naturalWidth=1536;naturalHeight=2048;set src(value){this.onload();}},
 document:{createElement:()=>canvas}};
 vm.runInNewContext(source,root);
 return {scan:opts=>root.MotorNoteCapture.scanImage({size:100,type:"image/jpeg"},opts),stats:()=>({calls,regions,released,cleared:canvas.width===0&&canvas.height===0})};
}
test("full packaging photo checks overlapping regions and prefers the printed retail UPC over unrelated package codes",async()=>{
 const f=fixture([["lot-qr"],["0074130017573"],[],[],["074130017573"]]);
 assert.equal(await f.scan({preferGTIN:true}),"074130017573");
 const s=f.stats();assert.equal(s.calls,8);assert.equal(s.regions.length,7);assert.ok(s.regions[0][0]>600&&s.regions[0][1]>800);assert.ok(s.released&&s.cleared);
});
test("different regional GTINs require a closer single-label photo",async()=>{
 const f=fixture([[],["074130017573"],["5901234123457"]]);
 await assert.rejects(f.scan({preferGTIN:true}),/Multiple barcodes/);assert.ok(f.stats().released&&f.stats().cleared);
});
test("generic location barcode remains supported and no-code failure releases the photo",async()=>{
 const f=fixture([["GARAGE-A1"]]);assert.equal(await f.scan(),"GARAGE-A1");assert.equal(f.stats().calls,1);
 const empty=fixture([]);await assert.rejects(empty.scan({preferGTIN:true}),/No barcode found/);assert.ok(empty.stats().released&&empty.stats().cleared);
});
