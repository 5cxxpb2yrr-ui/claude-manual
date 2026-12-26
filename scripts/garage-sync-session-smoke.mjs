import assert from "node:assert/strict";
export async function verifySyncSession(page){
 const result=await page.evaluate(async()=>{
  const {createSyncSession}=await import("/garage-sync-session.mjs");
  const {planReconciliation}=await import("/garage-sync-reconcile.mjs");
  const {readReviewSnapshot}=await import("/garage-sync-review.mjs");
  const {readResolutionHistory}=await import("/garage-sync-resolution-storage.mjs");
  const {createDocumentCodec}=await import("/garage-sync-document-codec.mjs");
  const {describeAttachmentBytes}=await import("/garage-sync-attachments.mjs");
  const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
  const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error("aborted"));});
  const validator=()=>[],baseline={schemaVersion:9,vehicles:[{id:"v",name:"Car"},{id:"w",name:"Other"}],inventory:[],inventoryLedger:[],logs:[],savedAt:"2026-12-10T10:00:00Z"};
  const bytes=new TextEncoder().encode(JSON.stringify(baseline)),hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),n=>n.toString(16).padStart(2,"0")).join(""),sourceSnapshotId=await hash(bytes);
  const phone=crypto.randomUUID(),tablet=crypto.randomUUID(),staged=new Map();let server=null,lose=false,commits=0,directReceipts=0,forgeReceipt=false;const files=new Map();let corruptDownload=false,uploads=0,offline=false,unauthorized=false;const wireReceipts=new Map(),downloads=[];
  const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json"}});
  const fetcher=async(path,opts)=>{
   if(offline)throw Error("Fixture offline");
   if(unauthorized)return new Response("Sign in",{status:403});
   const u=new URL(path,location.origin),p=u.pathname.split("/api/garage-backup/")[1],device=opts.headers["x-backup-device-id"];
   if(p==="sync/revisions")return json({initialized:!!server,revision:server?.revision??null,sourceSnapshotId:server?sourceSnapshotId:null});
   if(p==="sync/baseline/review")return json({status:"review-ready",snapshotId:sourceSnapshotId});
   if(p==="snapshots/"+sourceSnapshotId)return new Response(bytes,{headers:{"x-backup-sha256":sourceSnapshotId}});
   if(p==="sync/baseline/confirm"){
    const already=!!server;server??={revision:0,state:baseline,tombstones:[],applied:[]};
    return json({status:already?"already-initialized":"initialized",snapshotId:sourceSnapshotId,revision:server.revision});
   }
   if(p==="sync/delta"){
    const after=Number(u.searchParams.get("after")),through=u.searchParams.has("through")?Number(u.searchParams.get("through")):server.revision;
    return json({status:"delta",sourceSnapshotId,after,through,serverRevision:server.revision,next:through,hasMore:false,documentWire:1,entries:server.applied.slice(after,through).map(({deviceId,id,baseRevision,revision,batch})=>({deviceId,id,baseRevision,revision,batch:wireReceipts.get(revision)??batch}))});
   }
   if(p.startsWith("sync/attachments/")){
    const sha=p.split("/").at(-1);
    if(opts.method==="POST"){
     const data=await opts.body.arrayBuffer();if(await hash(data)!==sha)return json({error:"checksum"},400);
     if(!files.has(sha)){files.set(sha,data);uploads++;}
     return json({sha256:sha,bytes:data.byteLength,verified:true});
    }
    downloads.push({device,sha});const data=files.get(sha);if(!data)return json({error:"missing"},404);
    return new Response(corruptDownload?new Uint8Array(data.byteLength):data,{headers:{"content-type":"application/octet-stream","x-sync-sha256":sha}});
   }
   if(p==="sync/batches"){
    const batch=JSON.parse(opts.body),checksum=await hash(new TextEncoder().encode(opts.body));
    if(checksum!==opts.headers["x-sync-sha256"])return json({error:"checksum"},400);
    staged.set(device+":"+batch.id,{batch,checksum});
    return json({id:batch.id,checksum,staged:true,applied:false});
   }
   if(p==="sync/commit"){
    const {id,checksum,baseRevision,receiptPage}=JSON.parse(opts.body),row=staged.get(device+":"+id);
    if(!row||row.checksum!==checksum)return json({error:"stage missing"},400);
    const decoded=await createDocumentCodec({download:async({sha256})=>files.get(sha256)}).decodeBatch(row.batch);
    const plan=planReconciliation(server,decoded,{deviceId:device,baseRevision,validateState:validator});
    if(plan.status!=="candidate")return json(plan,409);
    server=plan.next;wireReceipts.set(server.revision,row.batch);commits++;
    if(lose){lose=false;throw Error("Simulated lost commit response");}
    const result={status:"committed",applied:true,id,checksum,revision:server.revision};
    if(receiptPage===true&&server.revision===baseRevision+1){
     directReceipts++;
     result.receiptPage={status:"delta",sourceSnapshotId,after:baseRevision,through:server.revision,serverRevision:server.revision,next:server.revision,hasMore:false,documentWire:1,entries:[{revision:server.revision,deviceId:device,id,baseRevision,batch:forgeReceipt?{...row.batch,reason:"Forged receipt payload"}:row.batch}]};
     forgeReceipt=false;
    }
    return json(result);
   }
   return json({error:"unexpected path"},404);
  };
  const databases=[];
  async function open(){
   const name="motornote-session-"+crypto.randomUUID(),req=indexedDB.open(name,1);
   req.onupgradeneeded=()=>{req.result.createObjectStore("state",{keyPath:"key"});req.result.createObjectStore("meta",{keyPath:"key"});req.result.createObjectStore("attachments",{keyPath:"id"});};
   const db=await request(req);databases.push({db,name});const t=db.transaction("state","readwrite"),end=done(t);t.objectStore("state").put({key:"current",value:baseline});await end;return db;
  }
  const edit=async(db,id,name)=>{
   const snapshot=await readReviewSnapshot(db),next={...snapshot.localState,savedAt:new Date(Math.max(Date.now(),Date.parse(snapshot.localState.savedAt)+1)).toISOString(),vehicles:snapshot.localState.vehicles.map(r=>r.id===id?{...r,name}:r)};
   await window.MotorNoteBackup.persistJournaledState(db,next,"Edit",crypto.randomUUID(),snapshot.localState.savedAt);
  };
  try{
   const a=await open(),b=await open(),A=createSyncSession({db:a,deviceId:phone,fetcher,validator}),B=createSyncSession({db:b,deviceId:tablet,fetcher,validator});
   unauthorized=true;let authorizationBlocked=false;try{await A.status();}catch(e){authorizationBlocked=e.code==="authorization-required";}
   unauthorized=false;
   const review=await A.reviewBaseline(sourceSnapshotId),adoptA=await A.confirmBaseline(sourceSnapshotId,true),adoptB=await B.confirmBaseline(sourceSnapshotId,true);
   await edit(a,"v","Phone");await edit(b,"w","Tablet");
   const stale=(await readReviewSnapshot(b)).localState;
   lose=true;let lost=false;try{await A.synchronize();}catch(e){lost=e.message.includes("lost commit");}
   const retained=(await readReviewSnapshot(a)).pending.length;
   const retried=await A.synchronize(),merged=await B.synchronize();await A.synchronize();
   const names=(await readReviewSnapshot(a)).localState.vehicles.map(v=>v.name);
   // A Home Screen app restored from a later backup can join without
   // overwriting its records or sending the restore journal as new edits.
   const home=await open(),homeId=crypto.randomUUID(),H=createSyncSession({db:home,deviceId:homeId,fetcher,validator});
   const restored={...(await readReviewSnapshot(a)).localState,savedAt:new Date().toISOString()};
   const restoreBatch=await window.MotorNoteBackup.persistJournaledState(home,restored,"Backup recovery","home-restore",baseline.savedAt);
   const homeBefore=await readReviewSnapshot(home),reviewHome=await H.reviewBaseline(sourceSnapshotId);
   let wrongRevisionBlocked=false;try{await H.confirmBaseline(sourceSnapshotId,true,0);}catch(e){wrongRevisionBlocked=/differ/.test(e.message);}
   const unchangedHome=await readReviewSnapshot(home);
   const adoptedHome=await H.confirmBaseline(sourceSnapshotId,true,reviewHome.matchingRevision);
   const homeAfter=await readReviewSnapshot(home);
   const retainedRestore=(await request(home.transaction("meta").objectStore("meta").get("sync-journal-v1:home-restore")))?.value;
   const homeSync=await H.synchronize();
   const homeJoin={revision:reviewHome.matchingRevision,adopted:adoptedHome.revision,covered:adoptedHome.coveredBatches,blocked:wrongRevisionBlocked,unchanged:JSON.stringify(homeBefore)===JSON.stringify(unchangedHome),same:JSON.stringify(homeBefore.localState)===JSON.stringify(homeAfter.localState),retained:JSON.stringify(retainedRestore)===JSON.stringify(restoreBatch),pending:homeAfter.pending.length,sent:homeSync.sent};

   // A restored intermediate revision is also a safe exact-match baseline.
   const mid=await open(),M=createSyncSession({db:mid,deviceId:crypto.randomUUID(),fetcher,validator});
   await edit(mid,"v","Phone");
   const midReview=await M.reviewBaseline(sourceSnapshotId);
   const midAdopted=await M.confirmBaseline(sourceSnapshotId,true,midReview.matchingRevision);
   await M.synchronize();
   const midFinal=await readReviewSnapshot(mid);
   const diff=await open(),D=createSyncSession({db:diff,deviceId:crypto.randomUUID(),fetcher,validator});
   await edit(diff,"v","Unique local name");
   const diffBefore=await readReviewSnapshot(diff);let diffReport;
   try{await D.reviewBaseline(sourceSnapshotId);}catch(e){diffReport=e.baselineDifference;}
   const diffAfter=await readReviewSnapshot(diff);
   const setupChecks={midRevision:midReview.matchingRevision,adopted:midAdopted.revision,final:midFinal.checkpoint.current.revision,names:midFinal.localState.vehicles.map(v=>v.name),difference:diffReport?.groups.find(g=>g.collection==="vehicles")?.details[0]?.fields,unchanged:JSON.stringify(diffBefore)===JSON.stringify(diffAfter),noCheckpoint:!diffAfter.checkpoint};
   let staleBlocked=false;try{await window.MotorNoteBackup.persistJournaledState(b,stale,"Stale edit",crypto.randomUUID(),stale.savedAt);}catch(e){staleBlocked=e.message.includes("Reload before saving");}
   await edit(a,"v","Local");await edit(b,"v","Remote");await B.synchronize();
   const conflict=await A.synchronize(),offer=await A.resolutionOffer(),resolved=await A.resolve(offer,"keep-local",true);
   const finalA=await A.synchronize(),finalB=await B.synchronize(),lastA=await readReviewSnapshot(a),lastB=await readReviewSnapshot(b),history=await readResolutionHistory(a);
   const original=new Blob([new Uint8Array([1,2,3,4,5])],{type:"application/pdf"}),d=await describeAttachmentBytes(original),att={id:"pdf",storageKey:"pdf",name:"Receipt.pdf",type:original.type,size:d.size,syncSha256:d.sha256};
   const originalBytes=await original.arrayBuffer(),attachTx=a.transaction("attachments","readwrite"),attachEnd=done(attachTx);attachTx.objectStore("attachments").add({id:att.id,bytes:originalBytes,type:att.type});
   await attachEnd;
   const source=await readReviewSnapshot(a);
   await window.MotorNoteBackup.persistJournaledState(a,{...source.localState,savedAt:new Date(Math.max(Date.now(),Date.parse(source.localState.savedAt)+1)).toISOString(),logs:[{id:"receipt-log",vehicleId:"v",attachments:[att]}]},"Attach receipt",crypto.randomUUID(),source.localState.savedAt);
   await A.synchronize();
   const pre=await readReviewSnapshot(b);corruptDownload=true;let corruptBlocked=false;
   try{await B.synchronize();}catch(e){corruptBlocked=e.message.includes("checksum");}
   const blocked=await readReviewSnapshot(b);
   corruptDownload=false;await B.synchronize();
   const post=await readReviewSnapshot(b),readTx=b.transaction("attachments","readonly"),readEnd=done(readTx),received=await request(readTx.objectStore("attachments").get("pdf"));await readEnd;
   await B.synchronize();
   const attachmentResult={corruptBlocked,unchanged:pre.checkpoint.current.revision===blocked.checkpoint.current.revision&&!blocked.localState.logs?.length,received:Array.from(new Uint8Array(received.bytes)),reference:post.localState.logs[0].attachments[0].syncSha256,expected:d.sha256,uploads};
   const contents=new Uint8Array(2*1024*1024).fill(73),fullHash=await hash(contents),text="Browser PDF fixture",textHash=await hash(new TextEncoder().encode(text));
   let binary="";for(let i=0;i<contents.length;i+=32768)binary+=String.fromCharCode(...contents.subarray(i,i+32768));
   const doc={id:"document-"+fullHash,text,textHash,name:"Large original.pdf",kind:"invoice",links:[{kind:"service",id:"receipt-log",label:"Linked service"}],source:{sha256:fullHash,size:contents.length,type:"application/pdf",name:"Large original.pdf",base64:btoa(binary)}};
   const beforeDoc=await readReviewSnapshot(a);
   await window.MotorNoteBackup.persistJournaledState(a,{...beforeDoc.localState,savedAt:new Date(Math.max(Date.now(),Date.parse(beforeDoc.localState.savedAt)+1)).toISOString(),sourceDocuments:[doc]},"Save large original",crypto.randomUUID(),beforeDoc.localState.savedAt);
   lose=true;let lostDoc=false;try{await A.synchronize();}catch(e){lostDoc=e.message.includes("lost commit");}
   const pendingDoc=(await readReviewSnapshot(a)).pending.length;
   const retryDoc=await A.synchronize();
   const beforeReceive=await readReviewSnapshot(b);
   corruptDownload=true;let badDoc=false;try{await B.synchronize();}catch(e){badDoc=e.message.includes("checksum");}
   const rejectedDoc=await readReviewSnapshot(b);
   corruptDownload=false;await B.synchronize();await B.synchronize();
   const target=databases.find(x=>x.db===b);b.close();offline=true;
   target.db=await request(indexedDB.open(target.name,1));
   const reopened=await readReviewSnapshot(target.db);
   const backup=await window.MotorNoteBackup.portable(reopened.localState,async id=>{
    const entry=await request(target.db.transaction("attachments").objectStore("attachments").get(id));
    return "data:application/pdf;base64,"+btoa(String.fromCharCode(...new Uint8Array(entry.bytes)));
   });
   const documentResult={lostDoc,pendingDoc,retrySent:retryDoc.sent,badDoc,rejectedUnchanged:beforeReceive.checkpoint.current.revision===rejectedDoc.checkpoint.current.revision&&!rejectedDoc.localState.sourceDocuments?.length,count:reopened.localState.sourceDocuments.length,link:reopened.localState.sourceDocuments[0].links[0].id,exactBytes:backup.sourceDocuments[0].source.base64===doc.source.base64,originalUploads:uploads-attachmentResult.uploads,senderDownloads:downloads.filter(d=>d.device===phone&&d.sha===fullHash).length,recipientDownloads:downloads.filter(d=>d.device===tablet&&d.sha===fullHash).length,wireSize:JSON.stringify(wireReceipts.get(server.revision)).length};
   // Jarvis regression: the committed database contains exactly the records
   // represented by an existing journal, but three display collections have
   // reordered since their creation. Do not synthesize or discard a batch.
   offline=false;const commitsBeforeOrder=commits;
   const orderedBefore=await readReviewSnapshot(a),tiny=new Uint8Array([8,9,10]),tinyHash=await hash(tiny),tinyText="Second source";
   const doc2={id:"document-"+tinyHash,text:tinyText,textHash:await hash(new TextEncoder().encode(tinyText)),kind:"invoice",links:[{kind:"service",id:"receipt-log",label:"Linked service"}],source:{sha256:tinyHash,size:tiny.length,type:"application/pdf",name:"Second.pdf",base64:btoa(String.fromCharCode(...tiny))}};
   const intended={...orderedBefore.localState,savedAt:new Date(Math.max(Date.now(),Date.parse(orderedBefore.localState.savedAt)+1)).toISOString(),projects:[{id:"p1",vehicleId:"v",title:"One"},{id:"p2",vehicleId:"v",title:"Two"}],maintenancePlans:[{id:"m1",vehicleId:"v",title:"One"},{id:"m2",vehicleId:"v",title:"Two"}],sourceDocuments:[doc,doc2]};
   await window.MotorNoteBackup.persistJournaledState(a,intended,"Save projects, plans and originals",crypto.randomUUID(),orderedBefore.localState.savedAt);
   const preOrder=await readReviewSnapshot(a),rawTx=a.transaction("state","readwrite"),rawEnd=done(rawTx),rawStore=rawTx.objectStore("state");
   const raw=await request(rawStore.get("current"));for(const key of ["projects","maintenancePlans","sourceDocuments"])raw.value[key]=[...raw.value[key]].reverse();rawStore.put(raw);await rawEnd;
   const reversed=await readReviewSnapshot(a);
   const orderSync=await A.synchronize(),orderAfter=await readReviewSnapshot(a);
   const B2=createSyncSession({db:target.db,deviceId:tablet,fetcher,validator});await B2.synchronize();
   const orderPeer=await readReviewSnapshot(target.db);
   const orderRecovery={pendingBefore:preOrder.pending.length,pendingIdentity:JSON.stringify(preOrder.pending)===JSON.stringify(reversed.pending),status:orderSync.status,sent:orderSync.sent,commits:commits-commitsBeforeOrder,pendingAfter:orderAfter.pending.length,peerProjects:orderPeer.localState.projects.length,peerPlans:orderPeer.localState.maintenancePlans.length,peerDocuments:orderPeer.localState.sourceDocuments.length,exactOriginals:orderPeer.localState.sourceDocuments.every(x=>[doc,doc2].some(d=>JSON.stringify(d)===JSON.stringify(x)))};
   await edit(a,"v","Receipt guard fixture");forgeReceipt=true;
   const forged=await A.synchronize(),forgedPending=(await readReviewSnapshot(a)).pending.length;
   const exactRetry=await A.synchronize(),forgedAfter=await readReviewSnapshot(a);
   const receiptGuard={status:forged.status,code:forged.conflict?.code,pending:forgedPending,retrySent:exactRetry.sent,pendingAfter:forgedAfter.pending.length,directReceipts};

   // A representative current state: ten source documents (eight with
   // independent originals), plus the existing receipt attachment.
   const additionalDocs=[];
   for(let i=0;i<8;i++){
    const txt="Additional synthetic document "+i,txHash=await hash(new TextEncoder().encode(txt)),d={id:"main-switch-doc-"+i,text:txt,textHash:txHash,kind:"invoice",name:"Main fixture "+i,links:[]};
    if(i<6){const data=new Uint8Array(16+i).fill(80+i),sha256=await hash(data);d.source={sha256,size:data.length,type:"application/pdf",name:d.name+".pdf",base64:btoa(String.fromCharCode(...data))};}
    additionalDocs.push(d);
   }
   const beforeMany=await readReviewSnapshot(a);
   await window.MotorNoteBackup.persistJournaledState(a,{...beforeMany.localState,savedAt:new Date(Math.max(Date.now(),Date.parse(beforeMany.localState.savedAt)+1)).toISOString(),sourceDocuments:[...beforeMany.localState.sourceDocuments,...additionalDocs]},"Add current reviewed originals",crypto.randomUUID(),beforeMany.localState.savedAt);
   const many=await A.synchronize();if(many.status!=="synchronized")throw Error("Representative current history not committed");
   // Divergent origin: no server write, retain exact old state/journal and a
   // legacy original larger than the old cloud snapshot cap. Verify originals
   // through the actual session replay, then reopen the adopted DB offline.
   const oldAttach=diff.transaction("attachments","readwrite"),oldEnd=done(oldAttach);
   oldAttach.objectStore("attachments").add({id:"legacy-large",bytes:new Uint8Array(18*1024*1024).fill(42).buffer,type:"application/octet-stream"});await oldEnd;
   const beforeSwitch=await D.reviewMainSwitch(),originalDiff=await readReviewSnapshot(diff);
   let unapproved=false;try{await D.confirmMainSwitch(beforeSwitch,false);}catch(e){unapproved=/Explicit/.test(e.message);}
   await edit(diff,"w","Additional local change");
   let staleSwitch=false;try{await D.confirmMainSwitch(beforeSwitch,true);}catch(e){staleSwitch=/changed/.test(e.message);}
   const nextReview=await D.reviewMainSwitch(),beforeConfirm=await readReviewSnapshot(diff),commitsBeforeSwitch=commits,uploadsBeforeSwitch=uploads;
   corruptDownload=true;let badSwitch=false;try{await D.confirmMainSwitch(nextReview,true);}catch(e){badSwitch=/checksum/.test(e.message);}
   corruptDownload=false;
   const afterBlocked=await readReviewSnapshot(diff);
   const adoptedMain=await D.confirmMainSwitch(nextReview,true);
   const {readMainAdoptionArchive,mainAdoptionArchiveBlob}=await import("/garage-sync-local-baseline.mjs");
   const diffEntry=databases.find(x=>x.db===diff);diff.close();offline=true;
   diffEntry.db=await request(indexedDB.open(diffEntry.name,1));
   const adoptedState=await readReviewSnapshot(diffEntry.db),archive=await readMainAdoptionArchive(diffEntry.db),archiveBlob=await mainAdoptionArchiveBlob(diffEntry.db);
   const mainSwitch={unapproved,staleSwitch,badSwitch,blockedUnchanged:JSON.stringify(beforeConfirm)===JSON.stringify(afterBlocked),status:adoptedMain.status,revision:adoptedState.checkpoint.current.revision,expectedRevision:server.revision,pending:adoptedState.pending.length,oldState:JSON.stringify(archive.stateRows.find(x=>x.key==="current").value)===JSON.stringify(beforeConfirm.localState),oldJournal:archive.metaRows.filter(x=>x.key.startsWith("sync-journal-v1:")).length,oldOriginals:archive.attachmentRows.length,oldBytes:archive.attachmentRows.find(x=>x.id==="legacy-large").bytes.byteLength,archiveDownload:archiveBlob.size>18*1024*1024,docs:adoptedState.localState.sourceDocuments.length,noWrites:commits===commitsBeforeSwitch&&uploads===uploadsBeforeSwitch,sourceNames:adoptedState.localState.vehicles.map(x=>x.name),originalDiffPending:originalDiff.pending.length};
   return {mainSwitch,authorizationBlocked,setupChecks,homeJoin,attachmentResult,documentResult,orderRecovery,receiptGuard,review,adoptA,adoptB,lost,retained,retried,merged,names,staleBlocked,conflict:conflict.status,offer,resolved,finalA,finalB,lastNamesA:lastA.localState.vehicles.map(v=>v.name),lastNamesB:lastB.localState.vehicles.map(v=>v.name),pendingA:lastA.pending.length,pendingB:lastB.pending.length,history:history.count,commits:commitsBeforeOrder};
  }finally{for(const {db,name} of databases){db.close();await request(indexedDB.deleteDatabase(name));}}
 });
 const m=result.mainSwitch;assert.ok(m.unapproved&&m.staleSwitch&&m.badSwitch&&m.blockedUnchanged&&m.oldState&&m.archiveDownload&&m.noWrites);assert.equal(m.status,"main-adopted");assert.equal(m.revision,m.expectedRevision);assert.equal(m.pending,0);assert.equal(m.oldJournal,2);assert.equal(m.oldOriginals,1);assert.equal(m.oldBytes,18*1024*1024);assert.equal(m.docs,10);assert.equal(m.originalDiffPending,1);assert.deepEqual(m.sourceNames,["Receipt guard fixture","Tablet"]);
 assert.equal(result.authorizationBlocked,true);
 assert.deepEqual(result.setupChecks,{midRevision:1,adopted:1,final:2,names:["Phone","Tablet"],difference:["name"],unchanged:true,noCheckpoint:true});
 assert.deepEqual(result.homeJoin,{revision:2,adopted:2,covered:1,blocked:true,unchanged:true,same:true,retained:true,pending:0,sent:0});
 assert.equal(result.review.counts.vehicles,2);assert.equal(result.adoptA.status,"adopted");assert.equal(result.adoptB.status,"adopted");
 assert.ok(result.lost&&result.staleBlocked);assert.equal(result.retained,1);assert.equal(result.retried.sent,0);
 assert.equal(result.merged.status,"synchronized");assert.deepEqual(result.names,["Phone","Tablet"]);
 assert.equal(result.conflict,"review-required");assert.equal(result.offer.expectedServerName,"Remote");assert.equal(result.resolved.status,"resolved");
 assert.deepEqual(result.lastNamesA,["Local","Tablet"]);assert.deepEqual(result.lastNamesB,result.lastNamesA);assert.equal(result.pendingA+result.pendingB,0);assert.equal(result.history,1);assert.equal(result.commits,6);
 assert.ok(result.attachmentResult.corruptBlocked&&result.attachmentResult.unchanged);assert.deepEqual(result.attachmentResult.received,[1,2,3,4,5]);assert.equal(result.attachmentResult.reference,result.attachmentResult.expected);assert.equal(result.attachmentResult.uploads,1);
 const d=result.documentResult;
 assert.ok(d.lostDoc&&d.badDoc&&d.rejectedUnchanged&&d.exactBytes);
 assert.equal(d.pendingDoc,1);assert.equal(d.retrySent,0);assert.equal(d.count,1);assert.equal(d.link,"receipt-log");
 assert.equal(d.originalUploads,1);assert.equal(d.senderDownloads,0);assert.equal(d.recipientDownloads,2);assert.ok(d.wireSize<4096);
 assert.deepEqual(result.orderRecovery,{pendingBefore:1,pendingIdentity:true,status:"synchronized",sent:1,commits:1,pendingAfter:0,peerProjects:2,peerPlans:2,peerDocuments:2,exactOriginals:true});
 const guard=result.receiptGuard;assert.equal(guard.status,"review-required");assert.equal(guard.code,"unmatched-own-receipt");assert.equal(guard.pending,1);assert.equal(guard.retrySent,0);assert.equal(guard.pendingAfter,0);assert.ok(guard.directReceipts>=1);
}
