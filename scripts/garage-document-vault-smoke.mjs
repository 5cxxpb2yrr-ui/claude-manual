import assert from "node:assert/strict";
export async function verifyDocumentVault(page){
 const r=await page.evaluate(async()=>{
  const {createLocalDocumentVault}=await import("/garage-document-vault.mjs");
  const {describeAttachmentBytes}=await import("/garage-sync-attachments.mjs");
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("aborted"));});
  const name="motornote-original-vault-"+crypto.randomUUID(),req=indexedDB.open(name,1);
  req.onupgradeneeded=()=>{req.result.createObjectStore("attachments",{keyPath:"id"});req.result.createObjectStore("state",{keyPath:"key"});req.result.createObjectStore("meta",{keyPath:"key"});};
  let db=await request(req);
  try{
   const bytes=new Uint8Array(2*1024*1024).fill(65),d=await describeAttachmentBytes(new Blob([bytes]));
   const base64="QUFB".repeat(Math.floor(bytes.length/3))+(bytes.length%3===2?"QUE=":bytes.length%3===1?"QQ==":"");
   const source={sha256:d.sha256,size:d.size,type:"application/pdf",name:"original.pdf",base64};
   const state={savedAt:"2026-12-11T00:00:00Z",sourceDocuments:[{id:"one",source,text:"Receipt"},{id:"two",source:{...source,name:"duplicate.pdf"},text:"Same bytes"}]};
   const tx=db.transaction(["state","meta"],"readwrite"),end=done(tx);tx.objectStore("state").put({key:"current",value:state});tx.objectStore("meta").put({key:"sync-checkpoint-v1",value:{sourceSnapshotId:"original",current:{revision:42}}});await end;
   const vault=createLocalDocumentVault(db),first=await vault.prepare(state);await vault.prepare(state);
   const read=db.transaction(["attachments","state","meta"],"readonly"),readEnd=done(read);
   const [rows,saved,checkpoint]=await Promise.all([request(read.objectStore("attachments").getAll()),request(read.objectStore("state").get("current")),request(read.objectStore("meta").get("sync-checkpoint-v1"))]);await readEnd;
   db.close();db=await request(indexedDB.open(name,1));
   const hydrated=await createLocalDocumentVault(db).hydrate(first.compact);
   const corrupt=db.transaction("attachments","readwrite"),corruptEnd=done(corrupt);corrupt.objectStore("attachments").put({...rows[0],bytes:new Uint8Array(d.size).buffer});await corruptEnd;
   let blocked=false;try{await createLocalDocumentVault(db).hydrate(first.compact);}catch(e){blocked=e.message.includes("checksum");}
   let overwriteBlocked=false;try{await createLocalDocumentVault(db).prepare(state);}catch(e){overwriteBlocked=e.message.includes("checksum");}
   return {report:first.report,compactSize:JSON.stringify(first.compact).length,identical:hydrated.sourceDocuments.every((x,i)=>x.source.base64===state.sourceDocuments[i].source.base64&&x.source.name===state.sourceDocuments[i].source.name),rows:rows.length,saved:saved.value.sourceDocuments[0].source.base64===base64,revision:checkpoint.value.current.revision,blocked,overwriteBlocked};
  }finally{db.close();await request(indexedDB.deleteDatabase(name));}
 });
 assert.equal(r.report.originals,1);assert.equal(r.report.verifiedBytes,2*1024*1024);assert.equal(r.rows,1);assert.ok(r.compactSize<4096);assert.ok(r.identical&&r.saved&&r.blocked&&r.overwriteBlocked);assert.equal(r.revision,42);
}

