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
