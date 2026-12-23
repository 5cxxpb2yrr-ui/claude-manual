import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const read=p=>readFileSync(new URL("../public/"+p,import.meta.url),"utf8");
const complete="ZEREX Valvoline ASIAN VEHICLE ANTIFREEZE COOLANT 50/50 Honda Subaru PART NO: 861398";
function fixture(texts,code="074130017573"){
 let reads=0,closed=0,revoked=0;const canvas={width:0,height:0,getContext(){return {fillRect(){},drawImage(){},getImageData(){return {data:new Uint8ClampedArray([0,0,0,255])}},putImageData(){}}}};
 class LocalURL extends URL{static createObjectURL(){return "blob:fixture"}static revokeObjectURL(){revoked++;}}
 const root={URL:LocalURL,location:{origin:"https://local.test"},BarcodeDetector:class{async detect(){return code?[{rawValue:code}]:[]}},
 Image:class{naturalWidth=150;naturalHeight=200;set src(v){this.onload();}},document:{createElement:()=>canvas},
 Tesseract:{async createWorker(){return {async setParameters(){},async recognize(){const text=texts[Math.min(reads++,texts.length-1)];return {data:{text,confidence:90}}},async terminate(){closed++;}}}}};
 vm.runInNewContext(read("amazon-product-specs.js"),root);vm.runInNewContext(read("inventory-capture.js"),root);
 return {scan:options=>root.MotorNoteCapture.extractProductLabelText({size:100,type:"image/jpeg"},()=>{},options),stats:()=>({reads,closed,revoked})};
}
test("adaptive photo OCR stops at three corroborating passes and detailed scan reads seven",async()=>{
 const quick=fixture([complete]);const r=await quick.scan();assert.equal(r.barcode,"074130017573");assert.equal(r.passes,3);assert.equal(r.earlyStop,true);assert.deepEqual(quick.stats(),{reads:3,closed:1,revoked:2});
 const detailed=fixture([complete]);const d=await detailed.scan({detailed:true});assert.equal(d.passes,7);assert.equal(d.earlyStop,false);assert.equal(detailed.stats().reads,7);
});
test("incomplete or uncorroborated OCR continues all seven passes",async()=>{
 const incomplete=fixture(["ZEREX Valvoline ASIAN VEHICLE ANTIFREEZE"],"");assert.equal((await incomplete.scan()).passes,7);
 const uncorroborated=fixture([complete,"",""]);assert.equal((await uncorroborated.scan()).passes,7);
});