export async function verifyCoveredDocumentHistory(page){
 const r=await page.evaluate(async()=>{
  const {maintainCoveredDocuments}=await import("/garage-document-history.mjs"),{readReviewSnapshot}=await import("/garage-sync-review.mjs");
  const {describeAttachmentBytes}=await import("/garage-sync-attachments.mjs");
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("aborted"));});
  const name="motornote-covered-history-"+crypto.randomUUID(),req=indexedDB.open(name,1);
  req.onupgradeneeded=()=>{req.result.createObjectStore("attachments",{keyPath:"id"});req.result.createObjectStore("state",{keyPath:"key"});req.result.createObjectStore("meta",{keyPath:"key"});};
  const db=await request(req);
  try{
   const bytes=new Uint8Array(3*1024*1024).fill(65),d=await describeAttachmentBytes(new Blob([bytes])),base64="QUFB".repeat(bytes.length/3);
   const doc={id:"document-"+d.sha256,text:"Synthetic receipt",source:{sha256:d.sha256,size:d.size,name:"receipt.pdf",type:"application/pdf",base64}};
   const op={collection:"sourceDocuments",kind:"create",recordId:doc.id,after:doc};
   const batch=(id,sequence)=>({version:1,id,sequence,reason:"Import",createdAt:"2026-12-11T00:00:00Z",reviewRequired:false,operations:[op]});
   const original=batch("covered",1),active=batch("active",2),checkpoint={sourceSnapshotId:"a".repeat(64),current:{revision:7,state:{sourceDocuments:[doc]}}},state={savedAt:"2026-12-11T00:00:00Z",sourceDocuments:[doc]};
   const t=db.transaction(["state","meta"],"readwrite"),end=done(t),m=t.objectStore("meta");t.objectStore("state").put({key:"current",value:state});
   m.put({key:"sync-checkpoint-v1",value:checkpoint});m.put({key:"sync-baseline-coverage-v1",value:{version:1,sourceSnapshotId:checkpoint.sourceSnapshotId,throughSequence:1,coveredIds:[original.id]}});m.put({key:"sync-journal-sequence-v1",value:2});m.put({key:"sync-journal-v1:covered",value:original});m.put({key:"sync-journal-v1:active",value:active});await end;
   const get=async key=>{const t=db.transaction("meta","readonly"),end=done(t),row=await request(t.objectStore("meta").get(key));await end;return row.value;};
   const before=await readReviewSnapshot(db),compact=await maintainCoveredDocuments(db),after=await readReviewSnapshot(db),stored=await get("sync-journal-v1:covered"),repeat=await maintainCoveredDocuments(db);
   const undo=await maintainCoveredDocuments(db,{restore:true}),restored=await get("sync-journal-v1:covered");
   const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
   return {compact,repeat,undo,compactRef:stored.operations[0].after.source.syncFileRef,compactInline:stored.operations[0].after.source.base64===undefined,compactSize:JSON.stringify(stored).length,restoredBytes:restored.operations[0].after.source.base64===base64,restoredId:restored.id,restoredSequence:restored.sequence,unchanged:equal(before,after),pending:after.pending.map(x=>x.id),sequence:await get("sync-journal-sequence-v1")};
  }finally{db.close();await request(indexedDB.deleteDatabase(name));}
 });
 assert.equal(r.compact.changed,1);assert.equal(r.compact.complete,true);assert.ok(r.compact.logicalBytes>3*1024*1024);assert.equal(r.compactRef,1);assert.ok(r.compactInline&&r.compactSize<4096);assert.equal(r.repeat.changed,0);assert.equal(r.undo.changed,1);assert.ok(r.restoredBytes&&r.unchanged);assert.equal(r.restoredId,"covered");assert.equal(r.restoredSequence,1);assert.deepEqual(r.pending,["active"]);assert.equal(r.sequence,2);
}

