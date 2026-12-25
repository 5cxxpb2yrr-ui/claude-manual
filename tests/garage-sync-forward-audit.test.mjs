import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {auditSyncMigration} from "../garage-sync-migration-audit.mjs";
import {auditForwardMigration,verifyPrivatePortableExport,rehearseForwardRelease,fingerprintForwardSource,forwardStateFingerprint,forwardOrderSafeFingerprint} from "../garage-sync-forward-audit.mjs";
import {previewOrigin,productionOrigin} from "../garage-environment.mjs";
import {executeForwardStep} from "../garage-sync-forward-bounded.mjs";
import {executeForwardCopy,forwardOperatorAuthorizationDigest} from "../garage-sync-forward-operator.mjs";
import {confirmBaseline} from "../garage-sync-baseline.mjs";
import {persistRevision,readRevision} from "../garage-sync-persistence.mjs";
import {validateSyncState} from "../garage-sync-validator.mjs";
import {planClientPull} from "../public/garage-sync-client.mjs";

const owner="c".repeat(64),device="12345678-1234-4234-8234-123456789abc";
const sourceOrigin=previewOrigin,destinationOrigin=productionOrigin;
const headKey="sync-revisions/v1/"+owner+"/head.json",digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const date="2026-12-17T00:00:00.000Z";
function fixtureBucket(){
 const objects=new Map();let sequence=0,writes=0;
 const bucket={get:async key=>objects.get(key)||null,head:async key=>objects.get(key)||null,list:async({prefix})=>({objects:[...objects.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key,size:objects.get(key).size,etag:objects.get(key).etag})),truncated:false}),put:async(key,bytes,{onlyIf,sha256}={})=>{
  writes++;const previous=objects.get(key);
  if(onlyIf?.etagDoesNotMatch==="*"&&previous||onlyIf?.etagMatches&&previous?.etag!==onlyIf.etagMatches)return null;
  const value=Uint8Array.from(bytes),etag=String(++sequence);
  if(sha256&&digest(value)!==sha256)throw Error("native SHA mismatch");
  const checksum=sha256?Uint8Array.from(Buffer.from(sha256,"hex")).buffer:undefined;
  objects.set(key,{etag,size:value.byteLength,checksums:checksum?{sha256:checksum}:{},text:async()=>new TextDecoder().decode(value),arrayBuffer:async()=>value.buffer.slice(0)});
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
async function forwardFixture(){
 const f=await fixture();
 await f.copy(f.backupKey);await f.copy(f.fileKey);await f.copy(headKey);
 // The previous destination has a fully committed revision 1.
 const old=await readRevision(f.source.bucket,owner),log=old.current.state.logs[0];
 const batch={version:1,id:"next-edit",sequence:2,reason:"Fixture service note",reviewRequired:false,createdAt:date,operations:[{kind:"update",collection:"logs",recordId:log.id,before:log,after:{...log,notes:"New preview-only service record"}}]};
 assert.equal((await persistRevision(f.source.bucket,owner,batch,{deviceId:device,baseRevision:1,validateState:validateSyncState})).status,"committed");
 const state=(await readRevision(f.source.bucket,owner)).current.state,backup=Buffer.from(JSON.stringify({...state,savedAt:"2026-12-25T00:00:00Z"})),freshBackupId=digest(backup);
 await f.source.bucket.put("v1/"+owner+"/"+freshBackupId,backup);
 await f.source.bucket.put("devices/v1/"+owner+"/"+device,Buffer.from("{}"));
 const input={source:f.source.bucket,destination:f.target.bucket,owner,expectedRevision:2,expectedDestinationRevision:1,freshBackupId,deviceChecks:[{id:device,origin:previewOrigin,revision:2,pending:0,conflicts:0,paused:true}]};
 return {...f,input,freshBackupId};
}
test("forward read-only audit proves full replay, ancestor, retained old head, and immutable copy plan",async()=>{
 const f=await forwardFixture(),before=[f.source.writes(),f.target.writes()];
 const r=await auditForwardMigration(f.input);
 assert.equal(r.status,"forward-ancestry-verified-no-copy",JSON.stringify(r));
 assert.equal(r.sourceRevision,2);assert.equal(r.destinationRevision,1);
 assert.equal(r.sourceBackups,2);assert.equal(r.sourceAttachments,1);
 assert.equal(r.sourceDevices,1);assert.equal(r.productionActivationAuthorized,false);
 assert.equal(r.destinationHead.etag,f.target.objects.get(headKey).etag);
 assert.equal(r.sourceHead.etag,f.source.objects.get(headKey).etag);
 assert.equal(r.immutable.find(x=>x.key.endsWith(f.freshBackupId)).copy,"create-only");
 assert.equal(r.immutable.find(x=>x.key===f.fileKey).copy,"retain");
 assert.match(r.retainOldHeadAt,/migration-recovery\/v1\//);
 assert.deepEqual([f.source.writes(),f.target.writes()],before);
 // The established release audit still rejects the old destination.
 assert.equal((await auditSyncMigration({...f.input,sourceOrigin:previewOrigin,destinationOrigin:productionOrigin})).code,"destination-head-differs");
});
test("forward audit refuses unpaused/missing device, wrong fresh snapshot, and drift",async()=>{
 const f=await forwardFixture();
 for(const change of [{deviceChecks:[]},{deviceChecks:[{...f.input.deviceChecks[0],paused:false}]},{deviceChecks:[{...f.input.deviceChecks[0],pending:1}]},{deviceChecks:[{...f.input.deviceChecks[0],conflicts:1}]}])
  assert.equal((await auditForwardMigration({...f.input,...change})).code,"device-barrier");
 assert.equal((await auditForwardMigration({...f.input,freshBackupId:f.backupKey.split("/").at(-1)})).code,"fresh-backup-differs");
 await f.source.bucket.put("devices/v1/"+owner+"/old-device",Buffer.from("{}"));
 assert.equal((await auditForwardMigration(f.input)).code,"device-barrier");
 f.source.objects.delete("devices/v1/"+owner+"/old-device");
 const old=f.target.objects.get(headKey),bad=JSON.parse(await old.text());bad.current.state.logs[0].notes="Divergent production-only edit";
 await f.target.bucket.put(headKey,Buffer.from(JSON.stringify(bad)));
 assert.equal((await auditForwardMigration(f.input)).code,"destination-not-ancestor");
});
test("forward audit refuses corrupted destination object, changed head or source listing",async()=>{
 const f=await forwardFixture(),original=f.target.objects.get(f.fileKey);
 await f.target.bucket.put(f.fileKey,Buffer.alloc(f.pdf.length,17));
 assert.equal((await auditForwardMigration(f.input)).status,"blocked");
 f.target.objects.set(f.fileKey,original);
 const target=f.target.bucket,head=target.get;let count=0;
 const moving={...target,get:async key=>{const object=await head(key);if(key===headKey&&++count>=3)return {...object,etag:"moved"};return object;}};
 assert.equal((await auditForwardMigration({...f.input,destination:moving})).code,"source-or-destination-moved");
});
test("a verified private manual export can satisfy the backup barrier without any cloud upload",async()=>{
 const f=await forwardFixture(),key="v1/"+owner+"/"+f.freshBackupId,object=f.source.objects.get(key);
 const freshBackupBytes=new Uint8Array(await object.arrayBuffer());f.source.objects.delete(key);
 const r=await auditForwardMigration({...f.input,freshBackupBytes});
 assert.equal(r.status,"forward-ancestry-verified-no-copy",JSON.stringify(r));assert.equal(r.freshBackupKind,"private-manual-export");
 assert.equal(r.sourceBackups,1);assert.ok(r.immutable.every(x=>x.key!==key));
 assert.equal((await auditForwardMigration({...f.input,freshBackupBytes:Buffer.from("{broken}")})).code,"fresh-backup-differs");
});
test("private export verifier accepts >16 MiB composed from small verified original files without uploading",async()=>{
 const f=await fixture(),state=(await readRevision(f.source.bucket,owner)).current.state;
 const originals=[65,66].map(value=>{const bytes=Buffer.alloc(7*1024*1024,value),sha256=digest(bytes);return {id:"document-"+sha256,textHash:digest("Large fixture "+value),text:"Large fixture "+value,kind:"invoice",links:[{kind:"service",id:state.logs[0].id,label:"Fixture service"}],source:{sha256,size:bytes.length,type:"application/pdf",name:"large-fixture-"+value+".pdf",base64:bytes.toString("base64")}};});
 const bytes=Buffer.from(JSON.stringify({...state,sourceDocuments:originals}));
 assert.ok(bytes.length>16*1024*1024);
 const result=await verifyPrivatePortableExport(bytes,digest(bytes));
 assert.equal(result.bytes,bytes.length);assert.equal(result.sha256,digest(bytes));assert.equal(result.report.portable,true);
 const corrupt=JSON.parse(bytes);corrupt.sourceDocuments[0].source.base64="QkJC"+corrupt.sourceDocuments[0].source.base64.slice(4);
 await assert.rejects(verifyPrivatePortableExport(Buffer.from(JSON.stringify(corrupt))),/document checksum differs/);
});
test("explicit obsolete registration is retained without fabricated pending evidence; post-copy exact source match required",async()=>{
 const f=await forwardFixture(),oldId="obsolete-phone",key="devices/v1/"+owner+"/"+oldId;
 await f.source.bucket.put(key,Buffer.from("{}"));
 const disposition={id:oldId,origin:previewOrigin,ownerConfirmedInactive:true,pending:"unknown",registrationRetained:true,willNotResumeSync:true,manualReviewIfRecovered:true};
 assert.equal((await auditForwardMigration(f.input)).code,"device-barrier");
 assert.equal((await auditForwardMigration({...f.input,inactiveDevices:[{...disposition,pending:0}]})).code,"device-barrier");
 assert.equal((await auditForwardMigration({...f.input,inactiveDevices:[{...disposition,willNotResumeSync:false}]})).code,"device-barrier");
 const before=f.source.writes(),input={...f.input,inactiveDevices:[disposition]};
 const audit=await auditForwardMigration(input);assert.equal(audit.status,"forward-ancestry-verified-no-copy",JSON.stringify(audit));assert.equal(audit.inactiveDevices,1);
 const fingerprint=await fingerprintForwardSource(input);assert.equal(fingerprint.status,"source-fingerprint-verified");assert.equal(fingerprint.fingerprint,audit.sourceStateFingerprint);
 const manual=await verifyPrivatePortableExport(new Uint8Array(await f.source.objects.get("v1/"+owner+"/"+f.freshBackupId).arrayBuffer()),f.freshBackupId);
 assert.equal(await forwardStateFingerprint(manual.state),fingerprint.fingerprint);
 assert.equal((await rehearseForwardRelease({...input,expectedSourceHead:audit.sourceHead})).code,"destination-head-differs");
 await f.copy("v1/"+owner+"/"+f.freshBackupId);await f.copy(headKey);
 const approved=await rehearseForwardRelease({...input,expectedSourceHead:audit.sourceHead});
 assert.equal(approved.status,"server-copy-verified");assert.equal(approved.inactiveRegistrationsRetained,true);assert.equal(approved.inactiveDevices,1);
 assert.equal(f.source.writes(),before);assert.ok(f.source.objects.has(key));
});
test("owner-attested offline verifier receipt matches exact source revision without transmitting private bytes",async()=>{
 const f=await forwardFixture(),source=await fingerprintForwardSource(f.input),key="v1/"+owner+"/"+f.freshBackupId,object=f.source.objects.get(key);
 const receipt={status:"private-export-matches-source",ownerAttested:true,revision:2,sha256:f.freshBackupId,bytes:object.size,fingerprint:source.fingerprint};
 f.source.objects.delete(key);
 const result=await auditForwardMigration({...f.input,freshBackupReceipt:receipt});
 assert.equal(result.status,"forward-ancestry-verified-no-copy");assert.equal(result.freshBackupKind,"owner-attested-private-export");
 for(const change of [{ownerAttested:false},{revision:1},{fingerprint:"f".repeat(64)},{status:"private-export-verified"}])assert.equal((await auditForwardMigration({...f.input,freshBackupReceipt:{...receipt,...change}})).code,"fresh-backup-differs");
});
async function approvedOperatorFixture(){
 const f=await forwardFixture(),fingerprint=await fingerprintForwardSource(f.input),file=f.source.objects.get("v1/"+owner+"/"+f.freshBackupId);
 const freshBackupReceipt={status:"private-export-matches-source",ownerAttested:true,revision:2,sha256:f.freshBackupId,bytes:file.size,fingerprint:fingerprint.fingerprint};
 const input={...f.input,freshBackupReceipt},plan=await auditForwardMigration(input);
 assert.equal(plan.status,"forward-ancestry-verified-no-copy");
 const args={...input,plan,owner};
 const approval={confirmation:"PUBLISH VERIFIED FORWARD HEAD",sourceRevision:2,destinationRevision:1,authorizationSha256:await forwardOperatorAuthorizationDigest(args)};
 return {...f,args:{...args,approval},plan};
}
test("guarded forward copy preserves predecessor, copies create-only, publishes last via exact CAS, then independently verifies",async()=>{
 const f=await approvedOperatorFixture(),old=await f.target.objects.get(headKey).arrayBuffer(),writes=[],sourceWrites=f.source.writes();
 const destination={...f.target.bucket,put:async(key,bytes,options)=>{writes.push({key,onlyIf:options.onlyIf});return f.target.bucket.put(key,bytes,options);}};
 const result=await executeForwardCopy({...f.args,destination});
 assert.equal(result.status,"forward-copy-verified",JSON.stringify(result));assert.equal(result.productionActivationAuthorized,false);
 assert.equal(result.postCopyAudit.status,"server-copy-verified");assert.equal(result.postCopyAudit.revision,2);
 assert.equal(writes[0].key,f.plan.retainOldHeadAt);assert.equal(writes[0].onlyIf.etagDoesNotMatch,"*");
 assert.equal(writes.at(-1).key,headKey);assert.equal(writes.at(-1).onlyIf.etagMatches,f.plan.destinationHead.etag);
 assert.ok(writes.slice(0,-1).every(x=>x.onlyIf.etagDoesNotMatch==="*"));
 assert.deepEqual(Buffer.from(await f.target.objects.get(f.plan.retainOldHeadAt).arrayBuffer()),Buffer.from(old));
 assert.equal(f.source.writes(),sourceWrites);assert.ok([...f.target.objects.keys()].every(k=>!k.startsWith("devices/")&&!k.startsWith("drive-")));
});
test("operator refuses altered approval/plan and source movement before any writes",async()=>{
 const f=await approvedOperatorFixture(),before=f.target.writes();
 assert.equal((await executeForwardCopy({...f.args,approval:{...f.args.approval,authorizationSha256:"f".repeat(64)}})).code,"approved-plan-differs");
 assert.equal((await executeForwardCopy({...f.args,plan:{...f.plan,sourceStateFingerprint:"f".repeat(64)}})).code,"approved-plan-differs");
 assert.equal(f.target.writes(),before);
 const key="v1/"+owner+"/"+f.freshBackupId,obj=f.source.objects.get(key);
 f.source.objects.delete(key);
 assert.equal((await executeForwardCopy(f.args)).code,"approved-plan-differs");
 f.source.objects.set(key,obj);assert.equal(f.target.writes(),before);
});
test("operator never overwrites a concurrent predecessor, but safely resumes immutable-only interruption",async()=>{
 const f=await approvedOperatorFixture(),old=await f.target.objects.get(headKey).arrayBuffer();
 let attempted=false;const raced={...f.target.bucket,put:async(key,bytes,options)=>{
  if(key===headKey){attempted=true;await f.target.bucket.put(key,Buffer.from(JSON.stringify({different:"concurrent predecessor"})));}
  return f.target.bucket.put(key,bytes,options);
 }};
 const result=await executeForwardCopy({...f.args,destination:raced});
 assert.equal(result.code,"destination-head-cas-failed");assert.equal(result.headPublished,false);assert.equal(attempted,true);
 assert.deepEqual(JSON.parse(await f.target.objects.get(headKey).text()),{different:"concurrent predecessor"});
 assert.deepEqual(Buffer.from(await f.target.objects.get(f.plan.retainOldHeadAt).arrayBuffer()),Buffer.from(old));
 const g=await approvedOperatorFixture(),missing=g.plan.immutable.find(row=>row.copy==="create-only");
 assert.ok(missing);await g.copy(missing.key);
 const resumed=await executeForwardCopy(g.args);assert.equal(resumed.status,"forward-copy-verified",JSON.stringify(resumed));
});
test("lost CAS response is reported as published-review-required, never blindly retried",async()=>{
 const f=await approvedOperatorFixture();let headWrites=0;
 const destination={...f.target.bucket,put:async(key,bytes,options)=>{const r=await f.target.bucket.put(key,bytes,options);if(key===headKey){headWrites++;throw Error("synthetic lost acknowledgement");}return r;}};
 const result=await executeForwardCopy({...f.args,destination});
 assert.equal(result.status,"head-published-review-required");assert.equal(result.code,"cas-response-lost-head-present");assert.equal(headWrites,1);
 assert.ok(f.target.objects.has(f.plan.retainOldHeadAt));
});

test("old attested v3 order-safe fingerprint can match a newer exact source without relabeling receipt",async()=>{
 const f=await forwardFixture(),state=(await readRevision(f.source.bucket,owner)).current.state,stale="retained-phone";
 await f.source.bucket.put("devices/v1/"+owner+"/"+stale,Buffer.from("{}"));
 const retainedDevices=[{id:stale,origin:previewOrigin,lastVerifiedRevision:"owner-attested-unknown",lastVerifiedPending:0,lastVerifiedConflicts:0,paused:true,ownerConfirmedNoEditsSincePause:true,registrationRetained:true,destinationReviewRequired:true}];
 const freshBackupReceipt={status:"private-export-state-differs",ownerAttested:true,revision:1,sha256:f.freshBackupId,bytes:123,stateFingerprint:"e".repeat(64),normalization:"top-level-record-order-v1",normalizedFingerprint:await forwardOrderSafeFingerprint(state)};
 const input={...f.input,retainedDevices,freshBackupReceipt};
 const result=await auditForwardMigration(input);assert.equal(result.status,"forward-ancestry-verified-no-copy",JSON.stringify(result));assert.equal(result.retainedPausedDevices,1);assert.equal(result.freshBackupKind,"owner-attested-order-safe-private-export");
 assert.equal((await auditForwardMigration({...input,retainedDevices:[{...retainedDevices[0],ownerConfirmedNoEditsSincePause:false}]})).code,"device-barrier");
 assert.equal((await auditForwardMigration({...input,freshBackupReceipt:{...freshBackupReceipt,normalizedFingerprint:"f".repeat(64)}})).code,"fresh-backup-differs");
 const ordered={...state,projects:[{id:"b",tasks:[1,2]},{id:"a"}],inventoryLedger:[{id:"one"},{id:"two"}]};
 const baseline=await forwardOrderSafeFingerprint(ordered);
 assert.equal(await forwardOrderSafeFingerprint({...ordered,projects:[...ordered.projects].reverse()}),baseline);
 assert.notEqual(await forwardOrderSafeFingerprint({...ordered,inventoryLedger:[...ordered.inventoryLedger].reverse()}),baseline);
 assert.notEqual(await forwardOrderSafeFingerprint({...ordered,projects:[{id:"b",tasks:[2,1]},{id:"a"}]}),baseline);
 await assert.rejects(async()=>forwardOrderSafeFingerprint({...ordered,projects:[{id:"a"},{id:"a"}]}),/Invalid record identity/);
});
test("bounded steps retain rollback, reject missing copy, publish last and independently replay exact destination",async()=>{
 const f=await approvedOperatorFixture(),old=await f.target.objects.get(headKey).arrayBuffer(),sourceWrites=f.source.writes();
 const run=(step,index,extra={})=>executeForwardStep({...f.args,step,index,...extra});
 assert.equal((await run("publish")).code,"rollback-not-retained");
 assert.equal((await run("retain")).status,"rollback-retained");
 assert.equal((await run("publish")).code,"copy-incomplete");
 for(let i=0;i<f.plan.immutable.length;i++)assert.equal((await run("copy",i)).status,"immutable-verified");
 const before=f.target.writes();assert.equal((await run("publish")).status,"head-published-review-required");
 assert.equal(f.target.writes(),before+1);
 assert.deepEqual(Buffer.from(await f.target.objects.get(f.plan.retainOldHeadAt).arrayBuffer()),Buffer.from(old));
 assert.equal(f.source.writes(),sourceWrites);
 assert.equal((await rehearseForwardRelease({...f.input,expectedSourceHead:f.plan.sourceHead})).status,"server-copy-verified");
 assert.equal((await run("publish")).status,"blocked");assert.equal(f.target.writes(),before+1);
});
test("bounded operator rejects tampered plan, changed immutable predecessor, and a racing CAS",async()=>{
 const f=await approvedOperatorFixture(),run=(step,index,extra={})=>executeForwardStep({...f.args,step,index,...extra});
 assert.equal((await run("retain",undefined,{plan:{...f.plan,sourceStateFingerprint:"f".repeat(64)}})).code,"approved-plan-differs");
 assert.equal((await run("retain")).status,"rollback-retained");
 for(let i=0;i<f.plan.immutable.length;i++)assert.equal((await run("copy",i)).status,"immutable-verified");
 const target={...f.target.bucket,put:async(key,body,options)=>{if(key===headKey)await f.target.bucket.put(key,Buffer.from("race"));return f.target.bucket.put(key,body,options);}};
 assert.equal((await run("publish",undefined,{destination:target})).code,"head-cas-refused");
 assert.equal(await f.target.objects.get(headKey).text(),"race");
});
