import test from "node:test";
import assert from "node:assert/strict";
import {serveGarageBackup} from "../garage-backup-gateway.mjs";
const base="https://motornote-preview.phillipstg.workers.dev/api/garage-backup/";
const owner="a".repeat(64),other="b".repeat(64);
const hash=async data=>Buffer.from(await crypto.subtle.digest("SHA-256",data)).toString("hex");
const fixture=()=>({schemaVersion:9,vehicles:[{id:"v"}],logs:[],projects:[],inventory:[],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[],maintenanceSetupVersion:2});
function setup(){
 const map=new Map();let writes=0;
 const bucket={async put(key,data,options){if(!key.startsWith("device-activity/"))assert.equal(options.onlyIf.etagDoesNotMatch,"*");assert.equal(options.sha256,await hash(data));if(options.onlyIf&&map.has(key))return null;writes++;map.set(key,{key,data:data.slice(),uploaded:new Date("2026-12-10T12:00:00Z"),customMetadata:options.customMetadata});return {};},async get(key){const v=map.get(key);return v?{...v,size:v.data.byteLength,arrayBuffer:async()=>v.data.slice().buffer}:null;},async list({prefix}){return {objects:[...map.values()].filter(x=>x.key.startsWith(prefix)).map(x=>({...x,size:x.data.byteLength})),truncated:false};}};
 const env={GARAGE_BACKUPS:bucket};
 const call=(request,id=owner)=>serveGarageBackup(request,env,{identify:async()=>id});
 return {call,map,writes:()=>writes};
}
async function upload(state=fixture(),opts={}){
 const data=new TextEncoder().encode(JSON.stringify(state));
 return new Request(base+"snapshots",{method:"POST",headers:{origin:new URL(base).origin,"content-type":"application/json","x-backup-sha256":await hash(data),...opts},body:data});
}
test("verified R2 backup round trips exact bytes, retries without overwrite and isolates owners",async()=>{
 const {call,writes}=setup();
 const req=await upload(),bytes=await req.clone().arrayBuffer(),id=await hash(bytes);
 const saved=await call(req);assert.equal(saved.status,201);assert.equal((await saved.json()).id,id);
 assert.equal((await call(await upload())).status,200);assert.equal(writes(),1);
 const list=await (await call(new Request(base+"snapshots"))).json();assert.equal(list.items[0].id,id);
 const recovered=await call(new Request(base+"snapshots/"+id));assert.equal(recovered.status,200);assert.equal(await hash(await recovered.arrayBuffer()),id);
 assert.deepEqual((await (await call(new Request(base+"snapshots"),other)).json()).items,[]);
 assert.equal((await call(new Request(base+"snapshots/"+id),other)).status,404);
});
test("unauthenticated, cross-origin, malformed, oversized and wrong-checksum requests cannot write",async()=>{
 const {call,writes}=setup();
 assert.equal((await call(await upload(),null)).status,403);
 assert.equal((await call(await upload(fixture(),{origin:"https://other.example"}))).status,403);
 assert.equal((await call(await upload({},{}))).status,400);
 assert.equal((await call(await upload(fixture(),{"x-backup-sha256":other}))).status,400);
 assert.equal((await call(await upload(fixture(),{"content-length":String(17*1024*1024)}))).status,413);
 assert.equal((await call(new Request("https://claude-manual.phillipstg.workers.dev/api/garage-backup/status"))).status,503);
 assert.equal(writes(),0);
});
test("storage corruption is rejected during retrieval",async()=>{
 const {call,map}=setup(),saved=await call(await upload()),{id}=await saved.json();
 const record=[...map.values()][0];record.data[0]^=1;
 assert.equal((await call(new Request(base+"snapshots/"+id))).status,502);
});