export async function verifyLiveDocumentMigration(page){
 const result=await page.evaluate(async()=>{
  const {createLiveDocumentAdapter,replaceLiveDocumentRow}=await import("/garage-live-document-adapter.mjs");
  const {describeAttachmentBytes}=await import("/garage-sync-attachments.mjs");
  const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const end=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("aborted"));});
  const name="live-doc-"+crypto.randomUUID(),open=indexedDB.open(name,1);
  open.onupgradeneeded=()=>{for(const [n,k] of [["state","key"],["meta","key"],["attachments","id"]])open.result.createObjectStore(n,{keyPath:k});};
  let db=await req(open);
  try{
   const bytes=new Uint8Array(3072).fill(65),d=await describeAttachmentBytes(new Blob([bytes]));
   const full={savedAt:"2026-12-11T00:00:00Z",inventory:[{id:"part"}],sourceDocuments:[{id:"one",source:{...d,type:"application/pdf",name:"one.pdf",base64:"QUFB".repeat(1024)}}]};
   const tx=db.transaction(["state","meta"],"readwrite"),finished=end(tx);
   tx.objectStore("state").put({key:"current",value:full});
   tx.objectStore("meta").put({key:"sync-journal-sequence-v1",value:12});await finished;
   let a=createLiveDocumentAdapter(db);
   const plan=await a.prepare(full.savedAt),before=await a.readRaw();
   const compact=await a.migrate(full.savedAt),raw=await a.readRaw(),repeat=await a.migrate(full.savedAt);
   db.close();db=await req(indexedDB.open(name,1));a=createLiveDocumentAdapter(db);
   const hydrated=await a.read();
   let stale=false;try{await replaceLiveDocumentRow(db,full,full);}catch(e){stale=/changed/.test(e.message);}
   const restored=await a.migrate(full.savedAt,{restore:true}),after=await a.readRaw();
   const m=db.transaction("meta","readonly"),mEnd=end(m),counter=await req(m.objectStore("meta").get("sync-journal-sequence-v1"));await mEnd;
   const eq=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
   const {readReviewSnapshot}=await import("/garage-sync-review.mjs");
   const {applyClientDelta}=await import("/garage-sync-storage.mjs");
   const {stageLiveDocumentState,verifiedTransactionState}=await import("/garage-live-document-adapter.mjs");
   await import("/garage-backup.js");
   // Two local tabs must not overwrite one another even before baseline adoption.
   // A freshly staged physical row is not proof that the caller's edit is fresh.
   const initial=await stageLiveDocumentState(db);
   const newer={...full,savedAt:"2026-12-11T00:00:01Z"};
   await globalThis.MotorNoteBackup.persistJournaledState(db,newer,"Local save","newer",full.savedAt,initial);
   const stagedNewer=await stageLiveDocumentState(db);
   let staleLocalBlocked=false;
   try{await globalThis.MotorNoteBackup.persistJournaledState(db,{...full,savedAt:"2026-12-11T00:00:02Z",inventory:[]},"Stale tab","stale",full.savedAt,stagedNewer);}catch(e){staleLocalBlocked=/Reload before saving/.test(e.message);}
   let stalePhysicalBlocked=false;
   try{await globalThis.MotorNoteBackup.persistJournaledState(db,{...newer,savedAt:"2026-12-11T00:00:03Z"},"Stale preparation","stale-preparation",newer.savedAt,initial);}catch(e){stalePhysicalBlocked=/changed during document preparation/.test(e.message);}
   const checkedLocal=await readReviewSnapshot(db);
   const localWritesProtected=staleLocalBlocked&&stalePhysicalBlocked&&eq(await a.readRaw(),newer)&&checkedLocal.pending.length===0;
   // Reset only the isolated synthetic fixture before testing synchronization.
   await replaceLiveDocumentRow(db,newer,full);
   const snapshotId="a".repeat(64),checkpoint={sourceSnapshotId:snapshotId,current:{revision:0,state:full,tombstones:[],applied:[]}};
   const setup=db.transaction("meta","readwrite"),setupEnd=end(setup);
   setup.objectStore("meta").put({key:"sync-checkpoint-v1",value:checkpoint});await setupEnd;
   await a.migrate(full.savedAt);
   const staged=await stageLiveDocumentState(db),review=await readReviewSnapshot(db);
   const journalUnchanged=globalThis.MotorNoteBackup.buildChangeBatch(staged.full,full,{id:"same",sequence:13,reason:"Save"})===null;
   const page={status:"delta",sourceSnapshotId:snapshotId,after:0,through:0,serverRevision:0,next:0,hasMore:false,entries:[]};
   const applied=await applyClientDelta(db,{page,deviceId:"local",validateState:()=>[]});
   const updated=await a.readRaw();
   let staleStage=false;try{verifiedTransactionState(staged,updated);}catch(e){staleStage=/changed/.test(e.message);}
   await a.migrate(updated.savedAt);
   // A portable backup must include original bytes, never a device-local key.
   const backup=globalThis.MotorNoteBackup,validDoc={...full.sourceDocuments[0],id:"document-"+d.sha256,textHash:"b".repeat(64),text:"Synthetic receipt",links:[{kind:"part",id:"part",label:"Part"}]};
   const backupFull={schemaVersion:9,maintenanceSetupVersion:0,vehicles:[{id:"vehicle"}],logs:[],projects:[],inventory:[{id:"part",quantity:0}],inventoryLedger:[],vendorOrders:[],toolInventory:[],maintenancePlans:[],archivedMaintenance:[],sourceDocuments:[validDoc]};
   const backupCompact=(await a.prepare(updated.savedAt)).compact;
   const portableInput={...backupFull,sourceDocuments:[{...validDoc,source:backupCompact.sourceDocuments[0].source}]};
   let referenceRejected=false,unresolvedRejected=false;
   try{await backup.inspect(portableInput,9,()=>[]);}catch(e){referenceRejected=/local document references/.test(e.message);}
   try{await backup.portable(portableInput,async()=>null);}catch(e){unresolvedRejected=/verified local original/.test(e.message);}
   const exported=await backup.portable(portableInput,async()=>null,{hydrateLocalDocuments:a.hydrate});
   const checked=await backup.inspect(exported,9,()=>[]);
   const portableVerified=checked.portable&&exported.sourceDocuments[0].source.base64===validDoc.source.base64&&!Object.hasOwn(exported.sourceDocuments[0].source,"syncFileRef");
   const corrupt=db.transaction("attachments","readwrite"),corruptEnd=end(corrupt);
   corrupt.objectStore("attachments").clear();await corruptEnd;
   let missingBackupBlocked=false;
   try{await backup.portable(portableInput,async()=>null,{hydrateLocalDocuments:a.hydrate});}catch(e){missingBackupBlocked=/unavailable/.test(e.message);}
   const beforeFailure=await a.readRaw();
   let missingBlocked=false;try{await applyClientDelta(db,{page,deviceId:"local",validateState:()=>[]});}catch(e){missingBlocked=/unavailable/.test(e.message);}
   return {localWritesProtected,portableVerified,referenceRejected,unresolvedRejected,missingBackupBlocked,journalUnchanged,reviewHydrated:review.localState.sourceDocuments[0].source.base64===full.sourceDocuments[0].source.base64,deltaApplied:applied.status==="applied"&&updated.sourceDocuments[0].source.base64===full.sourceDocuments[0].source.base64,staleStage,missingBlocked:missingBlocked&&eq(beforeFailure,await a.readRaw()),prepared:plan.report.logicalBytesSaved>0&&eq(before,full),compacted:compact.changed&&raw.sourceDocuments[0].source.syncFileRef===1&&!raw.sourceDocuments[0].source.base64,repeat:!repeat.changed,hydrated:eq(hydrated,full)||hydrated.sourceDocuments[0].source.base64===full.sourceDocuments[0].source.base64&&hydrated.inventory[0].id==="part",stale,restored:restored.changed&&after.sourceDocuments[0].source.base64===full.sourceDocuments[0].source.base64,counter:counter.value};
  }finally{db.close();await req(indexedDB.deleteDatabase(name));}
 });
 assert.ok(result.prepared&&result.compacted&&result.repeat&&result.hydrated&&result.stale&&result.restored);assert.equal(result.counter,12);assert.ok(result.journalUnchanged&&result.reviewHydrated&&result.deltaApplied&&result.staleStage&&result.missingBlocked);assert.ok(result.localWritesProtected);assert.ok(result.portableVerified&&result.referenceRejected&&result.unresolvedRejected&&result.missingBackupBlocked);
}
