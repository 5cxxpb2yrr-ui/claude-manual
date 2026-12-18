import {comparableSyncState} from "./garage-sync-client.mjs";
import {stageLiveDocumentState,verifiedTransactionState} from "./garage-live-document-adapter.mjs";
import {SYNC_BASELINE_MAX_BYTES,sizeLabel} from "./garage-sync-limits.mjs";
// Local baseline adoption does not replace state or delete journal records.
import {CHECKPOINT_KEY} from "./garage-sync-storage.mjs";
import {scanJournal,BASELINE_COVERAGE_KEY} from "./garage-sync-journal.mjs";
const HASH=/^[a-f0-9]{64}$/;
const MAX=SYNC_BASELINE_MAX_BYTES;
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==="object"?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const comparable=x=>JSON.stringify(canonical(comparableSyncState(x)));
export async function verifyBaselineBytes(bytes,snapshotId,validateState){
 if(!HASH.test(snapshotId||"")||typeof validateState!=="function"||!(bytes instanceof Uint8Array)||!bytes.length)throw Error("Invalid baseline download");
 if(bytes.length>MAX)throw Error("Baseline download is "+sizeLabel(bytes.length)+"; limit "+sizeLabel(MAX)+". Local records retained.");
 const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(actual!==snapshotId)throw Error("Baseline checksum mismatch");
 const state=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 if(state?.schemaVersion!==9||!Array.isArray(state.vehicles)||!Array.isArray(state.inventory)||!Array.isArray(state.inventoryLedger))throw Error("Unsupported baseline schema");
 const issues=validateState(state);
 if(!Array.isArray(issues)||issues.length)throw Error("Baseline integrity check failed");
 return state;
}
export async function adoptConfirmedBaseline(db,{bytes,snapshotId,receipt,confirmation,validateState,prepare}={}){
 if(!db||confirmation!=="ADOPT MATCHING BASELINE"||!HASH.test(snapshotId||"")||receipt?.snapshotId!==snapshotId||!["initialized","already-initialized"].includes(receipt.status)||!Number.isSafeInteger(receipt.revision)||receipt.revision<0)throw Error("Explicit verified baseline confirmation required");
 const raw=await verifyBaselineBytes(bytes,snapshotId,prepare?()=>[]:validateState);
 const prepared=prepare?await prepare(raw):null,state=prepared?.state??raw;
 if(validateState(state).length)throw Error("Normalized baseline integrity check failed");
 // A second device may already contain a verified later server state.
 // The session reconstructs it from the checksum-verified original and
 // validated delta pages. Never invent a revision from local record counts.
 const verified=prepared?.current??{revision:0,state,tombstones:[],applied:[]};
 if(!Number.isSafeInteger(verified.revision)||verified.revision<0||verified.revision>receipt.revision||!Array.isArray(verified.tombstones)||!Array.isArray(verified.applied)||comparable(verified.state)!==comparable(state))throw Error("Invalid verified adoption checkpoint.");

 const staged=await stageLiveDocumentState(db);
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(["state","meta"],"readwrite"),s=tx.objectStore("state"),m=tx.objectStore("meta");
  let failure,result;
  tx.oncomplete=()=>resolve(result);
  tx.onabort=()=>reject(failure||tx.error||Error("Baseline transaction aborted"));
  const current=s.get("current"),checkpoint=m.get(CHECKPOINT_KEY),coverage=m.get(BASELINE_COVERAGE_KEY),sequence=m.get("sync-journal-sequence-v1");
  const fail=code=>{result={status:"review-required",code};};
  scanJournal(m,slots=>{
   if(checkpoint.result){fail("checkpoint-already-exists");return;}
   if(coverage.result||slots.some(x=>x.envelope||x.covered)){fail("prior-sync-history");return;}
   const local=verifiedTransactionState(staged,current.result?.value);
   if(!local||prepared&&(local.savedAt!==prepared.original?.savedAt||comparable(local)!==comparable(prepared.original))||comparable(prepared?.local??local)!==comparable(state)){fail("local-baseline-mismatch");return;}
   const last=sequence.result?.value??0,ids=new Set(),sequences=new Set();
   if(!Number.isSafeInteger(last)||last<0){fail("invalid-journal-sequence");return;}
   for(const slot of slots){
    const b=slot.batch;
    if(!b||b.sequence>last||ids.has(b.id)||sequences.has(b.sequence)){fail("invalid-journal-sequence");return;}
    ids.add(b.id);sequences.add(b.sequence);
   }
   // Preserve the exact reconstructed checkpoint and cover only existing journal slots.
   if(prepared&&comparable(local)!==comparable(state))s.put({key:"current",value:{...state,savedAt:new Date(Math.max(Date.now(),(Date.parse(local.savedAt)||0)+1)).toISOString()}});
   m.add({key:CHECKPOINT_KEY,value:{sourceSnapshotId:snapshotId,current:verified}});
   m.add({key:BASELINE_COVERAGE_KEY,value:{version:1,sourceSnapshotId:snapshotId,throughSequence:last,coveredIds:[...ids],adoptedAt:new Date().toISOString()}});
   result={status:"adopted",revision:verified.revision,serverRevision:receipt.revision,coveredBatches:ids.size};
  },e=>{failure=e;tx.abort();});
 });
}
