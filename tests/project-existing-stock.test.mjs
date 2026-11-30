import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const capture=require("../public/inventory-capture.js");
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("projectExistingStockCandidates(project,req){");
const end=html.indexOf("projectReceiptCandidates(project,req){",start);
const methods=html.slice(start,end);
function fixture(approved=true){
 const req={id:"r",description:"Oxygen sensor",partNumber:"ABC-1",quantity:1,status:"Required"};
 const project={id:"p",vehicleId:"s",status:"Planned",partRequirements:[req]};
 const stock={id:"i",description:"Oxygen sensor",partNumber:"ABC1",quantity:2,reservedQuantity:1,vehicleCompatibility:"Subaru",unit:"each",unitCost:20};
 const app=new Function("window","confirm","alert","return ({"+methods+"})")({MotorNoteCapture:capture},()=>approved,()=>{});
 Object.assign(app,{projects:[project],vehicles:[{id:"s",name:"Subaru"}],inventory:[stock],legacyMaintenanceHeld:()=>0,projectRemainingPart:r=>r.quantity-(r.consumedQuantity||0),saveToStorage:async()=>true});
 return {app,req,project,stock};
}
test("matching existing stock requires compatible identity, quantity and unit",()=>{
 const {app,req,project,stock}=fixture();
 assert.equal(app.projectExistingStockCandidates(project,req)[0].available,1);
 stock.vehicleCompatibility="Scion";assert.equal(app.projectExistingStockCandidates(project,req).length,0);
 stock.vehicleCompatibility="Not verified";assert.equal(app.projectExistingStockCandidates(project,req).length,0);
 stock.vehicleCompatibility="Subaru";stock.componentConversion={};assert.equal(app.projectExistingStockCandidates(project,req).length,0);
 delete stock.componentConversion;stock.unit="set";assert.equal(app.projectExistingStockCandidates(project,req).length,0);
 stock.unit="each";app.legacyMaintenanceHeld=()=>1;assert.equal(app.projectExistingStockCandidates(project,req).length,0);
});
test("existing orders prevent competing stock links",()=>{
 const {app,req,project}=fixture();app.vendorOrders=[{status:"Ordered",lines:[{demandKey:"project:p:r"}]}];
 assert.equal(app.projectExistingStockCandidates(project,req).length,0);
});
test("explicit link does not alter quantities and failed save restores requirement",async()=>{
 const {app,project,stock}=fixture();app.saveToStorage=async()=>false;assert.equal(await app.linkExistingProjectStock(project,"r","i"),false);assert.equal(project.partRequirements[0].inventoryId,undefined);
 app.saveToStorage=async()=>true;assert.equal(await app.linkExistingProjectStock(project,"r","i"),true);assert.equal(project.partRequirements[0].inventoryId,"i");assert.equal(stock.quantity,2);assert.equal(stock.reservedQuantity,1);
 const canceled=fixture(false);assert.equal(await canceled.app.linkExistingProjectStock(canceled.project,"r","i"),false);
});