test("device origin labels remain optional, owner isolated and immutable on retry",async()=>{
 const {call,writes}=setup(),id="12345678-1234-4234-8234-123456789abc";
 const headers={"x-backup-device-id":id,"x-backup-device-name":encodeURIComponent("Travis’s tablet")};
 const first=await call(await upload(fixture(),headers));assert.equal(first.status,201);assert.equal((await first.json()).deviceName,"Travis’s tablet");
 const retry=await call(await upload(fixture(),{...headers,"x-backup-device-name":"Renamed"}));assert.equal(retry.status,200);assert.equal((await retry.json()).deviceName,"Travis’s tablet");assert.equal(writes(),1);
 const rows=await (await call(new Request(base+"snapshots"))).json();assert.equal(rows.items[0].deviceId,id);assert.equal(rows.items[0].deviceName,"Travis’s tablet");
 for(const h of [{"x-backup-device-id":"bad","x-backup-device-name":"Tablet"},{"x-backup-device-id":id},{"x-backup-device-id":id,"x-backup-device-name":"%ZZ"},{"x-backup-device-id":id,"x-backup-device-name":"%0A"}])assert.equal((await call(await upload(fixture(),h))).status,400);
 assert.equal(writes(),1);
 const legacy=await call(await upload({...fixture(),savedAt:"legacy"}));assert.equal(legacy.status,201);assert.equal((await legacy.json()).deviceId,undefined);
});

test("device registration is owner scoped, idempotent and separate from recovery snapshots",async()=>{
 const {call,writes}=setup(),id="12345678-1234-4234-8234-123456789abc";
 const register=(name="Workshop phone",origin=new URL(base).origin,deviceId=id)=>new Request(base+"devices",{method:"POST",headers:{origin,"x-backup-device-id":deviceId,"x-backup-device-name":encodeURIComponent(name)}});
 assert.equal((await call(register(),null)).status,403);
 assert.equal((await call(register("Phone","https://other.example"))).status,403);
 assert.equal((await call(register("Phone",new URL(base).origin,"bad"))).status,400);
 assert.equal((await call(register(""))).status,400);
 const first=await call(register());assert.equal(first.status,201);assert.equal((await first.json()).name,"Workshop phone");
 const retry=await call(register("Renamed"));assert.equal(retry.status,200);assert.equal((await retry.json()).name,"Workshop phone");
 assert.equal(writes(),1);
 const devices=await (await call(new Request(base+"devices"))).json();
 assert.deepEqual(devices.items,[{id,name:"Workshop phone",registeredAt:"2026-12-10T12:00:00.000Z"}]);
 assert.deepEqual((await (await call(new Request(base+"devices"),other)).json()).items,[]);
 assert.deepEqual((await (await call(new Request(base+"snapshots"))).json()).items,[]);
 assert.equal((await call(await upload())).status,201);
 assert.equal((await (await call(new Request(base+"devices"))).json()).items.length,1);
 assert.equal((await (await call(new Request(base+"snapshots"))).json()).items.length,1);
});

test("device contact is explicit, owner scoped and never a backup or sync",async()=>{
 const {call}=setup(),id="12345678-1234-4234-8234-123456789abc",origin=new URL(base).origin;
 const req=(path,site=origin)=>new Request(base+path,{method:"POST",headers:{origin:site,"x-backup-device-id":id,"x-backup-device-name":"Phone"}});
 assert.equal((await call(req("devices/contact"))).status,404);
 assert.equal((await call(req("devices"))).status,201);
 assert.equal((await call(req("devices/contact"),other)).status,404);
 assert.equal((await call(req("devices/contact","https://other.example"))).status,403);
 assert.equal((await call(req("devices/contact"),null)).status,403);
 const contact=await call(req("devices/contact"));assert.equal(contact.status,200);
 const {lastContactAt}=await contact.json();assert.ok(lastContactAt);
 const rows=await (await call(new Request(base+"devices"))).json();assert.equal(rows.items[0].lastContactAt,lastContactAt);
 assert.equal(rows.items[0].lastSyncAt,undefined);
 assert.deepEqual((await (await call(new Request(base+"snapshots"))).json()).items,[]);
});
