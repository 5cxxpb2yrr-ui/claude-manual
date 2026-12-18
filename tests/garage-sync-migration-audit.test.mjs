import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {auditSyncMigration,reviewDestinationOrigin} from "../garage-sync-migration-audit.mjs";
import {confirmBaseline} from "../garage-sync-baseline.mjs";
import {persistRevision,readRevision} from "../garage-sync-persistence.mjs";
import {validateSyncState} from "../garage-sync-validator.mjs";
import {planClientPull} from "../public/garage-sync-client.mjs";

const owner="c".repeat(64),device="12345678-1234-4234-8234-123456789abc";
const sourceOrigin="https://preview.fixture.test",destinationOrigin="https://release.fixture.test";
const headKey="sync-revisions/v1/"+owner+"/head.json",digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const date="2026-12-17T00:00:00.000Z";
function fixtureBucket(){
 const objects=new Map();let sequence=0,writes=0;
 const bucket={get:async key=>objects.get(key)||null,put:async(key,bytes,{onlyIf}={})=>{
  writes++;const previous=objects.get(key);
  if(onlyIf?.etagDoesNotMatch==="*"&&previous||onlyIf?.etagMatches&&previous?.etag!==onlyIf.etagMatches)return null;
  const value=Uint8Array.from(bytes),etag=String(++sequence);
  objects.set(key,{etag,size:value.byteLength,text:async()=>new TextDecoder().decode(value),arrayBuffer:async()=>value.buffer.slice(0)});
  return {etag};
 }};
 return {objects,bucket,writes:()=>writes};
}
async function fixture(){
 const source=fixtureBucket(),target=fixtureBucket();
 const pdf=Buffer.concat([Buffer.from("%PDF-1.4\n% disposable original\n"),Buffer.alloc(1024*1024+9,65),Buffer.from("\n%%EOF")]);
 const sha256=digest(pdf),fileKey="sync-attachments/v1/"+owner+"/"+sha256;
 const log={id:"service-fixture",vehicleId:"v",date:"2026-12-17"};
 const document={id:"document-"+sha256,textHash:digest("Fixture receipt"),text:"Fixture receipt",kind:"invoice",links:[{kind:"service",id:log.id,label:"Fixture service"}],source:{sha256,size:pdf.length,type:"application/pdf",name:"fixture.pdf",base64:pdf.toString("base64")}};
 const obsolete={id:"obsolete",name:"Spare"};
 const baseline={schemaVersion:9,maintenanceSetupVersion:2,vehicles:[{id:"v",name:"Scion"},obsolete],inventory:[],inventoryLedger:[],logs:[log],projects:[],maintenancePlans:[],archivedMaintenance:[],vendorOrders:[],toolInventory:[],sourceDocuments:[document]};
 const bytes=Buffer.from(JSON.stringify(baseline)),backupKey="v1/"+owner+"/"+digest(bytes);
 await source.bucket.put(backupKey,bytes);
 assert.equal((await confirmBaseline(source.bucket,owner,digest(bytes),device,{attachmentsEnabled:true})).status,"initialized");
 const edit={version:1,id:"edit",sequence:1,reason:"Fixture edit",reviewRequired:false,createdAt:date,operations:[{kind:"delete",collection:"vehicles",recordId:obsolete.id,before:obsolete}]};
 assert.equal((await persistRevision(source.bucket,owner,edit,{deviceId:device,baseRevision:0,validateState:validateSyncState})).status,"committed");
 const input={source:source.bucket,destination:target.bucket,owner,sourceOrigin,destinationOrigin,expectedRevision:1,deviceChecks:[{origin:sourceOrigin,revision:1,pending:0}]};
 const copy=async key=>target.bucket.put(key,new Uint8Array(await source.objects.get(key).arrayBuffer()));
 return {source,target,input,backupKey,fileKey,pdf,document,copy};
}
test("empty destination needs review; copied isolated destination retains PDF, link, tombstone and ordered receipt",async()=>{
 const f=await fixture(),before=f.source.writes();
 const plan=await auditSyncMigration(f.input);
 assert.deepEqual(plan,{status:"review-needed-before-copy",revision:1,receipts:1,tombstones:1,originalFiles:1,verifiedDestinationObjects:0,requiredDestinationObjects:2,destinationDeviceReviewRequired:true,sourceRetained:true});
 assert.equal(f.target.writes(),0);assert.equal(f.source.writes(),before);
 await f.copy(f.backupKey);await f.copy(f.fileKey);await f.copy(headKey);
 const result=await auditSyncMigration(f.input);
 assert.equal(result.status,"server-copy-verified");assert.equal(result.destinationDeviceReviewRequired,true);
 const dest=await readRevision(f.target.bucket,owner);
 assert.deepEqual(Buffer.from(dest.current.state.sourceDocuments[0].source.base64,"base64"),f.pdf);
 assert.deepEqual(dest.current.state.sourceDocuments[0].links,f.document.links);
 assert.deepEqual(dest.current.tombstones,[{collection:"vehicles",recordId:"obsolete",revision:1}]);
 assert.equal(dest.current.applied[0].id,"edit");assert.equal(f.source.writes(),before);
 const checkpoint={sourceSnapshotId:dest.source.snapshotId,current:dest.current};
 const page={status:"delta",sourceSnapshotId:dest.source.snapshotId,after:1,through:1,serverRevision:1,next:1,hasMore:false,entries:[]};
 const reopened=JSON.parse(JSON.stringify(checkpoint));
 const sync=planClientPull({checkpoint:reopened,localState:reopened.current.state,pending:[],page,deviceId:"fresh-device",validateState:validateSyncState});
 assert.equal(sync.status,"candidate");assert.deepEqual(sync.acknowledged,[]);
});
test("unexpected revision, pending device edits and different origin checks cannot authorize copy",async()=>{
 const f=await fixture();
 assert.equal((await auditSyncMigration({...f.input,expectedRevision:0})).code,"unexpected-source-revision");
 assert.equal((await auditSyncMigration({...f.input,deviceChecks:[{origin:sourceOrigin,revision:1,pending:1}]})).code,"device-journal-not-clear");
 assert.equal((await auditSyncMigration({...f.input,deviceChecks:[]})).code,"device-journal-not-clear");
 assert.equal((await auditSyncMigration({...f.input,destinationOrigin:sourceOrigin})).code,"invalid-migration-input");
 assert.equal(f.target.writes(),0);
});
test("older or populated destination head, incomplete copies and corrupt original bytes fail without writes",async()=>{
 const f=await fixture();
 await f.target.bucket.put(headKey,Buffer.from('{"other":"protected"}'));
 const obj=f.target.objects.get(headKey),writes=f.target.writes();
 assert.equal((await auditSyncMigration(f.input)).code,"destination-head-differs");
 assert.equal(f.target.objects.get(headKey),obj);assert.equal(f.target.writes(),writes);
 await f.copy(headKey);
 assert.equal((await auditSyncMigration(f.input)).code,"destination-head-incomplete");
 await f.copy(f.backupKey);
 await f.target.bucket.put(f.fileKey,Buffer.alloc(f.pdf.length,17));
 assert.equal((await auditSyncMigration(f.input)).code,"destination-object-differs");
 f.source.objects.delete(f.fileKey);
 assert.equal((await auditSyncMigration(f.input)).status,"blocked");
});
test("altered receipt index and source movement during verification stop the rehearsal",async()=>{
 const f=await fixture(),o=f.source.objects.get(headKey),parsed=JSON.parse(await o.text());
 parsed.history[0].batchId="not-the-actual-receipt";
 await f.source.bucket.put(headKey,Buffer.from(JSON.stringify(parsed)));
 assert.equal((await auditSyncMigration(f.input)).code,"source-history-unverified");
 f.source.objects.set(headKey,o);
 let reads=0;const mutated={get:async key=>key===headKey&&++reads>=5?null:f.source.bucket.get(key)};
 assert.equal((await auditSyncMigration({...f.input,source:mutated})).code,"source-moved-during-audit");
 assert.equal(f.target.writes(),0);
});


test("device-side review distinguishes verified empty, matching and populated origin stores without mutation",async()=>{
 const f=await fixture(),server=(await readRevision(f.source.bucket,owner));
 const input={origin:destinationOrigin,expectedOrigin:destinationOrigin,expectedRevision:1,server:{...server.current,sourceSnapshotId:server.source.snapshotId}};
 const examine=(state,overrides={})=>reviewDestinationOrigin({...input,device:{storageReadVerified:true,pending:[],state,...overrides}});
 assert.equal(examine(null).status,"fresh-device-review-required");
 assert.equal(examine(undefined).code,"destination-device-records-unverified");
 assert.equal(examine(null,{storageReadVerified:false}).code,"destination-storage-unverified");
 assert.equal(examine(server.current.state).status,"matching-device-review-required");
 const populated={...server.current.state,vehicles:[{id:"v",name:"Destination's independent records"}]};
 const before=JSON.stringify(populated);
 assert.equal(examine(populated).code,"destination-device-records-differ");
 assert.equal(examine(populated,{pending:[{id:"pending"}]}).code,"destination-device-has-pending-edits");
 assert.equal(JSON.stringify(populated),before);
});
