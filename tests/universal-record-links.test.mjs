import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/garage.html',import.meta.url),'utf8');
const start=html.indexOf(' inventoryRecordLinks(id){');
const end=html.indexOf(' openInventoryRecordLink(link){',start);
const method=Function('return ({'+html.slice(start,end)+'})')().inventoryRecordLinks;
test('component links resolve original set and purchase without modifying records',()=>{
 const inventory=[{id:1,description:'Set',componentConversion:{}},{id:2,description:'Sensor',componentSource:{parentId:1}},{id:3,description:'Other',componentSource:{parentId:1}}];
 const vendorOrders=[{id:9,vendor:'Amazon',lines:[{inventoryId:1}]},{id:10,vendor:'Other',lines:[{inventoryId:99}]}];
 const state={inventory,vendorOrders};const before=JSON.stringify(state);
 assert.deepEqual(method.call(state,2).map(x=>x.target),[{stockId:1},{orderId:9}]);
 assert.deepEqual(method.call(state,1).map(x=>x.target),[{stockId:2},{stockId:3},{orderId:9}]);
 assert.deepEqual(method.call(state,999),[]);
 assert.equal(JSON.stringify(state),before);
});
test('converted set navigation opens the group instead of the edit form',()=>{
 assert.ok(html.includes('this.focusGarageSearchTarget("set:"+p.id)'));
 assert.ok(html.includes(':data-garage-search-target="\'set:\'+row.item.id"'));
 assert.ok(html.includes('@click="openInventoryRecordLink(link)"'));
});

test('explicit project and purchase line links do not infer relationships from names',()=>{
 const inventory=[{id:1,description:'Set',componentConversion:{}},{id:2,description:'Sensor',componentSource:{parentId:1}}];
 const projects=[{id:7,title:'Repair',vehicleId:4,partRequirements:[{inventoryId:2}]},{id:8,title:'Sensor',partRequirements:[{description:'Sensor'}]}];
 assert.deepEqual(method.call({inventory,projects},2).map(x=>x.target),[{stockId:1},{projectId:7,vehicleId:4,projectView:'parts'}]);
 const from=html.indexOf(' orderLineRecordLink(line){');
 const to=html.indexOf(' projectVehicleRecordLinks(project){',from);
 const resolve=Function('return ({'+html.slice(from,to)+'})')().orderLineRecordLink;
 assert.deepEqual(resolve.call({inventory},{inventoryId:'1'}).target,{stockId:1});
 assert.equal(resolve.call({inventory},{inventoryId:99}),null);
 assert.equal(resolve.call({inventory},{description:'Sensor'}),null);
});

test('tool custody links are reciprocal and exclude suggestions and returned tools',()=>{
 const from=html.indexOf(' projectToolRecordLinks(project){');
 const to=html.indexOf(' openProjectResourceLink(link){',from);
 const methods=Function('return ({'+html.slice(from,to)+'})')();
 const project={id:7,title:'Brake repair',vehicleId:4};
 const state={projects:[project],toolInventory:[{id:1,name:'Tool A',custody:{status:'checked-out',projectId:'7'}},{id:2,name:'Tool B',custody:{status:'available',projectId:7}},{id:3,name:'Tool C',custody:{status:'checked-out',projectId:8}}]};
 assert.deepEqual(methods.projectToolRecordLinks.call(state,project).map(x=>x.target),[{toolId:1}]);
 assert.deepEqual(methods.toolProjectRecordLink.call(state,1).target,{projectId:7,vehicleId:4});
 assert.equal(methods.toolProjectRecordLink.call(state,2),null);
 assert.equal(methods.toolProjectRecordLink.call(state,3),null);
 assert.ok(html.includes('@click="openProjectResourceLink(orderLineRecordLink(part))"'));
});

test('project vehicle, maintenance and service records resolve explicit ids',()=>{
 const from=html.indexOf(' projectVehicleRecordLinks(project){');
 const to=html.indexOf(' projectToolRecordLinks(project){',from);
 const methods=Function('return ({'+html.slice(from,to)+'})')();
 const project={id:7,vehicleId:4,maintenancePlanId:12};
 const state={projects:[project],vehicles:[{id:4,name:'Car'}],maintenancePlans:[{id:12,vehicleId:'4',title:'Service'},{id:13,vehicleId:5,projectId:7},{id:14,vehicleId:4,projectId:7,status:'Cancelled'}],logs:[{id:20,projectId:'7',serviceType:'Repair'},{id:21,serviceType:'Repair'}]};
 assert.deepEqual(methods.projectVehicleRecordLinks.call(state,project).map(x=>x.target),[{vehicleId:4},{vehicleId:'4',planId:12},{vehicleId:4,logId:20}]);
 assert.deepEqual(methods.maintenanceProjectRecordLink.call(state,state.maintenancePlans[0]).target,{projectId:7,vehicleId:4});
 assert.equal(methods.maintenanceProjectRecordLink.call(state,state.maintenancePlans[1]),null);
 assert.deepEqual(methods.projectVehicleRecordLinks.call(state,{}),[]);
});
