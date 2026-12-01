import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../public/garage.html",import.meta.url),"utf8");
const start=html.indexOf("projectReceiptCandidates(project,req){"),end=html.indexOf("projectRemainingPart(req) {",start);
const methods=html.slice(start,end);
function fixture(approved=true){
 const req={id:"r",description:"Oxygen sensor",partNumber:"ABC",quantity:2,status:"Required"};
 const project={id:"p",vehicleId:"s",status:"Planned",partRequirements:[req]};
 const stock={id:"i",description:"Oxygen sensor",partNumber:"ABC",quantity:1,reservedQuantity:0,vehicleCompatibility:"Subaru",unit:"each",unitCost:20};
 const order={status:"Partially received",lines:[{demandKey:"project:p:r",inventoryId:"i",receivedQuantity:1}]};
 const app=new Function("confirm","alert","return ({"+methods+"})")(()=>approved,()=>{});
 Object.assign(app,{projects:[project],vehicles:[{id:"s",name:"Subaru"}],inventory:[stock],vendorOrders:[order],legacyMaintenanceHeld:()=>0,projectRemainingPart:r=>r.quantity-(r.consumedQuantity||0),saveToStorage:async()=>true});
 return {app,project,req,stock,order};
}
test("partial delivery is visible but insufficient; further receipt enables review",async()=>{
 const {app,project,stock,order}=fixture();
 assert.equal(app.projectReceivedReview()[0].ready,false);
 assert.equal(await app.linkProjectReceipt(project,"r","i"),false);
 stock.quantity=2;order.lines[0].receivedQuantity=2;
 assert.equal(app.projectReceivedReview(order)[0].ready,true);
 assert.equal(await app.linkProjectReceipt(project,"r","i"),true);
 assert.equal(project.partRequirements[0].inventoryId,"i");
 assert.equal(stock.quantity,2);assert.equal(stock.reservedQuantity,0);
 assert.equal(app.projectReceivedReview().length,0);
});
test("fitment, converted sets, competing reservations and unrelated orders cannot create ready links",()=>{
 const {app,stock,order,project}=fixture();stock.quantity=2;
 stock.vehicleCompatibility="Scion";assert.equal(app.projectReceivedReview().length,0);
 stock.vehicleCompatibility="Subaru";stock.componentConversion={};assert.equal(app.projectReceivedReview().length,0);
 delete stock.componentConversion;app.legacyMaintenanceHeld=()=>1;assert.equal(app.projectReceivedReview()[0].ready,false);
 assert.equal(app.projectReceivedReview({lines:[]}).length,0);
 project.status="Completed";assert.equal(app.projectReceivedReview(order).length,0);
});
test("cancel or failed save leaves requirement untouched",async()=>{
 const canceled=fixture(false);canceled.stock.quantity=2;assert.equal(await canceled.app.linkProjectReceipt(canceled.project,"r","i"),false);
 const {app,project,stock}=fixture();stock.quantity=2;app.saveToStorage=async()=>false;
 assert.equal(await app.linkProjectReceipt(project,"r","i"),false);assert.equal(project.partRequirements[0].inventoryId,undefined);
});
